// Manifesto — modo independiente (PWA / Android). Sustituye al servidor Node: intercepta fetch('/api/...')
// y hace todo dentro del navegador. Se activa en https:// (o con ?standalone=1); con el servidor Node queda inactivo.
(() => {
  const forced = /[?&]standalone(=1)?(&|$)/.test(location.search);
  if (forced) try { localStorage.setItem('mf.standalone', '1'); } catch {}
  const on = location.protocol === 'https:' || forced || localStorage.getItem('mf.standalone') === '1';
  if (!on) return;
  window.STANDALONE = true;

  const BASE = location.origin + location.pathname.replace(/[^/]*$/, '');
  const REDIRECT = BASE + 'control.html';
  const LS = {
    get: (k, d) => { try { const v = localStorage.getItem('mf.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem('mf.' + k, JSON.stringify(v)); } catch {} },
    del: k => { try { localStorage.removeItem('mf.' + k); } catch {} },
  };
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const rand = n => b64u(crypto.getRandomValues(new Uint8Array(n)));
  const pick = (arr, n) => arr.length ? arr[Math.abs(n) % arr.length] : undefined;
  const stripHtml = s => String(s || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

  // ---------- ajustes ----------
  const DEFAULT_SETTINGS = {
    relevance: 30, density: 14, mode: 'lyrics', linesPerCollage: 4, seconds: 25,
    mix: { art: 30, photo: 22, drawing: 12, quote: 16, poem: 8, word: 12, mine: 0 },
    reuse: 55, textRain: 55, v: 2, overlap: 12, rotation: 4, gap: 6, filter: 'none', showTitle: true, captions: true,
    mood: 'default', effect: 'collage', segments: 8, motion: 'calm',
    mosaicCols: 60, mosaicTint: 28, mosaicGhost: 10, mosaicRate: 40, mosaicPeek: 6, mosaicTol: 70, mosaicFit: 'contain', mosaicReset: 0,
    seedLock: false, seed: 1234, reroll: 0,
  };
  function getSettings() {
    const saved = LS.get('settings', null);
    let s = { ...DEFAULT_SETTINGS, ...(saved || {}) };
    if (saved && saved.v !== DEFAULT_SETTINGS.v) { s.density = DEFAULT_SETTINGS.density; s.mix = { ...DEFAULT_SETTINGS.mix }; s.v = DEFAULT_SETTINGS.v; }
    return s;
  }

  // ---------- IndexedDB (fotos y foto semilla) ----------
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('manifesto', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('photos'); r.result.createObjectStore('meta'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const idb = async (store, mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, mode); const q = fn(t.objectStore(store)); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
  const photoIds = new Set();            // fotos ya descargadas
  const blobUrls = new Map();
  let target = null;                      // { version, type }
  const ready = (async () => {
    try {
      const keys = await idb('photos', 'readonly', s => s.getAllKeys()); keys.forEach(k => photoIds.add(k));
      target = (await idb('meta', 'readonly', s => s.get('targetMeta'))) || null;
    } catch {}
  })();

  // ---------- utilidades de red ----------
  const cache = new Map();
  async function cached(key, ttl, fn) {
    const hit = cache.get(key); if (hit && Date.now() - hit.t < ttl) return hit.v;
    const v = await fn(); cache.set(key, { t: Date.now(), v });
    if (cache.size > 1500) cache.delete(cache.keys().next().value);
    return v;
  }
  let wmChain = Promise.resolve(), wmPending = 0, wmCool = 0;
  const isWM = u => /(wikimedia|wikiquote|wikisource|wikipedia)\.org/.test(u);
  function throttled(fn) {
    if (Date.now() < wmCool) return Promise.reject(new Error('wikimedia en enfriamiento'));
    if (wmPending >= 8) return Promise.reject(new Error('wikimedia ocupado'));
    wmPending++;
    const p = wmChain.then(fn, fn).finally(() => wmPending--);
    wmChain = p.then(() => sleep(200), () => sleep(200));
    return p;
  }
  const origFetch = window.fetch.bind(window);
  async function getJSONRaw(url) {
    const c = new AbortController(); const to = setTimeout(() => c.abort(), 9000);
    try {
      const r = await origFetch(url, { signal: c.signal });
      if (r.status === 429 && isWM(url)) wmCool = Date.now() + 20000;
      if (!r.ok) throw new Error(r.status + ' ' + url);
      return await r.json();
    } finally { clearTimeout(to); }
  }
  const getJSON = url => {
    if (isWM(url)) { if (/w\/api\.php/.test(url) && !/[?&]origin=/.test(url)) url += '&origin=*'; return throttled(() => getJSONRaw(url)); }
    return getJSONRaw(url);
  };

  // ---------- Spotify (PKCE) ----------
  const cfg = () => LS.get('config', {});
  const spId = () => cfg().spotifyClientId || '';
  const gId = () => cfg().googleClientId || '';
  async function spotifyLogin() {
    if (!spId()) return alert('Falta el Client ID de Spotify. Abre el asistente de conexión.');
    const verifier = rand(48), state = 's' + rand(10);
    LS.set('pkce', { verifier, state });
    const challenge = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
      client_id: spId(), response_type: 'code', redirect_uri: REDIRECT, scope: 'user-read-currently-playing user-read-playback-state',
      code_challenge_method: 'S256', code_challenge: challenge, state });
  }
  async function spotifyToken(body) {
    const r = await origFetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: spId(), ...body }) });
    const j = await r.json();
    if (!r.ok) throw new Error('token: ' + JSON.stringify(j).slice(0, 200));
    const old = LS.get('tokens', null);
    LS.set('tokens', { access_token: j.access_token, refresh_token: j.refresh_token || old?.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 });
  }
  async function spotifyAccess() {
    const t = LS.get('tokens', null); if (!t) return null;
    if (Date.now() > t.expires_at) await spotifyToken({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
    return LS.get('tokens').access_token;
  }
  const mockStart = Date.now();
  async function nowPlaying() {
    const mk = new URLSearchParams(location.search).get('mock') || LS.get('mock', null);   // ?mock=Artista|Título|segundos  (pruebas sin Spotify)
    if (mk) { LS.set('mock', mk); const [a, t, sec] = mk.split('|'), dur = Number(sec || 240) * 1000; return { status: 'playing', id: 'mock-' + t, title: t, artist: a, artists: [a], album: '', durationMs: dur, progressMs: (Date.now() - mockStart) % dur, fetchedAt: Date.now() }; }
    const c = LS.get('now', null);
    if (c && Date.now() - c.t < 1500) return c.v;
    let v = { status: LS.get('tokens', null) ? 'idle' : 'login' };
    if (v.status === 'idle') {
      try {
        const tok = await spotifyAccess();
        const r = await origFetch('https://api.spotify.com/v1/me/player/currently-playing', { headers: { Authorization: 'Bearer ' + tok } });
        if (r.status === 204) v = { status: 'idle' };
        else if (r.status === 429) v = { ...(c?.v || { status: 'idle' }), rateLimited: true };
        else if (r.ok) {
          const j = await r.json(), it = j.item;
          if (it && j.currently_playing_type === 'track') v = {
            status: j.is_playing ? 'playing' : 'paused', id: it.id, title: it.name, artist: it.artists.map(a => a.name).join(', '),
            artists: it.artists.map(a => a.name), album: it.album?.name, durationMs: it.duration_ms, progressMs: j.progress_ms, fetchedAt: Date.now(), cover: it.album?.images?.[0]?.url };
          else v = { status: 'idle' };
        } else if (r.status === 401) { LS.del('tokens'); v = { status: 'login' }; }
        else v = { status: 'error', code: r.status };
      } catch (e) { v = { status: 'error', message: String(e.message || e) }; }
    }
    LS.set('now', { t: Date.now(), v });
    return v;
  }

  // ---------- letras (LRCLIB) ----------
  function parseLrc(lrc) {
    const out = [];
    for (const raw of lrc.split('\n')) {
      const m = raw.match(/^\s*((?:\[\d+:\d+(?:\.\d+)?\])+)\s*(.*)$/); if (!m) continue;
      const text = m[2].trim();
      for (const tm of m[1].matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)) out.push({ t: (Number(tm[1]) * 60 + Number(tm[2])) * 1000, text });
    }
    return out.sort((a, b) => a.t - b.t);
  }
  const fetchLyrics = track => cached('lyr:' + track.id, 6 * 3600e3, async () => {
    let j = null;
    try { j = await getJSON('https://lrclib.net/api/get?' + new URLSearchParams({ track_name: track.title, artist_name: track.artists[0], album_name: track.album || '', duration: Math.round(track.durationMs / 1000) })); } catch {}
    if (!j) { try { const res = await getJSON('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: track.title, artist_name: track.artists[0] })); j = res.find(x => x.syncedLyrics) || res[0] || null; } catch {} }
    if (!j) return { found: false, synced: false, lines: [] };
    if (j.syncedLyrics) return { found: true, synced: true, lines: parseLrc(j.syncedLyrics).filter(l => l.text) };
    if (j.plainLyrics) return { found: true, synced: false, lines: j.plainLyrics.split('\n').map(t => t.trim()).filter(Boolean).map(text => ({ t: 0, text })) };
    return { found: false, synced: false, lines: [] };
  });
  let lyricsFor = { id: null, data: { found: false, synced: false, lines: [] } };

  // ---------- fuentes de imagen, citas y poemas ----------
  async function metSearch(q, extra = '') {
    return cached(`met:${q}:${extra}`, 3600e3, async () => {
      const j = await getJSON(`https://collectionapi.metmuseum.org/public/collection/v1.1/search?hasImages=true&isPublicDomain=true&q=${encodeURIComponent(q)}${extra}`);
      return (j.objectIDs || []).slice(0, 60);
    });
  }
  async function metItem(q, n, extra = '') {
    const ids = await metSearch(q, extra);
    for (let i = 0; i < Math.min(5, ids.length); i++) {
      const id = pick(ids, n + i);
      try {
        const o = await cached('meto:' + id, 86400e3, () => getJSON(`https://collectionapi.metmuseum.org/public/collection/v1/objects/${id}`));
        if (o.primaryImageSmall || o.primaryImage) return { kind: 'image', src: o.primaryImage || o.primaryImageSmall, thumb: o.primaryImageSmall, caption: [o.artistDisplayName, o.title, o.objectDate].filter(Boolean).join(' · '), source: 'The Met' };
      } catch {}
    }
    return null;
  }
  async function aicItem(q, n) {
    const j = await cached('aic:' + q, 3600e3, () => getJSON(`https://api.artic.edu/api/v1/artworks/search?q=${encodeURIComponent(q)}&query[term][is_public_domain]=true&fields=id,title,image_id,artist_title,date_display&limit=40`));
    const d = pick((j.data || []).filter(x => x.image_id), n); if (!d) return null;
    const base = `https://www.artic.edu/iiif/2/${d.image_id}`;
    return { kind: 'image', src: `${base}/full/1000,/0/default.jpg`, thumb: `${base}/full/600,/0/default.jpg`, caption: [d.artist_title, d.title, d.date_display].filter(Boolean).join(' · '), source: 'Art Institute of Chicago' };
  }
  async function commonsItem(q, n, extra = '') {
    const j = await cached(`wc:${q}:${extra}`, 3600e3, () => getJSON('https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({
      action: 'query', generator: 'search', gsrsearch: `filetype:bitmap ${extra} ${q}`.trim(), gsrnamespace: '6', gsrlimit: '30',
      prop: 'imageinfo', iiprop: 'url|extmetadata|size', iiurlwidth: '1000', format: 'json', formatversion: '2' })));
    const p = pick((j.query?.pages || []).filter(x => x.imageinfo?.[0]?.thumburl && x.imageinfo[0].width >= 500), n); if (!p) return null;
    const ii = p.imageinfo[0], meta = ii.extmetadata || {};
    return { kind: 'image', src: ii.thumburl, thumb: ii.thumburl, caption: stripHtml(meta.ObjectName?.value || p.title.replace(/^File:/, '')), credit: stripHtml(meta.Artist?.value || '').slice(0, 60), license: meta.LicenseShortName?.value || '', source: 'Wikimedia Commons' };
  }
  const wikiClean = t => t
    .replace(/<ref[^>]*\/>/g, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '').replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[https?:[^\s\]]+\s*([^\]]*)\]/g, '$1')
    .replace(/'{2,}/g, '').replace(/<[^>]+>/g, '').replace(/&ndash;/g, '–').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  async function quoteItem(q, n, lang) {
    const word = q.split(' ')[0].toLowerCase();
    for (const l of (lang === 'es' ? ['es', 'en'] : ['en', 'es'])) {
      try {
        const j = await cached(`wq:${l}:${q}`, 3600e3, () => getJSON(`https://${l}.wikiquote.org/w/api.php?` + new URLSearchParams({ action: 'query', list: 'search', srsearch: q, srlimit: '6', srprop: '', format: 'json', formatversion: '2' })));
        const titles = (j.query?.search || []).map(x => x.title);
        for (let k = 0; k < Math.min(2, titles.length); k++) {
          const title = pick(titles, n + k);
          const page = await cached(`wqp:${l}:${title}`, 86400e3, () => getJSON(`https://${l}.wikiquote.org/w/api.php?` + new URLSearchParams({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: title, format: 'json', formatversion: '2' })));
          const wt = page.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content || '';
          const quotes = wt.split('\n').filter(x => /^\*\s*[^*\s]/.test(x)).map(x => wikiClean(x.replace(/^\*\s*/, ''))).filter(x => x.length >= 35 && x.length <= 240 && !/^(véase|see|fuente|source|ver )/i.test(x) && !/https?:|\bISBN\b/.test(x));
          const rel = quotes.filter(x => x.toLowerCase().includes(word));
          const c = pick(rel.length ? rel : quotes, n);
          if (c) return { kind: 'quote', text: c, author: title, source: `Wikiquote (${l})` };
        }
      } catch {}
    }
    return null;
  }
  async function poemItem(q, n, lang) {
    if (lang !== 'es') {
      try {
        const word = encodeURIComponent(q.split(' ')[0]);
        const j = await cached('pdb:' + word, 3600e3, () => getJSON(`https://poetrydb.org/lines,poemcount/${word};12/title,author,lines`));
        if (Array.isArray(j) && j.length) {
          const p = pick(j.filter(x => x.lines?.length >= 4), n) || j[0];
          const lines = p.lines.filter(Boolean), lw = q.split(' ')[0].toLowerCase();
          let idx = lines.findIndex(l => l.toLowerCase().includes(lw)); if (idx < 0) idx = 0;
          const start = Math.max(0, Math.min(idx - 1, lines.length - 4));
          return { kind: 'poem', text: lines.slice(start, start + 4).join('\n'), author: p.author, title: p.title, source: 'PoetryDB' };
        }
      } catch {}
    }
    try {
      const l = lang === 'es' ? 'es' : 'en';
      const j = await cached(`ws:${l}:${q}`, 3600e3, () => getJSON(`https://${l}.wikisource.org/w/api.php?` + new URLSearchParams({ action: 'query', generator: 'search', gsrsearch: q, gsrlimit: '15', gsrnamespace: '0', prop: 'extracts', explaintext: '1', exlimit: 'max', exchars: '1500', format: 'json', formatversion: '2' })));
      const p = pick((j.query?.pages || []).filter(x => x.extract && x.extract.length > 80), n);
      if (p) {
        const stanzas = p.extract.split(/\n\s*\n/).map(s => s.trim()).filter(s => { const ls = s.split('\n'); const avg = s.length / ls.length; return ls.length >= 3 && ls.length <= 8 && avg >= 14 && avg <= 60 && !/\d{3,}|[:;]\s*$|https?:/.test(s); });
        const lw = q.split(' ')[0].toLowerCase();
        const st = stanzas.find(s => s.toLowerCase().includes(lw)) || pick(stanzas, n);
        if (st) return { kind: 'poem', text: st, author: '', title: p.title, source: `Wikisource (${l})` };
      }
    } catch {}
    return null;
  }
  async function getItem(type, q, n, lang) {
    const first = async fns => { for (const f of fns) { try { const r = await f(); if (r) return r; } catch {} } return null; };
    const es = lang === 'es';
    if (type === 'art') return first(es ? [() => commonsItem(q, n, 'painting'), () => metItem(q, n), () => aicItem(q, n)]
      : [() => (n % 2 ? aicItem(q, n) : metItem(q, n)), () => metItem(q, n), () => aicItem(q, n), () => commonsItem(q, n, 'painting')]);
    if (type === 'drawing') return first([...(es ? [] : [() => metItem(q, n, '&medium=Drawings%7CPrints')]), () => commonsItem(q, n, 'drawing'), () => metItem(q, n, '&medium=Drawings%7CPrints')]);
    if (type === 'photo') return first([() => commonsItem(q, n, 'photograph'), () => commonsItem(q, n), () => aicItem(q, n)]);
    if (type === 'quote') return first([() => quoteItem(q, n, lang)]);
    if (type === 'poem') return first([() => poemItem(q, n, lang)]);
    return null;
  }
  function randomPhoto(n) {
    const ids = [...photoIds]; if (!ids.length) return null;
    const id = ids[Math.abs(n) % ids.length];
    const u = '/api/photo/' + encodeURIComponent(id);
    return { kind: 'image', src: u, thumb: u, caption: '', source: 'Google Photos', _id: id };
  }

  // ---------- Google Photos (Picker API, flujo implícito: sin secreto en el navegador) ----------
  const gTok = () => { const t = LS.get('gtokens', null); return t && Date.now() < t.expires_at ? t.access_token : null; };
  async function googleLogin() {
    if (!gId()) return alert('Falta el Client ID de Google. Abre el asistente de conexión.');
    const state = 'g' + rand(10); LS.set('gstate', state);
    location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: gId(), redirect_uri: REDIRECT, response_type: 'token', scope: 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly', state, include_granted_scopes: 'true', prompt: 'consent' });
  }
  async function gFetch(url, opts = {}) {
    const tok = gTok(); if (!tok) throw new Error('Google no conectado o caducado (el permiso dura 1 hora; pulsa Reconectar)');
    return origFetch(url, { ...opts, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  }
  let gsession = null, prefetch = { running: false, error: '', queue: [] };
  const baseUrls = new Map();
  async function pickerSession() {
    const r = await gFetch('https://photospicker.googleapis.com/v1/sessions', { method: 'POST', body: '{}' });
    const j = await r.json(); if (!r.ok) throw new Error('picker: ' + JSON.stringify(j).slice(0, 300));
    gsession = { id: j.id, pickerUri: j.pickerUri, processed: false };
    return { id: j.id, pickerUri: j.pickerUri.replace(/\/+$/, '') + '/autoclose' };
  }
  async function pollPicker() {
    if (!gsession) return { status: 'none' };
    const r = await gFetch('https://photospicker.googleapis.com/v1/sessions/' + gsession.id);
    const j = await r.json();
    if (!r.ok) { gsession = null; return { status: 'expired', error: JSON.stringify(j).slice(0, 200) }; }
    if (!j.mediaItemsSet) return { status: 'waiting' };
    if (!gsession.processed) {
      gsession.processed = true;
      const out = []; let pageToken = '';
      do {
        const rr = await gFetch('https://photospicker.googleapis.com/v1/mediaItems?' + new URLSearchParams({ sessionId: gsession.id, pageSize: '100', ...(pageToken ? { pageToken } : {}) }));
        const jj = await rr.json(); if (!rr.ok) throw new Error('picker list: ' + JSON.stringify(jj).slice(0, 300));
        for (const m of jj.mediaItems || []) if (m.type === 'PHOTO' && m.mediaFile?.baseUrl) out.push(m);
        pageToken = jj.nextPageToken || '';
      } while (pageToken && out.length < 1500);
      const known = new Set(LS.get('photoIdx', []));
      for (const m of out) { baseUrls.set(m.id, m.mediaFile.baseUrl); known.add(m.id); prefetch.queue.push(m.id); }
      LS.set('photoIdx', [...known]);
      runPrefetch(gsession.id);
    }
    return { status: 'ready', total: LS.get('photoIdx', []).length };
  }
  async function runPrefetch(sessionId) {
    if (prefetch.running) return; prefetch.running = true; prefetch.error = '';
    const worker = async () => {
      while (prefetch.queue.length) {
        const id = prefetch.queue.shift(); if (photoIds.has(id) || !baseUrls.has(id)) continue;
        try {
          const r = await gFetch(baseUrls.get(id) + '=w1000-h1000', { headers: { 'Content-Type': 'image/jpeg' } });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const blob = await r.blob();
          await idb('photos', 'readwrite', s => s.put(blob, id)); photoIds.add(id);
        } catch (e) { prefetch.error = String(e.message || e).slice(0, 120); }
        await sleep(80);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    prefetch.running = false;
    try { if (sessionId) await gFetch('https://photospicker.googleapis.com/v1/sessions/' + sessionId, { method: 'DELETE' }); } catch {}
  }
  const photosState = () => ({ configured: !!gId(), connected: !!gTok(), total: LS.get('photoIdx', []).length, cached: photoIds.size, downloading: prefetch.running, pending: prefetch.queue.length, error: prefetch.error });

  // ---------- URLs locales (fotos, foto semilla) para <img> ----------
  window.resolveUrl = async u => {
    await ready;
    if (u.startsWith('/api/photo/')) {
      const id = decodeURIComponent(u.slice('/api/photo/'.length));
      if (blobUrls.has(id)) return blobUrls.get(id);
      const blob = await idb('photos', 'readonly', s => s.get(id)); if (!blob) return u;
      const url = URL.createObjectURL(blob); blobUrls.set(id, url); return url;
    }
    if (u.startsWith('/api/target')) {
      const v = (u.match(/v=(\d+)/) || [])[1] || 'x';
      if (blobUrls.has('t' + v)) return blobUrls.get('t' + v);
      const rec = await idb('meta', 'readonly', s => s.get('target')); if (!rec) return u;
      const url = URL.createObjectURL(rec); blobUrls.set('t' + v, url); return url;
    }
    return u;
  };

  // ---------- retorno de OAuth (esta página es el redirect URI) ----------
  const oauthDone = (async () => {
    const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
    let msg = null;
    if (q.get('state')?.startsWith('s')) {
      const p = LS.get('pkce', null);
      if (q.get('error')) msg = 'Spotify: ' + q.get('error');
      else if (!p || p.state !== q.get('state')) msg = 'Estado inválido. Vuelve a pulsar Conectar Spotify.';
      else { try { await spotifyToken({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT, code_verifier: p.verifier }); } catch (e) { msg = String(e.message || e).slice(0, 300); } }
    } else if (h.get('state')?.startsWith('g') || (q.get('state')?.startsWith('g'))) {
      if (h.get('error') || q.get('error')) msg = 'Google: ' + (h.get('error') || q.get('error'));
      else if (h.get('state') !== LS.get('gstate', null)) msg = 'Estado inválido. Vuelve a pulsar Conectar Google.';
      else LS.set('gtokens', { access_token: h.get('access_token'), expires_at: Date.now() + (Number(h.get('expires_in') || 3600) - 60) * 1000 });
    } else return;
    history.replaceState(null, '', location.pathname + '?wizard=1' + (msg ? '&err=' + encodeURIComponent(msg) : ''));
  })();

  window.oauthReady = oauthDone;
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href]'); if (!a) return;
    const h = a.getAttribute('href');
    if (h === '/login') { e.preventDefault(); spotifyLogin(); }
    else if (h === '/gauth') { e.preventDefault(); googleLogin(); }
  }, true);

  // ---------- el "servidor" ----------
  async function handle(path, url, init) {
    await Promise.all([ready, oauthDone]);
    const method = (init?.method || 'GET').toUpperCase();
    const body = init?.body;
    if (path === '/api/state') {
      const now = await nowPlaying();
      if (now.id && lyricsFor.id !== now.id) {
        lyricsFor = { id: now.id, data: { found: false, synced: false, lines: [], loading: true } };
        const id = now.id;
        fetchLyrics(now).then(d => { if (lyricsFor.id === id) lyricsFor.data = d; }).catch(() => { if (lyricsFor.id === id) lyricsFor.data = { found: false, synced: false, lines: [] }; });
      }
      return json({ now, lyrics: now.id ? lyricsFor.data : null, settings: getSettings(), serverTime: Date.now(), needsClientId: !spId(), hasTarget: !!target, targetVersion: target?.version || 0, photos: photosState() });
    }
    if (path === '/api/settings' && method === 'POST') {
      const patch = JSON.parse(body || '{}'), s = getSettings();
      for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in patch) s[k] = k === 'mix' ? { ...s.mix, ...patch.mix } : patch[k];
      LS.set('settings', s); return json(s);
    }
    if (path === '/api/item') {
      const p = url.searchParams, type = p.get('type'), q = (p.get('q') || '').slice(0, 80), n = Number(p.get('n') || 0), lang = p.get('lang') || 'en';
      let item = type === 'mine' ? randomPhoto(n) : (q ? await getItem(type, q, n, lang) : null);
      if (item && item._id) { item.src = item.thumb = await window.resolveUrl(item.src); delete item._id; }
      return json(item || { kind: 'none' });
    }
    if (path === '/api/connections') {
      return json({ mode: 'standalone',
        spotify: { clientId: spId(), configured: !!spId(), connected: !!LS.get('tokens', null), redirectUri: REDIRECT },
        google: { clientId: gId(), hasSecret: true, noSecret: true, configured: !!gId(), connected: !!gTok(), redirectUri: REDIRECT, origin: location.origin } });
    }
    if (path === '/api/config' && method === 'POST') {
      const p = JSON.parse(body || '{}'), c = cfg();
      if ('spotifyClientId' in p) c.spotifyClientId = String(p.spotifyClientId || '').trim().slice(0, 300);
      if ('googleClientId' in p) c.googleClientId = String(p.googleClientId || '').trim().slice(0, 300);
      LS.set('config', c); return json({ ok: true });
    }
    if (path === '/api/spotify/logout') { LS.del('tokens'); LS.del('now'); return json({ ok: true }); }
    if (path === '/api/google/logout') { LS.del('gtokens'); gsession = null; return json({ ok: true }); }
    if (path === '/api/photos/session' && method === 'POST') { try { return json(await pickerSession()); } catch (e) { return json({ error: String(e.message || e) }, 400); } }
    if (path === '/api/photos/poll') { try { return json(await pollPicker()); } catch (e) { return json({ status: 'error', error: String(e.message || e) }, 400); } }
    if (path === '/api/photos' && method === 'DELETE') {
      await idb('photos', 'readwrite', s => s.clear()); photoIds.clear(); prefetch.queue.length = 0; LS.set('photoIdx', []);
      for (const [k, u] of blobUrls) if (!k.startsWith('t')) { URL.revokeObjectURL(u); blobUrls.delete(k); }
      return json({ ok: true });
    }
    if (path === '/api/target') {
      if (method === 'POST') {
        const type = (init.headers && (init.headers['Content-Type'] || init.headers['content-type'])) || body.type || '';
        if (!/^image\/(png|jpe?g|webp|gif)$/.test(type)) return json({ error: 'Solo png, jpg, webp o gif' }, 400);
        if (body.size > 15e6) return json({ error: 'Archivo demasiado grande' }, 400);
        target = { type, version: Date.now() };
        await idb('meta', 'readwrite', s => { s.put(body, 'target'); s.put(target, 'targetMeta'); });
        const s = getSettings(); s.mosaicReset = (s.mosaicReset || 0) + 1; LS.set('settings', s);
        return json(target);
      }
      if (method === 'DELETE') { target = null; await idb('meta', 'readwrite', s => { s.delete('target'); s.delete('targetMeta'); }); return json({ ok: true }); }
    }
    return null;
  }
  window.fetch = function (input, init) {
    let u; try { u = new URL(typeof input === 'string' ? input : input.url, location.href); } catch { return origFetch(input, init); }
    if (u.origin === location.origin && u.pathname.startsWith('/api/')) {
      return handle(u.pathname, u, init).then(r => r || new Response('No encontrado', { status: 404 }));
    }
    return origFetch(input, init);
  };

  // pantalla encendida mientras se proyecta
  if (/index\.html$|\/$/.test(location.pathname)) {
    let lock = null;
    const grab = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch {} };
    addEventListener('pointerdown', grab, { once: true });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && lock) grab(); });
  }
  // registro del service worker (instalable y funciona sin conexión para la interfaz)
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
