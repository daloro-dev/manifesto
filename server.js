// Manifesto — servidor local sin dependencias (Node 18+)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 8888);
const HOST = process.env.HOST || '0.0.0.0'; // 0.0.0.0 permite usar el panel desde el celular
const CONFIG_FILE = path.join(ROOT, 'config.json');
const TOKEN_FILE = path.join(ROOT, '.tokens.json');
const SETTINGS_FILE = path.join(ROOT, 'settings.json');
const TARGET_FILE = path.join(ROOT, 'target.bin');
const TARGET_META = path.join(ROOT, 'target.json');

const config = fs.existsSync(CONFIG_FILE) ? JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) : {};
const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || config.spotifyClientId || '';
const REDIRECT_URI = `http://127.0.0.1:${PORT}/callback`;
const GID = process.env.GOOGLE_CLIENT_ID || config.googleClientId || '';
const GSECRET = process.env.GOOGLE_CLIENT_SECRET || config.googleClientSecret || '';
const GREDIRECT = `http://127.0.0.1:${PORT}/gcallback`;
const UA = 'Manifesto/1.0 (personal projection app)';

// ---------- ajustes (sliders) ----------
const DEFAULT_SETTINGS = {
  relevance: 30,      // 0 = estrictamente ligado a letra/artista, 100 = aleatorio con la letra como semilla
  density: 14,        // elementos por collage (2–40)
  mode: 'lyrics',     // 'lyrics' = cambia con los versos, 'timer' = cada N segundos
  linesPerCollage: 4, // versos por collage en modo lyrics
  seconds: 25,        // segundos por collage en modo timer
  mix: { art: 30, photo: 22, drawing: 12, quote: 16, poem: 8, word: 12, mine: 0 },
  reuse: 55,          // % de piezas que se reciclan al azar de todo lo descargado en la sesión
  textRain: 55,       // intensidad de la lluvia de palabras y citas sobre el collage (0 = apagada)
  v: 2,               // versión de ajustes (migración de valores por defecto)
  overlap: 12,        // % de traslape entre piezas
  rotation: 4,        // grados máximos de giro
  gap: 6,             // px entre piezas
  filter: 'none',     // none | gray | sepia | duotone
  showTitle: true,
  captions: true,
  mood: 'default',    // ver public/moods.js
  effect: 'collage',  // collage | grid | polaroid | kaleidoscope | vortex | tunnel
  segments: 8,        // sectores del caleidoscopio
  motion: 'calm',     // calm | pulse | glitch | sway
  mosaicCols: 60,     // columnas del fotomosaico
  mosaicTint: 28,     // % de color de la foto semilla sobre cada pieza
  mosaicGhost: 10,    // % de opacidad de la foto semilla bajo el mosaico
  mosaicRate: 40,     // piezas por segundo
  mosaicPeek: 6,      // segundos que se ve el collage antes de dar paso al mosaico (0 = nunca)
  mosaicTol: 70,      // tolerancia de color para aceptar una pieza
  mosaicFit: 'contain',
  mosaicReset: 0,
  seedLock: false,
  seed: 1234,
  reroll: 0,          // se incrementa para forzar un collage nuevo
};
let settings = { ...DEFAULT_SETTINGS };
try {
  const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  settings = { ...DEFAULT_SETTINGS, ...saved };
  if (saved.v !== DEFAULT_SETTINGS.v) { settings.density = DEFAULT_SETTINGS.density; settings.mix = { ...DEFAULT_SETTINGS.mix }; settings.v = DEFAULT_SETTINGS.v; }   // v2: más piezas y más texto
} catch {}
function saveSettings() { try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2)); } catch {} }

// ---------- utilidades ----------
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return v;
}
let wmChain = Promise.resolve(), wmPending = 0, wmCooldownUntil = 0;
const isWM = u => /(wikimedia|wikiquote|wikisource|wikipedia)\.org/.test(u);
// Las APIs de Wikimedia se consultan de una en una; si hay 429 se enfría 20 s y si hay cola larga se rechaza rápido
function throttled(fn) {
  if (Date.now() < wmCooldownUntil) return Promise.reject(new Error('wikimedia en enfriamiento'));
  if (wmPending >= 8) return Promise.reject(new Error('wikimedia ocupado'));
  wmPending++;
  const p = wmChain.then(fn, fn).finally(() => wmPending--);
  wmChain = p.then(() => new Promise(r => setTimeout(r, 200)), () => new Promise(r => setTimeout(r, 200)));
  return p;
}
async function getJSON(url, opts = {}) {
  if (isWM(url)) return throttled(() => getJSONRaw(url, opts, 1));
  return getJSONRaw(url, opts, 0);
}
async function getJSONRaw(url, opts = {}, retries = 0) {
  const r = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) }, signal: AbortSignal.timeout(9000) });
  if (r.status === 429 && isWM(url)) wmCooldownUntil = Date.now() + 20000;
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
function pick(arr, n) { return arr.length ? arr[Math.abs(n) % arr.length] : undefined; }
const stripHtml = s => String(s || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// ---------- Spotify (OAuth PKCE, sin client secret) ----------
let tokens = null;
try { tokens = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')); } catch {}
let pkce = null;
const b64u = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function loginUrl() {
  const verifier = b64u(crypto.randomBytes(48));
  const state = b64u(crypto.randomBytes(12));
  pkce = { verifier, state };
  const p = new URLSearchParams({
    client_id: CLIENT_ID, response_type: 'code', redirect_uri: REDIRECT_URI,
    scope: 'user-read-currently-playing user-read-playback-state',
    code_challenge_method: 'S256', code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), state,
  });
  return 'https://accounts.spotify.com/authorize?' + p;
}
async function tokenRequest(body) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error('token: ' + JSON.stringify(j));
  tokens = { access_token: j.access_token, refresh_token: j.refresh_token || tokens?.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokens));
}
async function accessToken() {
  if (!tokens) return null;
  if (Date.now() > tokens.expires_at) await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
  return tokens.access_token;
}
let nowCache = { t: 0, v: null };
const MOCK = process.env.MOCK ? process.env.MOCK.split('|') : null; // MOCK="Artista|Título|segundos" para probar sin Spotify
const mockStart = Date.now();
async function nowPlaying() {
  if (MOCK) {
    const dur = Number(MOCK[2] || 240) * 1000;
    return { status: 'playing', id: 'mock-' + MOCK[1], title: MOCK[1], artist: MOCK[0], artists: [MOCK[0]], album: '', durationMs: dur, progressMs: (Date.now() - mockStart) % dur, fetchedAt: Date.now() };
  }
  if (Date.now() - nowCache.t < 1500) return nowCache.v;
  let v = { status: tokens ? 'idle' : 'login' };
  if (tokens) {
    try {
      const tok = await accessToken();
      const r = await fetch('https://api.spotify.com/v1/me/player/currently-playing', { headers: { Authorization: 'Bearer ' + tok } });
      if (r.status === 204) v = { status: 'idle' };
      else if (r.status === 429) v = { ...(nowCache.v || { status: 'idle' }), rateLimited: true };
      else if (r.ok) {
        const j = await r.json();
        const it = j.item;
        if (it && j.currently_playing_type === 'track') {
          v = {
            status: j.is_playing ? 'playing' : 'paused',
            id: it.id, title: it.name, artist: it.artists.map(a => a.name).join(', '),
            artists: it.artists.map(a => a.name), album: it.album?.name, durationMs: it.duration_ms,
            progressMs: j.progress_ms, fetchedAt: Date.now(), cover: it.album?.images?.[0]?.url,
          };
        } else v = { status: 'idle' };
      } else if (r.status === 401) { tokens = null; v = { status: 'login' }; }
      else v = { status: 'error', code: r.status };
    } catch (e) { v = { status: 'error', message: String(e.message || e) }; }
  }
  nowCache = { t: Date.now(), v };
  return v;
}

// ---------- letras (LRCLIB) ----------
function parseLrc(lrc) {
  const out = [];
  for (const raw of lrc.split('\n')) {
    const m = raw.match(/^\s*((?:\[\d+:\d+(?:\.\d+)?\])+)\s*(.*)$/);
    if (!m) continue;
    const text = m[2].trim();
    for (const tm of m[1].matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)) out.push({ t: (Number(tm[1]) * 60 + Number(tm[2])) * 1000, text });
  }
  return out.sort((a, b) => a.t - b.t);
}
async function fetchLyrics(track) {
  const key = `lyr:${track.id}`;
  return cached(key, 6 * 3600e3, async () => {
    const q = new URLSearchParams({ track_name: track.title, artist_name: track.artists[0], album_name: track.album || '', duration: Math.round(track.durationMs / 1000) });
    let j = null;
    try { j = await getJSON('https://lrclib.net/api/get?' + q); } catch {}
    if (!j) {
      try {
        const res = await getJSON('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: track.title, artist_name: track.artists[0] }));
        j = res.find(x => x.syncedLyrics) || res[0] || null;
      } catch {}
    }
    if (!j) return { found: false, synced: false, lines: [] };
    if (j.syncedLyrics) return { found: true, synced: true, lines: parseLrc(j.syncedLyrics).filter(l => l.text) };
    if (j.plainLyrics) return { found: true, synced: false, lines: j.plainLyrics.split('\n').map(t => t.trim()).filter(Boolean).map((text, i) => ({ t: 0, text })) };
    return { found: false, synced: false, lines: [] };
  });
}

// ---------- fuentes de imagen ----------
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
      const o = await cached(`meto:${id}`, 86400e3, () => getJSON(`https://collectionapi.metmuseum.org/public/collection/v1/objects/${id}`));
      if (o.primaryImageSmall || o.primaryImage) {
        return { kind: 'image', src: o.primaryImage || o.primaryImageSmall, thumb: o.primaryImageSmall, caption: [o.artistDisplayName, o.title, o.objectDate].filter(Boolean).join(' · '), source: 'The Met' };
      }
    } catch {}
  }
  return null;
}
async function aicItem(q, n) {
  const j = await cached(`aic:${q}`, 3600e3, () => getJSON(`https://api.artic.edu/api/v1/artworks/search?q=${encodeURIComponent(q)}&query[term][is_public_domain]=true&fields=id,title,image_id,artist_title,date_display&limit=40`));
  const withImg = (j.data || []).filter(d => d.image_id);
  const d = pick(withImg, n);
  if (!d) return null;
  const base = `https://www.artic.edu/iiif/2/${d.image_id}`;
  return { kind: 'image', src: `${base}/full/1000,/0/default.jpg`, thumb: `${base}/full/600,/0/default.jpg`, caption: [d.artist_title, d.title, d.date_display].filter(Boolean).join(' · '), source: 'Art Institute of Chicago' };
}
async function commonsItem(q, n, extra = '') {
  const j = await cached(`wc:${q}:${extra}`, 3600e3, () => getJSON('https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: `filetype:bitmap ${extra} ${q}`.trim(), gsrnamespace: '6', gsrlimit: '30',
    prop: 'imageinfo', iiprop: 'url|extmetadata|size', iiurlwidth: '1000', format: 'json', formatversion: '2',
  })));
  const pages = (j.query?.pages || []).filter(p => p.imageinfo?.[0]?.thumburl && p.imageinfo[0].width >= 500);
  const p = pick(pages, n);
  if (!p) return null;
  const ii = p.imageinfo[0];
  const meta = ii.extmetadata || {};
  const lic = meta.LicenseShortName?.value || '';
  return { kind: 'image', src: ii.thumburl, thumb: ii.thumburl, caption: stripHtml(meta.ObjectName?.value || p.title.replace(/^File:/, '')), credit: stripHtml(meta.Artist?.value || '').slice(0, 60), license: lic, source: 'Wikimedia Commons' };
}

// ---------- citas y poemas ----------
const wikiClean = t => t
  .replace(/<ref[^>]*\/>/g, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '').replace(/\{\{[^{}]*\}\}/g, '')
  .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[https?:[^\s\]]+\s*([^\]]*)\]/g, '$1')
  .replace(/'{2,}/g, '').replace(/<[^>]+>/g, '').replace(/&ndash;/g, '–').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
async function quoteItem(q, n, lang) {
  const langs = lang === 'es' ? ['es', 'en'] : ['en', 'es'];
  const word = q.split(' ')[0].toLowerCase();
  for (const l of langs) {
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
      const j = await cached(`pdb:${word}`, 3600e3, () => getJSON(`https://poetrydb.org/lines,poemcount/${word};12/title,author,lines`));
      if (Array.isArray(j) && j.length) {
        const p = pick(j.filter(x => x.lines?.length >= 4), n) || j[0];
        const lines = p.lines.filter(Boolean);
        const lw = q.split(' ')[0].toLowerCase();
        let idx = lines.findIndex(l => l.toLowerCase().includes(lw));
        if (idx < 0) idx = 0;
        const start = Math.max(0, Math.min(idx - 1, lines.length - 4));
        return { kind: 'poem', text: lines.slice(start, start + 4).join('\n'), author: p.author, title: p.title, source: 'PoetryDB' };
      }
    } catch {}
  }
  try {
    const l = lang === 'es' ? 'es' : 'en';
    const j = await cached(`ws:${l}:${q}`, 3600e3, () => getJSON(`https://${l}.wikisource.org/w/api.php?` + new URLSearchParams({
      action: 'query', generator: 'search', gsrsearch: q, gsrlimit: '15', gsrnamespace: '0', prop: 'extracts', explaintext: '1', exlimit: 'max', exchars: '1500', format: 'json', formatversion: '2' })));
    const pages = (j.query?.pages || []).filter(p => p.extract && p.extract.length > 80);
    const p = pick(pages, n);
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
  // cada fuente falla por separado (p. ej. Wikimedia con 429) sin impedir que se intente la siguiente
  const T = fn => async () => { try { return await fn(); } catch (e) { console.warn('[src]', type, q, String(e.message).slice(0, 60)); return null; } };
  const first = async fns => { for (const f of fns) { const r = await T(f)(); if (r) return r; } return null; };
  const es = lang === 'es';
  if (type === 'art') return first(es
    ? [() => commonsItem(q, n, 'painting'), () => metItem(q, n), () => aicItem(q, n)]
    : [() => (n % 2 ? aicItem(q, n) : metItem(q, n)), () => metItem(q, n), () => aicItem(q, n), () => commonsItem(q, n, 'painting')]);
  if (type === 'drawing') return first([...(es ? [] : [() => metItem(q, n, '&medium=Drawings%7CPrints')]), () => commonsItem(q, n, 'drawing'), () => metItem(q, n, '&medium=Drawings%7CPrints')]);
  if (type === 'photo') return first([() => commonsItem(q, n, 'photograph'), () => commonsItem(q, n), () => aicItem(q, n)]);
  if (type === 'quote') return first([() => quoteItem(q, n, lang)]);
  if (type === 'poem') return first([() => poemItem(q, n, lang)]);
  return null;
}

// ---------- foto semilla e imágenes proxy ----------
let target = null; // { type, version }
try { if (fs.existsSync(TARGET_FILE)) target = JSON.parse(fs.readFileSync(TARGET_META, 'utf8')); } catch {}
const readBuffer = (req, max) => new Promise((res, rej) => { const ch = []; let n = 0; req.on('data', c => { n += c.length; if (n > max) { rej(new Error('Archivo demasiado grande')); req.destroy(); } else ch.push(c); }); req.on('end', () => res(Buffer.concat(ch))); req.on('error', rej); });
const IMG_HOSTS = /^(images\.metmuseum\.org|www\.artic\.edu|upload\.wikimedia\.org|thumb\.wikimedia\.org)$/;
const imgCache = new Map();
async function proxyImage(u) {
  const url = new URL(u);
  if (url.protocol !== 'https:' || !IMG_HOSTS.test(url.hostname)) throw new Error('host no permitido');
  const hit = imgCache.get(u);
  if (hit) return hit;
  const run = async () => {
    const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`${r.status}`);
    const type = r.headers.get('content-type') || 'image/jpeg';
    if (!type.startsWith('image/')) throw new Error('no es imagen');
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 8e6) throw new Error('imagen muy grande');
    return { type, buf };
  };
  const v = await run();
  imgCache.set(u, v);
  if (imgCache.size > 300) imgCache.delete(imgCache.keys().next().value);
  return v;
}


// ---------- Google Photos (Picker API) ----------
const PHOTO_DIR = path.join(ROOT, 'photos-cache');
const PHOTO_INDEX = path.join(ROOT, 'photos.json');
const GTOKEN_FILE = path.join(ROOT, '.gtokens.json');
let gtokens = null, gpkce = null, gsession = null;
try { gtokens = JSON.parse(fs.readFileSync(GTOKEN_FILE, 'utf8')); } catch {}
let photoIdx = { items: [] };
try { photoIdx = JSON.parse(fs.readFileSync(PHOTO_INDEX, 'utf8')); } catch {}
const safeId = id => String(id).replace(/[^\w-]/g, '_');
const cachedIds = new Set();
try { fs.mkdirSync(PHOTO_DIR, { recursive: true }); for (const f of fs.readdirSync(PHOTO_DIR)) if (f.endsWith('.jpg')) cachedIds.add(f.slice(0, -4)); } catch {}
const baseUrls = new Map();     // id -> baseUrl (válida ~60 min, solo en memoria)
let prefetch = { running: false, error: '', queue: [] };

function googleLoginUrl() {
  const verifier = b64u(crypto.randomBytes(48)); const state = b64u(crypto.randomBytes(12));
  gpkce = { verifier, state };
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: GID, redirect_uri: GREDIRECT, response_type: 'code', scope: 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly',
    access_type: 'offline', prompt: 'consent', state, code_challenge_method: 'S256', code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()),
  });
}
async function gTokenRequest(body) {
  const p = { client_id: GID, ...body }; if (GSECRET) p.client_secret = GSECRET;
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(p) });
  const j = await r.json();
  if (!r.ok) throw new Error('google token: ' + JSON.stringify(j));
  gtokens = { access_token: j.access_token, refresh_token: j.refresh_token || gtokens?.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
  fs.writeFileSync(GTOKEN_FILE, JSON.stringify(gtokens));
}
async function gAccess() {
  if (!gtokens) return null;
  if (Date.now() > gtokens.expires_at) await gTokenRequest({ grant_type: 'refresh_token', refresh_token: gtokens.refresh_token });
  return gtokens.access_token;
}
async function gFetch(url, opts = {}) {
  const tok = await gAccess();
  if (!tok) throw new Error('Google no conectado');
  return fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', ...(opts.headers || {}) }, signal: AbortSignal.timeout(20000) });
}
async function createPickerSession() {
  const r = await gFetch('https://photospicker.googleapis.com/v1/sessions', { method: 'POST', body: '{}' });
  const j = await r.json();
  if (!r.ok) throw new Error('picker: ' + JSON.stringify(j).slice(0, 300));
  gsession = { id: j.id, pickerUri: j.pickerUri, processed: false, startedAt: Date.now() };
  return gsession;
}
async function listPicked(sessionId) {
  const out = []; let pageToken = '';
  do {
    const r = await gFetch(`https://photospicker.googleapis.com/v1/mediaItems?${new URLSearchParams({ sessionId, pageSize: '100', ...(pageToken ? { pageToken } : {}) })}`);
    const j = await r.json();
    if (!r.ok) throw new Error('picker list: ' + JSON.stringify(j).slice(0, 300));
    for (const m of j.mediaItems || []) if (m.type === 'PHOTO' && m.mediaFile?.baseUrl) out.push(m);
    pageToken = j.nextPageToken || '';
  } while (pageToken && out.length < 3000);
  return out;
}
async function pollPicker() {
  if (!gsession) return { status: 'none' };
  const r = await gFetch(`https://photospicker.googleapis.com/v1/sessions/${gsession.id}`);
  const j = await r.json();
  if (!r.ok) { gsession = null; return { status: 'expired', error: JSON.stringify(j).slice(0, 200) }; }
  if (!j.mediaItemsSet) return { status: 'waiting' };
  if (!gsession.processed) {
    gsession.processed = true;
    const picked = await listPicked(gsession.id);
    const known = new Set(photoIdx.items.map(i => i.id));
    for (const m of picked) {
      baseUrls.set(m.id, m.mediaFile.baseUrl);
      if (!known.has(m.id)) photoIdx.items.push({ id: m.id, w: m.mediaFile.mediaFileMetadata?.width, h: m.mediaFile.mediaFileMetadata?.height, t: m.createTime });
      prefetch.queue.push(m.id);
    }
    fs.writeFileSync(PHOTO_INDEX, JSON.stringify(photoIdx));
    runPrefetch(gsession.id);
  }
  return { status: 'ready', total: photoIdx.items.length };
}
async function runPrefetch(sessionId) {
  if (prefetch.running) return;
  prefetch.running = true; prefetch.error = '';
  const worker = async () => {
    while (prefetch.queue.length) {
      const id = prefetch.queue.shift();
      if (cachedIds.has(safeId(id)) || !baseUrls.has(id)) continue;
      try {
        const r = await gFetch(baseUrls.get(id) + '=w1000-h1000', { headers: { 'Content-Type': 'image/jpeg' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        fs.writeFileSync(path.join(PHOTO_DIR, safeId(id) + '.jpg'), Buffer.from(await r.arrayBuffer()));
        cachedIds.add(safeId(id));
      } catch (e) { prefetch.error = String(e.message || e).slice(0, 120); }
      await new Promise(r => setTimeout(r, 80));
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  prefetch.running = false;
  try { if (sessionId) await gFetch(`https://photospicker.googleapis.com/v1/sessions/${sessionId}`, { method: 'DELETE' }); } catch {}
}
function photosState() {
  return { configured: !!(GID), connected: !!gtokens, total: photoIdx.items.length, cached: cachedIds.size, downloading: prefetch.running, pending: prefetch.queue.length, error: prefetch.error };
}
function randomPhoto(n) {
  const ids = [...cachedIds];
  if (!ids.length) return null;
  const id = ids[Math.abs(n) % ids.length];
  return { kind: 'image', src: `/api/photo/${id}`, thumb: `/api/photo/${id}`, caption: '', source: 'Google Photos' };
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const send = (res, code, body, headers = {}) => { res.writeHead(code, { 'Cache-Control': 'no-store', ...headers }); res.end(body); };
const sendJSON = (res, obj, code = 200) => send(res, code, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8' });
const readBody = req => new Promise(r => { let b = ''; req.on('data', c => (b += c)); req.on('end', () => r(b)); });

let lyricsFor = { id: null, data: { found: false, synced: false, lines: [] } };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/login') {
      if (!CLIENT_ID) return send(res, 400, 'Falta spotifyClientId en config.json (ver README).');
      return send(res, 302, '', { Location: loginUrl() });
    }
    if (url.pathname === '/callback') {
      if (!pkce || url.searchParams.get('state') !== pkce.state) return send(res, 400, 'Estado inválido. Vuelve a /login.');
      await tokenRequest({ grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: REDIRECT_URI, code_verifier: pkce.verifier });
      return send(res, 302, '', { Location: '/control.html' });
    }
    if (url.pathname === '/gauth') {
      if (!GID) return send(res, 400, 'Falta googleClientId en config.json (ver README, sección Google Photos).');
      return send(res, 302, '', { Location: googleLoginUrl() });
    }
    if (url.pathname === '/gcallback') {
      if (!gpkce || url.searchParams.get('state') !== gpkce.state) return send(res, 400, 'Estado inválido. Vuelve a /gauth.');
      await gTokenRequest({ grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: GREDIRECT, code_verifier: gpkce.verifier });
      return send(res, 302, '', { Location: '/control.html' });
    }
    if (url.pathname === '/api/photos/session' && req.method === 'POST') {
      try { const g = await createPickerSession(); return sendJSON(res, { id: g.id, pickerUri: g.pickerUri.replace(/\/+$/, '') + '/autoclose' }); }
      catch (e) { return sendJSON(res, { error: String(e.message || e) }, 400); }
    }
    if (url.pathname === '/api/photos/poll') {
      try { return sendJSON(res, await pollPicker()); } catch (e) { return sendJSON(res, { status: 'error', error: String(e.message || e) }, 400); }
    }
    if (url.pathname === '/api/photos' && req.method === 'DELETE') {
      for (const id of cachedIds) { try { fs.unlinkSync(path.join(PHOTO_DIR, id + '.jpg')); } catch {} }
      cachedIds.clear(); photoIdx = { items: [] }; prefetch.queue.length = 0; fs.writeFileSync(PHOTO_INDEX, JSON.stringify(photoIdx));
      return sendJSON(res, { ok: true });
    }
    if (url.pathname.startsWith('/api/photo/')) {
      const id = safeId(decodeURIComponent(url.pathname.slice('/api/photo/'.length)));
      const f = path.join(PHOTO_DIR, id + '.jpg');
      if (!cachedIds.has(id) || !fs.existsSync(f)) return send(res, 404, 'No encontrada');
      return send(res, 200, fs.readFileSync(f), { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
    }
    if (url.pathname === '/api/target') {
      if (req.method === 'POST') {
        const type = (req.headers['content-type'] || '').split(';')[0];
        if (!/^image\/(png|jpe?g|webp|gif)$/.test(type)) return sendJSON(res, { error: 'Solo png, jpg, webp o gif' }, 400);
        const buf = await readBuffer(req, 15e6);
        fs.writeFileSync(TARGET_FILE, buf);
        target = { type, version: Date.now() };
        fs.writeFileSync(TARGET_META, JSON.stringify(target));
        settings.mosaicReset = (settings.mosaicReset || 0) + 1; saveSettings();
        return sendJSON(res, target);
      }
      if (req.method === 'DELETE') { target = null; try { fs.unlinkSync(TARGET_FILE); fs.unlinkSync(TARGET_META); } catch {} return sendJSON(res, { ok: true }); }
      if (!target) return send(res, 404, 'Sin foto semilla');
      return send(res, 200, fs.readFileSync(TARGET_FILE), { 'Content-Type': target.type });
    }
    if (url.pathname === '/api/img') {
      try {
        const { type, buf } = await proxyImage(url.searchParams.get('u') || '');
        return send(res, 200, buf, { 'Content-Type': type, 'Cache-Control': 'public, max-age=3600' });
      } catch (e) { return send(res, 502, String(e.message || e)); }
    }
    if (url.pathname === '/api/state') {
      const now = await nowPlaying();
      if (now.id && lyricsFor.id !== now.id) {
        lyricsFor = { id: now.id, data: { found: false, synced: false, lines: [], loading: true } };
        const id = now.id;
        fetchLyrics(now).then(d => { if (lyricsFor.id === id) lyricsFor.data = d; }).catch(() => { if (lyricsFor.id === id) lyricsFor.data = { found: false, synced: false, lines: [] }; });
      }
      return sendJSON(res, { now, lyrics: now.id ? lyricsFor.data : null, settings, serverTime: Date.now(), needsClientId: !CLIENT_ID, hasTarget: !!target, targetVersion: target?.version || 0, photos: photosState() });
    }
    if (url.pathname === '/api/settings' && req.method === 'POST') {
      const patch = JSON.parse((await readBody(req)) || '{}');
      for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in patch) settings[k] = k === 'mix' ? { ...settings.mix, ...patch.mix } : patch[k];
      saveSettings();
      return sendJSON(res, settings);
    }
    if (url.pathname === '/api/item') {
      const type = url.searchParams.get('type');
      const q = (url.searchParams.get('q') || '').slice(0, 80);
      const n = Number(url.searchParams.get('n') || 0);
      const lang = url.searchParams.get('lang') || 'en';
      const item = type === 'mine' ? randomPhoto(n) : (q ? await getItem(type, q, n, lang) : null);
      return sendJSON(res, item || { kind: 'none' });
    }
    // estáticos
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.normalize(path.join(PUBLIC, p));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'No encontrado');
    return send(res, 200, fs.readFileSync(file), { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  } catch (e) {
    console.error(e);
    return send(res, 500, String(e.message || e));
  }
});
server.listen(PORT, HOST, () => {
  console.log(`\nManifesto listo:\n  Proyector: http://127.0.0.1:${PORT}/\n  Control:   http://127.0.0.1:${PORT}/control.html\n  ${tokens ? 'Spotify: sesión guardada' : 'Spotify: abre /login para conectar'}\n`);
});
module.exports = { parseLrc, getItem };
