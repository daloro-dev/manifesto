// Proyector: motor de collage dirigido por la letra de la canción en reproducción
(() => {
  'use strict';

  // ---------- utilidades: hash, PRNG, palabras ----------
  const hash = s => { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const mulberry32 = a => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  const STOP_ES = new Set('a al algo algunas algunos ante antes aqui aquí asi así aun aún aunque bien cada casi como con contra cual cuando de del desde donde dos el ella ellas ellos en entre era eres es esa esas ese eso esos esta estaba estar este esto estos estoy fue fui ha hace hacer han hasta hay la las le les lo los mas más me mi mis mucho muy nada ni no nos nosotros nuestro o os otra otro para pero poco por porque que quien se sea ser si sí sin sobre sois solo sólo son soy su sus también tan tanto te tengo ti tiene todo todos tu tus un una uno unos vez vosotros voy yo ya'.split(' '));
  const STOP_EN = new Set('a about after again all also am an and any are as at be because been before being between both but by can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its just like me more most my no nor not now of off on once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yeah ooh oh baby gonna wanna gotta cause ain dont cant wont im ive ill youre thats'.split(' '));
  const VISUAL = 'ocean mountain portrait garden night city animal flower machine storm river forest bird horse ship window mirror moon sun rain snow fire stone bridge door road house child face hands dance music dream clouds desert island tree harbor lantern clock book letter star sky sea field winter summer autumn spring cathedral market train butterfly skull rose wolf fish boat lake cave tower wheel crown key candle shadow wings garden-gate violin mask map storm-sea sunrise sunset village river-bank cat dog lion ruins temple balcony café street lovers moonlight meadow orchard waterfall lighthouse cliff'.split(' ');

  const toWords = text => (text.toLowerCase().match(/\p{L}+/gu) || []);
  const keyWords = text => toWords(text).filter(w => w.length >= 4 && !STOP_ES.has(w) && !STOP_EN.has(w));
  function detectLang(lines) {
    let es = 0, en = 0;
    for (const l of lines) for (const w of toWords(l.text)) { if (STOP_ES.has(w)) es++; if (STOP_EN.has(w)) en++; }
    if (/[áéíóúñ¿¡]/i.test(lines.map(l => l.text).join(' '))) es += 15;
    return es > en ? 'es' : 'en';
  }
  const cleanTitle = t => t.replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/\s+-\s+.*$/, '').trim();

  // ---------- estado ----------
  const $ = id => document.getElementById(id);
  const stage = $('stage'), hud = $('hud'), msg = $('msg');
  let state = null, fetchedLocal = 0;
  let cur = null;          // { key, items, rngSeed }
  let building = 0;        // token para descartar construcciones obsoletas
  let lastGenSig = '', genTimer = null, lastLayoutSig = '';
  let mosaicOn = false;
  let trackCtx = null;     // datos derivados de la canción actual

  function buildTrackCtx(now, lyrics) {
    const lines = lyrics?.lines || [];
    const freq = new Map();
    for (const l of lines) for (const w of keyWords(l.text)) freq.set(w, (freq.get(w) || 0) + 1);
    const ranked = [...freq.entries()].sort((a, b) => b[1] - a[1]);
    return {
      id: now.id, hasLyrics: lines.length > 0, synced: !!lyrics?.synced,
      lang: lines.length ? detectLang(lines) : 'en',
      all: ranked.map(x => x[0]),
      top: ranked.slice(0, 40).map(x => x[0]),
      artist: now.artists?.[0] || now.artist, title: cleanTitle(now.title || ''),
    };
  }

  function positionMs() {
    const n = state?.now;
    if (!n || n.status === 'idle' || n.status === 'login') return 0;
    let p = n.progressMs + (state.serverTime - n.fetchedAt);
    if (n.status === 'playing') p += performance.now() - fetchedLocal;
    return Math.max(0, p);
  }
  function currentLineIndex(lines, pos) {
    let lo = 0, hi = lines.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (lines[m].t <= pos + 300) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans;
  }
  function segmentInfo(s, pos) {
    const lines = state.lyrics?.lines || [];
    if (s.mode === 'lyrics' && state.lyrics?.synced && lines.length) {
      const idx = Math.max(0, currentLineIndex(lines, pos));
      return { seg: Math.floor(idx / s.linesPerCollage), lineIdx: idx };
    }
    const seg = Math.floor(pos / 1000 / s.seconds);
    const lineIdx = lines.length ? Math.floor((seg * s.linesPerCollage)) % lines.length : 0;
    return { seg, lineIdx };
  }

  // ---------- consultas (relevancia) ----------
  function lineWordsFor(s, lineIdx, seg) {
    const lines = state.lyrics?.lines || [];
    if (!lines.length) return [];
    const L = Math.max(1, s.linesPerCollage);
    const start = state.lyrics.synced ? Math.floor(lineIdx / L) * L : lineIdx;
    return keyWords(lines.slice(start, start + L).map(l => l.text).join(' '));
  }
  function makeQuery(rng, s, ctx, lineWords) {
    const t = s.relevance / 100;
    const wS = (1 - t) * (1 - t), wR = t * t;       // extremos; el resto es "medio"
    const r = rng();
    const rpick = arr => arr[Math.floor(rng() * arr.length)];
    if (r < wS) {                                    // estricto: artista, título, palabras del pasaje actual
      const pool = [ctx.artist, ctx.title, ...lineWords, ...lineWords];
      const w = rpick(pool.filter(Boolean));
      if (w && w !== ctx.artist && w !== ctx.title && lineWords.length > 1 && rng() < 0.3) return `${w} ${rpick(lineWords)}`;
      return w || ctx.artist;
    }
    if (r < 1 - wR) {                                // medio: vocabulario de toda la canción
      const pool = ctx.top.length ? ctx.top : [ctx.title];
      return rpick(pool);
    }
    // aleatorio: la letra como semilla. Palabras al azar de toda la canción, a veces mutadas a un concepto visual por hash
    const base = ctx.all.length ? ctx.all : toWords(ctx.title + ' ' + ctx.artist);
    const a = base.length ? rpick(base) : rpick(VISUAL);
    const b = base.length ? rpick(base) : rpick(VISUAL);
    const mode = rng();
    if (mode < 0.35) return VISUAL[hash(a + b) % VISUAL.length];
    if (mode < 0.7) return `${a} ${VISUAL[hash(b) % VISUAL.length]}`;
    return a === b ? a : `${a} ${b}`;
  }

  function pickType(rng, mix) {
    const entries = Object.entries(mix).filter(([, v]) => v > 0);
    const total = entries.reduce((a, [, v]) => a + v, 0);
    if (!total) return 'word';
    let r = rng() * total;
    for (const [k, v] of entries) { if ((r -= v) <= 0) return k; }
    return entries[0][0];
  }

  // ---------- obtención de piezas ----------
  async function fetchOne(type, q, n, lang) {
    if (type === 'word') return null;
    try {
      const r = await fetch(`/api/item?${new URLSearchParams({ type, q, n, lang })}`);
      const j = await r.json();
      return j.kind === 'none' ? null : j;
    } catch { return null; }
  }
  const preload = src => new Promise(res => { const i = new Image(); const to = setTimeout(() => res(false), 9000); i.onload = () => { clearTimeout(to); res(true); }; i.onerror = () => { clearTimeout(to); res(false); }; i.src = src; });

  // Reserva de la sesión: todo lo descargado se puede reciclar al azar para cubrir más y cargar menos
  const POOL_MAX = 500;
  const pool = { art: [], photo: [], drawing: [], quote: [], poem: [] };
  const poolKeys = new Set();
  const itemKey = it => it.kind === 'image' ? (it.thumb || it.src) : it.text;
  function poolAdd(type, it) {
    if (!pool[type] || !it || it.kind === 'word' || it.kind === 'none') return;
    const k = type + '|' + itemKey(it);
    if (poolKeys.has(k)) return;
    poolKeys.add(k);
    pool[type].push(it);
    if (pool[type].length > POOL_MAX) poolKeys.delete(type + '|' + itemKey(pool[type].shift()));
  }
  window.__pool = pool;

  async function buildItems(s, ctx, seg, lineIdx, key) {
    const rng = mulberry32(hash(key));
    const lw = lineWordsFor(s, lineIdx, seg);
    const jobs = [];
    const N = Math.max(2, Math.min(40, s.density));
    const havePhotos = (state.photos?.cached || 0) > 0;
    for (let i = 0; i < N; i++) { const j = { type: pickType(rng, s.mix), n: Math.floor(rng() * 1e6), seed: Math.floor(rng() * 1e9) }; if (j.type === 'mine' && !havePhotos) j.type = 'art'; jobs.push(j); }
    let fetches = 0;
    const used = new Set();
    const items = await Promise.all(jobs.map(async job => {
      const jr = mulberry32(job.seed);
      const reuseRoll = jr(), pickRoll = jr();
      const bucket = pool[job.type];
      if (job.type !== 'word' && bucket && bucket.length >= 3 && reuseRoll < s.reuse / 100) {
        let pick = bucket[Math.floor(pickRoll * bucket.length)];
        for (let t = 0; t < 6 && used.has(itemKey(pick)); t++) pick = bucket[(Math.random() * bucket.length) | 0];   // evita repetir dentro del mismo collage
        used.add(itemKey(pick));
        return { ...pick, reused: true };                                                // reciclada al azar
      }
      let q = makeQuery(jr, s, ctx, lw), item = null;
      for (let attempt = 0; attempt < 2 && job.type !== 'word'; attempt++) {
        if (fetches++ > 14) break;                                                      // tope de peticiones por collage
        item = await fetchOne(job.type, q, job.n + attempt, ctx.lang);
        if (item && item.kind === 'image' && !(await preload(item.thumb || item.src))) item = null;
        if (item) break;
        q = makeQuery(jr, s, ctx, lw);
      }
      if (item) { poolAdd(job.type, item); used.add(itemKey(item)); }
      else if (bucket && bucket.length) item = { ...bucket[Math.floor(pickRoll * bucket.length)], reused: true };   // sin red: recicla en vez de caer a una palabra
      if (!item) item = { kind: 'word', text: (q.split(' ')[0] === ctx.artist ? ctx.title : q.split(' ')[0]) || ctx.title, hue: job.seed % 360 };
      item.q = q;
      return item;
    }));
    if (s.effect === 'photomosaic') items.forEach(it => { if (it.kind === 'image') window.Mosaic.addImage(it); });
    return items;
  }

  // Recolector: siempre trae más imágenes, citas y poemas en segundo plano para engordar la reserva
  let collecting = false;
  async function collectMore() {
    if (collecting) return;
    const s = state?.settings, now = state?.now;
    if (!s || !trackCtx || now?.status !== 'playing' || state.lyrics?.loading) return;
    const { lineIdx } = segmentInfo(s, positionMs());
    const lw = lineWordsFor(s, lineIdx, 0);
    const mix = { art: s.mix.art, photo: s.mix.photo, drawing: s.mix.drawing, quote: s.mix.quote, poem: s.mix.poem };   // 'mine' ya es local: no necesita recolector
    const mosaic = s.effect === 'photomosaic' && state.hasTarget;
    if (mosaic) { mix.quote = 0; mix.poem = 0; }
    collecting = true;
    const jobs = [0, 1, 2].map(async () => {
      const rng = mulberry32((Math.random() * 4e9) >>> 0);
      const type = pickType(rng, mix);
      for (let a = 0; a < 2; a++) {
        const q = makeQuery(rng, s, trackCtx, lw);
        const it = await fetchOne(type, q, Math.floor(rng() * 1e6), trackCtx.lang);
        if (!it) continue;
        if (it.kind === 'image') { if (!(await preload(it.thumb || it.src))) continue; if (mosaic) window.Mosaic.addImage(it); }
        poolAdd(type, it);
        return;
      }
    });
    try { await Promise.all(jobs); } finally { collecting = false; }
  }
  setInterval(collectMore, 2500);

  // ---------- lluvia de palabras y citas ----------
  const swarm = $('swarm');
  let swarmTimer = 0;
  function spawnText() {
    const s = state?.settings;
    if (!s || !trackCtx || state.now?.status !== 'playing' || !s.textRain) return;
    const max = 14 + Math.round(s.textRain * 0.5);
    if (swarm.childElementCount >= max) return;
    const cards = (window.MOODS[s.mood] || {}).cards;
    const card = cards ? cards[(Math.random() * cards.length) | 0] : null;
    const rng = Math.random;
    const lw = lineWordsFor(s, segmentInfo(s, positionMs()).lineIdx, 0);
    const el = document.createElement('div');
    const asQuote = rng() < 0.28 && (pool.quote.length || pool.poem.length);
    let text, cls;
    if (asQuote) {
      const src = pool.poem.length && (rng() < 0.4 || !pool.quote.length) ? pool.poem : pool.quote;
      const it = src[(rng() * src.length) | 0];
      const lines = it.text.split('\n');
      text = it.kind === 'poem' ? lines.slice(0, 1 + ((rng() * 2) | 0)).join('\n') : (it.text.length > 110 ? it.text.slice(0, 107).replace(/\s+\S*$/, '') + '…' : it.text);
      cls = 'sw-quote';
    } else {
      text = makeQuery(rng, { ...s, relevance: Math.min(100, s.relevance + 10) }, trackCtx, lw) || trackCtx.title;
      cls = 'sw-word';
    }
    el.className = 'sw ' + cls;
    el.textContent = text;
    const size = asQuote ? 15 + rng() * 14 : 18 + Math.pow(rng(), 2.2) * 120;
    const life = 3.5 + rng() * 6;
    el.style.cssText = `left:${(rng() * 92 - 4).toFixed(1)}%;top:${(rng() * 92 - 2).toFixed(1)}%;font-size:${size.toFixed(0)}px;--rot:${((rng() - 0.5) * 24).toFixed(1)}deg;--life:${life.toFixed(1)}s;` +
      (card ? `color:${card[1]};` + (asQuote ? `background:${card[0]};padding:.35em .7em;` : '') : (asQuote ? 'background:rgba(0,0,0,.55);padding:.35em .7em;' : ''));
    el.addEventListener('animationend', () => el.remove());
    swarm.appendChild(el);
  }
  setInterval(() => { const r = state?.settings?.textRain || 0; if (r) { spawnText(); if (r > 60) spawnText(); if (r > 85) spawnText(); } }, 420);

  // ---------- layout: particiones recursivas (treemap) con traslape y giro ----------
  const weight = it => (it.kind === 'quote' || it.kind === 'poem') ? 1.7 : it.kind === 'word' ? 0.8 : 1.1;
  function slice(rect, items, rng) {
    if (items.length === 1) return [{ rect, item: items[0] }];
    const k = Math.max(1, Math.min(items.length - 1, Math.round(items.length / 2 + (rng() - 0.5) * 1.4)));
    const A = items.slice(0, k), B = items.slice(k);
    const wa = A.reduce((a, i) => a + weight(i), 0), wb = B.reduce((a, i) => a + weight(i), 0);
    const f = wa / (wa + wb);
    if (rect.w >= rect.h) return [...slice({ x: rect.x, y: rect.y, w: rect.w * f, h: rect.h }, A, rng), ...slice({ x: rect.x + rect.w * f, y: rect.y, w: rect.w * (1 - f), h: rect.h }, B, rng)];
    return [...slice({ x: rect.x, y: rect.y, w: rect.w, h: rect.h * f }, A, rng), ...slice({ x: rect.x, y: rect.y + rect.h * f, w: rect.w, h: rect.h * (1 - f) }, B, rng)];
  }
  function shuffle(arr, rng) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  function fitText(el, text, w, h, factor) {
    let size = Math.max(14, Math.min(h * 0.5, Math.sqrt((w * h) / (Math.max(10, text.length) * factor))));
    if (factor < 2 && !/\s/.test(text)) size = Math.min(size, (w * 0.9) / (text.length * 0.62)); // palabra sola: que quepa a lo ancho
    el.style.fontSize = size + 'px';
  }

  // ---------- contenido de una celda (independiente del efecto) ----------
  function makeCell(item, rng, w, h, s, polaroid) {
    const el = document.createElement('div');
    el.className = 'cell k-' + item.kind;
    const cards = (window.MOODS[s.mood] || {}).cards;
    const card = cards ? cards[Math.floor(rng() * cards.length)] : null;
    if (item.kind === 'image') {
      let host = el;
      if (polaroid) {
        el.classList.add('polaroid');
        host = document.createElement('div'); host.className = 'pin'; el.appendChild(host);
      }
      const im = document.createElement('div');
      im.className = 'img';
      im.style.backgroundImage = `url("${item.thumb || item.src}")`;
      im.style.backgroundPosition = `${30 + rng() * 40}% ${30 + rng() * 40}%`;
      im.style.animationDuration = (40 + rng() * 40) + 's';
      im.style.animationDirection = rng() < 0.5 ? 'alternate' : 'alternate-reverse';
      host.appendChild(im);
      if (s.captions && item.caption) {
        const c = document.createElement('div'); c.className = polaroid ? 'pcap' : 'cap'; c.textContent = item.caption; el.appendChild(c);
      }
    } else if (item.kind === 'quote' || item.kind === 'poem') {
      let bg, fg;
      if (card) [bg, fg] = card; else { const l = rng() < 0.5 ? 92 : 12; bg = `hsl(${Math.floor(rng() * 360)} ${10 + rng() * 25}% ${l}%)`; fg = l > 50 ? '#151515' : '#f2efe8'; }
      el.style.background = bg; el.style.color = fg;
      const t = document.createElement('div');
      t.className = item.kind === 'poem' ? 'txt poem' : 'txt quote';
      t.textContent = item.text;
      fitText(t, item.text, w, h, item.kind === 'poem' ? 3.4 : 2.3);
      el.appendChild(t);
      const by = [item.author, item.title].filter(Boolean).join(' — ');
      if (by) { const c = document.createElement('div'); c.className = 'by'; c.textContent = by; el.appendChild(c); }
    } else {
      let bg, fg = '#fff';
      if (card) [bg, fg] = card; else bg = `hsl(${item.hue ?? Math.floor(rng() * 360)} 55% ${rng() < 0.5 ? 28 : 72}%)`;
      el.style.background = bg; el.style.color = fg;
      const t = document.createElement('div');
      t.className = 'txt word';
      t.textContent = item.text;
      fitText(t, item.text, w, h, 1.3);
      el.appendChild(t);
    }
    return el;
  }

  // ---------- layouts ----------
  // Cada layout devuelve [{item,x,y,w,h,rot,style}] sobre un rectángulo W×H
  function layoutCollage(items, W, H, s, rng) {
    return slice({ x: 0, y: 0, w: W, h: H }, shuffle(items, rng), rng).map(({ rect, item }) => {
      const g = s.gap / 2, ov = (s.overlap / 100) * Math.min(rect.w, rect.h) * rng();
      return { item, x: rect.x + g - ov / 2, y: rect.y + g - ov / 2, w: rect.w - s.gap + ov, h: rect.h - s.gap + ov, rot: (rng() - 0.5) * 2 * s.rotation, z: Math.floor(rng() * 20) };
    });
  }
  function layoutGrid(items, W, H, s, rng) {
    const arr = shuffle(items, rng), N = arr.length;
    const rows = Math.max(1, Math.min(N, Math.round(Math.sqrt(N * H / W))));
    const per = []; for (let r = 0; r < rows; r++) per.push(Math.floor(N / rows) + (r < N % rows ? 1 : 0));
    const out = []; let k = 0;
    per.forEach((cnt, r) => {
      for (let c = 0; c < cnt; c++) {
        const cw = W / cnt, ch = H / rows, g = s.gap / 2;
        out.push({ item: arr[k++], x: c * cw + g, y: r * ch + g, w: cw - s.gap, h: ch - s.gap, rot: (rng() - 0.5) * 2 * Math.min(s.rotation, 3), z: 1 });
      }
    });
    return out;
  }
  function layoutPolaroid(items, W, H, s, rng) {
    const arr = shuffle(items, rng), N = arr.length;
    const cols = Math.max(1, Math.ceil(Math.sqrt(N * W / H))), rows = Math.ceil(N / cols);
    const cw = W / cols, ch = H / rows, size = Math.min(cw / 0.84, ch) * (1.05 + s.overlap / 60);
    return arr.map((item, i) => {
      const c = i % cols, r = Math.floor(i / cols);
      const w = size * 0.84 * (item.kind === 'image' ? 1 : 0.92), h = size * (item.kind === 'image' ? 1 : 0.92);
      const cx = (c + 0.5) * cw + (rng() - 0.5) * cw * 0.35, cy = (r + 0.5) * ch + (rng() - 0.5) * ch * 0.35;
      return { item, x: cx - w / 2, y: cy - h / 2, w, h, rot: (rng() - 0.5) * 2 * (s.rotation + 4), z: Math.floor(rng() * 20), shadow: true };
    });
  }
  function layoutVortex(items, W, H, s, rng) {
    const arr = shuffle(items, rng), N = arr.length;
    const R = Math.hypot(W, H) / 2 * 0.78, base = Math.min(W, H) * 0.46, golden = 2.399963;
    const a0 = rng() * 6.28;
    return arr.map((item, i) => {
      const rad = R * Math.sqrt((i + 0.4) / N), ang = a0 + i * golden;
      const size = base * (0.32 + 0.68 * (rad / R)) * (item.kind === 'image' ? 1 : 0.9);
      const cx = W / 2 + Math.cos(ang) * rad, cy = H / 2 + Math.sin(ang) * rad;
      return { item, x: cx - size * 0.55, y: cy - size * 0.45, w: size * 1.1, h: size * 0.9, rot: 0, z: Math.round(rad), upright: true };
    });
  }
  function layoutTunnel(items, W, H, s, rng) {
    const arr = shuffle(items, rng), N = arr.length, D = 22;
    return arr.map((item, i) => {
      const w = W * 0.5, h = H * 0.5;
      const ox = (rng() - 0.5) * W * 0.18, oy = (rng() - 0.5) * H * 0.18;
      return { item, x: (W - w) / 2 + ox, y: (H - h) / 2 + oy, w, h, rot: 0, z: 1, tunnel: { D, delay: -(i * D / N), spin: (rng() - 0.5) * 2 * (s.rotation * 4 + 6) } };
    });
  }

  function placeCells(parent, list, s, rng, animate, polaroid) {
    list.forEach((c, i) => {
      const el = makeCell(c.item, rng, c.w, c.h, s, polaroid && c.item.kind === 'image');
      let st = `left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px;z-index:${c.z};`;
      if (c.rot && !c.tunnel) st += `transform:rotate(${c.rot.toFixed(2)}deg);`;
      if (c.tunnel) st += `--D:${c.tunnel.D}s;--spin:${c.tunnel.spin.toFixed(1)}deg;animation-delay:${c.tunnel.delay.toFixed(2)}s;`;
      else if (c.upright) st += `animation-delay:${(i * 0.12).toFixed(2)}s,0s;`;
      else st += `animation-delay:${(i * 0.12).toFixed(2)}s;`;
      if (c.shadow) el.classList.add('lifted');
      el.style.cssText += st;
      parent.appendChild(el);
    });
  }

  function renderCollage(items, s, key, animate) {
    const rng = mulberry32(hash(key + ':layout'));
    const W = stage.clientWidth, H = stage.clientHeight;
    const layer = document.createElement('div');
    layer.className = `layer ${animate ? 'enter' : ''} f-${s.filter} fx-${s.effect}`;
    const wrap = document.createElement('div'); wrap.className = 'fxwrap'; layer.appendChild(wrap);
    const eff = s.effect;
    if (eff === 'kaleidoscope') {
      const D = Math.hypot(W, H), k = Math.max(2, Math.round(s.segments / 2) * 2), a = 360 / k;
      const src = document.createElement('div'); src.className = 'ksrc';
      src.style.cssText = `left:${(W - D) / 2}px;top:${(H - D) / 2}px;width:${D}px;height:${D}px`;
      placeCells(src, layoutCollage(items, D, D, s, rng), s, rng, animate, false);
      const hr = (a * 1.03 / 2) * Math.PI / 180, R = D * 1.1;
      const poly = `polygon(${W / 2}px ${H / 2}px, ${W / 2 - R * Math.sin(hr)}px ${H / 2 - R * Math.cos(hr)}px, ${W / 2 + R * Math.sin(hr)}px ${H / 2 - R * Math.cos(hr)}px)`;
      wrap.classList.add('spin');
      for (let i = 0; i < k; i++) {
        const wd = document.createElement('div'); wd.className = 'wedge';
        wd.style.cssText = `transform:rotate(${i * a}deg);clip-path:${poly}`;
        const wc = document.createElement('div'); wc.className = 'wc'; wc.style.transform = i % 2 ? 'scaleX(-1)' : 'none';
        wc.appendChild(i === 0 ? src : src.cloneNode(true));
        wd.appendChild(wc); wrap.appendChild(wd);
      }
      return layer;
    }
    let list, pol = false;
    if (eff === 'grid') list = layoutGrid(items, W, H, s, rng);
    else if (eff === 'polaroid') { list = layoutPolaroid(items, W, H, s, rng); pol = true; }
    else if (eff === 'vortex') { list = layoutVortex(items, W, H, s, rng); wrap.classList.add('spin'); }
    else if (eff === 'tunnel') list = layoutTunnel(items, W, H, s, rng);
    else list = layoutCollage(items, W, H, s, rng);
    placeCells(wrap, list, s, rng, animate, pol);
    return layer;
  }

  // ---------- tema (mood), overlays y movimiento ----------
  let themeSig = '';
  function applyTheme(s) {
    const sig = s.mood + '|' + s.motion;
    if (sig === themeSig) return;
    themeSig = sig;
    document.body.className = `mood-${s.mood} m-${s.motion}`;
    const ov = $('overlay');
    ov.innerHTML = '';
    if ((window.MOODS[s.mood] || {}).sparkles) {
      for (let i = 0; i < 26; i++) {
        const sp = document.createElement('span'); sp.className = 'spark'; sp.textContent = i % 3 ? '✦' : '✧';
        sp.style.cssText = `left:${Math.random() * 100}%;top:${Math.random() * 100}%;font-size:${10 + Math.random() * 26}px;animation-delay:${(Math.random() * 4).toFixed(2)}s;animation-duration:${(2 + Math.random() * 3).toFixed(2)}s`;
        ov.appendChild(sp);
      }
    }
  }
  setInterval(() => {
    if (!document.body.classList.contains('m-glitch')) return;
    const cells = stage.querySelectorAll('.layer.in:not(.out) .cell');
    if (!cells.length) return;
    for (let n = 0; n < 2; n++) {
      const c = cells[Math.floor(Math.random() * cells.length)];
      c.style.setProperty('--gx', ((Math.random() - 0.5) * 40).toFixed(0) + 'px');
      c.style.setProperty('--gy', ((Math.random() - 0.5) * 12).toFixed(0) + 'px');
      c.style.setProperty('--gt', (Math.random() * 40).toFixed(0) + '%');
      c.classList.add('glitch'); setTimeout(() => c.classList.remove('glitch'), 160 + Math.random() * 140);
    }
  }, 380);

  // ---------- splash "Manifestando…" ----------
  const splash = $('splash'), splashStart = performance.now();
  let splashDone = false;
  function hideSplash() {
    if (splashDone) return; splashDone = true;
    const wait = Math.max(0, 2600 - (performance.now() - splashStart));   // mínimo visible
    setTimeout(() => { splash.classList.add('gone'); setTimeout(() => splash.remove(), 1600); }, wait);
  }
  setTimeout(() => { if (!splashDone && state && !state.now?.id) hideSplash(); }, 3200);  // sin música: muestra el mensaje
  setTimeout(hideSplash, 25000);                                                          // tope de seguridad

  function showLayer(layer) {
    hideSplash();
    const old = [...stage.querySelectorAll('.layer')];
    const peek = mosaicOn ? (state.settings.mosaicPeek || 0) : -1;
    if (peek === 0) { old.forEach(o => { o.classList.add('out'); setTimeout(() => o.remove(), 2200); }); return; }
    stage.appendChild(layer);
    requestAnimationFrame(() => { layer.classList.add('in'); old.forEach(o => { o.classList.add('out'); setTimeout(() => o.remove(), 2200); }); });
    if (peek > 0) setTimeout(() => { layer.classList.add('out'); setTimeout(() => layer.remove(), 2400); }, peek * 1000);
  }

  // ---------- ciclo principal ----------
  async function generate(reason) {
    const s = state.settings, now = state.now;
    if (!now.id || !trackCtx) return;
    const pos = positionMs();
    const { seg, lineIdx } = segmentInfo(s, pos);
    const seedBase = s.seedLock ? 'S' + s.seed : 'T' + now.id;
    const key = `${seedBase}:${seg}:${s.reroll}`;
    lastGenSig = genSig(s);
    if (cur) cur.key = key;
    const token = ++building;
    const items = await buildItems(s, trackCtx, seg, lineIdx, key);
    if (token !== building) return;             // llegó una solicitud más nueva
    cur = { key, items, trackId: now.id };
    lastLayoutSig = layoutSig(s);
    showLayer(renderCollage(items, s, key, true));
  }
  const genSig = s => JSON.stringify([s.relevance, s.density, s.mix, s.seedLock, s.seed, s.reroll]);
  const layoutSig = s => JSON.stringify([s.overlap, s.rotation, s.gap, s.filter, s.captions, s.effect, s.segments, s.mood]);

  function tick() {
    if (!state) return;
    const s = state.settings, now = state.now;
    applyTheme(s);
    mosaicOn = s.effect === 'photomosaic' && !!state.hasTarget;
    window.Mosaic.setActive(mosaicOn);
    if (s.effect === 'photomosaic') window.Mosaic.configure(s, state.hasTarget, state.targetVersion);
    hud.classList.toggle('hidden', !s.showTitle || !now.id);
    if (now.id) {
      let extra = '';
      if (mosaicOn) { const m = window.Mosaic.stats(); if (m.total) extra = ` · mosaico ${Math.round(100 * m.filled / m.total)}% · ${m.images} imágenes`; }
      hud.textContent = `${now.title} — ${now.artist}${extra}`;
    }
    if (!now.id) {
      msg.style.display = 'flex';
      msg.textContent = now.status === 'login' ? (state.needsClientId ? 'Falta configurar Spotify (README) · abre /control.html' : 'Conecta Spotify en /control.html') : now.status === 'error' ? 'Error de Spotify. Reintentando…' : 'Reproduce algo en Spotify';
      return;
    }
    msg.style.display = 'none';
    if (!trackCtx || trackCtx.id !== now.id || (state.lyrics && trackCtx.hasLyrics !== (state.lyrics.lines.length > 0))) {
      trackCtx = buildTrackCtx(now, state.lyrics);
      if (state.lyrics?.loading) { trackCtx.pendingLyrics = true; }
      cur = null;
    }
    if (state.lyrics?.loading) return;           // espera a que lleguen las letras para sembrar bien
    if (now.status === 'paused') return;         // en pausa el collage se queda quieto
    const pos = positionMs();
    const { seg } = segmentInfo(s, pos);
    const seedBase = s.seedLock ? 'S' + s.seed : 'T' + now.id;
    const key = `${seedBase}:${seg}:${s.reroll}`;
    if (!cur || cur.trackId !== now.id) { cur = { key, items: [], trackId: now.id }; generate('track'); return; }
    // cambio de segmento, reroll o ajuste de semilla
    const gs = genSig(s);
    if (gs !== lastGenSig) {
      const onlyReroll = JSON.stringify(JSON.parse(gs).slice(0, 5)) === JSON.stringify(JSON.parse(lastGenSig || '[]').slice(0, 5));
      lastGenSig = gs;
      clearTimeout(genTimer);
      genTimer = setTimeout(() => generate('settings'), onlyReroll ? 0 : 1200);
      return;
    }
    if (key !== cur.key && key.split(':').slice(0, 2).join(':') !== cur.key.split(':').slice(0, 2).join(':')) { generate('segment'); return; }
    if (layoutSig(s) !== lastLayoutSig && cur.items.length) {
      lastLayoutSig = layoutSig(s);
      showLayer(renderCollage(cur.items, s, cur.key, false));
    }
  }

  async function poll() {
    try {
      const r = await fetch('/api/state', { cache: 'no-store' });
      state = await r.json();
      fetchedLocal = performance.now();
    } catch { /* servidor no disponible: reintenta */ }
  }
  setInterval(poll, 2000);
  setInterval(tick, 500);
  poll().then(tick);

  // ---------- controles del proyector ----------
  const toggleFS = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  addEventListener('keydown', e => {
    if (e.key === 'f' || e.key === 'F') toggleFS();
    if ((e.key === 'r' || e.key === 'R') && state) fetch('/api/settings', { method: 'POST', body: JSON.stringify({ reroll: (state.settings.reroll || 0) + 1 }) });
  });
  stage.addEventListener('dblclick', toggleFS);
  let mouseT; addEventListener('mousemove', () => { document.body.style.cursor = 'default'; clearTimeout(mouseT); mouseT = setTimeout(() => (document.body.style.cursor = 'none'), 2500); });
  addEventListener('resize', () => { if (cur?.items.length && state) showLayer(renderCollage(cur.items, state.settings, cur.key, false)); });
})();
// mostrar el engranaje de ajustes al tocar o mover el cursor
(() => { let t; const show = () => { document.body.classList.add('touched'); clearTimeout(t); t = setTimeout(() => document.body.classList.remove('touched'), 3500); }; addEventListener('pointermove', show); addEventListener('pointerdown', show); })();
