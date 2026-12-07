// Fotomosaico progresivo: una foto semilla se va armando con recortes de todas las imágenes recolectadas en la sesión
(() => {
  'use strict';
  const ghostC = document.getElementById('mosaicghost'), baseC = document.getElementById('mosaic'), fxC = document.getElementById('mosaicfx');
  const gctx = ghostC.getContext('2d'), ctx = baseC.getContext('2d'), fx = fxC.getContext('2d');

  let cfg = { mosaicCols: 60, mosaicTint: 28, mosaicGhost: 10, mosaicRate: 40, mosaicTol: 70, mosaicFit: 'contain' };
  let targetImg = null, targetVer = 0, resetTok = 0;
  let cells = [], empty = [], cs = 10, W = 0, H = 0, filled = 0, total = 0;
  const pool = [];                 // candidatos: recortes de imágenes con su color medio
  const images = new Map();        // id -> { cvs }
  const order = [];                // LRU de imágenes
  const seen = new Set();
  const queue = [];                // colocaciones pendientes
  let startedAt = performance.now();
  let rebuildTimer = null, active = false;

  const MAX_IMAGES = 220, SMALL = 176;

  // ---------- geometría y color objetivo ----------
  function rebuild() {
    clearTimeout(rebuildTimer);
    W = baseC.width = ghostC.width = fxC.width = innerWidth;
    H = baseC.height = ghostC.height = fxC.height = innerHeight;
    ctx.clearRect(0, 0, W, H); gctx.clearRect(0, 0, W, H); fx.clearRect(0, 0, W, H);
    cells = []; empty = []; queue.length = 0; filled = 0; total = 0; startedAt = performance.now();
    for (const c of pool) c.used = 0;
    if (!targetImg) return;
    const iw = targetImg.naturalWidth, ih = targetImg.naturalHeight;
    const k = cfg.mosaicFit === 'cover' ? Math.max(W / iw, H / ih) : Math.min(W / iw, H / ih);
    const rw = iw * k, rh = ih * k, rx = (W - rw) / 2, ry = (H - rh) / 2;
    gctx.drawImage(targetImg, rx, ry, rw, rh);
    cs = rw / cfg.mosaicCols;
    const cols = cfg.mosaicCols, rows = Math.max(1, Math.round(rh / cs));
    const ch = rh / rows;
    const tiny = document.createElement('canvas'); tiny.width = cols; tiny.height = rows;
    const tc = tiny.getContext('2d', { willReadFrequently: true });
    tc.imageSmoothingQuality = 'high'; tc.drawImage(targetImg, 0, 0, cols, rows);
    const px = tc.getImageData(0, 0, cols, rows).data;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = rx + c * cs, y = ry + r * ch;
      if (x + cs < 0 || y + ch < 0 || x > W || y > H) continue;     // fuera de pantalla (modo cover)
      const i = (r * cols + c) * 4;
      cells.push({ x, y, w: cs, h: ch, r: px[i], g: px[i + 1], b: px[i + 2], d: Infinity, tile: null, state: 0 });
    }
    total = cells.length;
    cells.forEach((_, i) => empty.push(i));
    // reinicia la colocación con lo ya recolectado
    matchBatch(shuffleArr(pool.slice()).slice(0, 600));
  }
  const shuffleArr = a => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const dist = (a, c, used) => { const dr = a.r - c.r, dg = a.g - c.g, db = a.b - c.b; return Math.sqrt(dr * dr + dg * dg + db * db * 0.8) + used * 7; };
  const tolNow = () => cfg.mosaicTol + Math.min(70, ((performance.now() - startedAt) / 60000) * 6);   // se relaja con los minutos

  // ---------- candidatos: recortes de una imagen ----------
  function addCandidates(id, cvs) {
    const iw = cvs.width, ih = cvs.height, m = Math.min(iw, ih);
    const t = document.createElement('canvas'); t.width = t.height = 4;
    const tcx = t.getContext('2d', { willReadFrequently: true });
    const out = [];
    const crops = [];
    crops.push([(iw - m) / 2, (ih - m) / 2, m]);                          // imagen completa (recorte central)
    const side = m / 3.2, step = side * 0.62;
    for (let y = 0; y + side <= ih + 1; y += step) for (let x = 0; x + side <= iw + 1; x += step) crops.push([x, y, side]);
    for (const [sx, sy, s] of crops) {
      tcx.clearRect(0, 0, 4, 4); tcx.drawImage(cvs, sx, sy, s, s, 0, 0, 4, 4);
      const d = tcx.getImageData(0, 0, 4, 4).data; let r = 0, g = 0, b = 0;
      for (let i = 0; i < 64; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      out.push({ id, cvs, sx, sy, s, r: r / 16, g: g / 16, b: b / 16, used: 0 });
    }
    return out;
  }

  // ---------- emparejamiento ----------
  function bestEmpty(c, tol) {
    let best = -1, bd = tol, bi = -1;
    for (let k = 0; k < empty.length; k++) {
      const cell = cells[empty[k]];
      const d = dist(cell, c, c.used);
      if (d < bd) { bd = d; best = empty[k]; bi = k; }
    }
    return best < 0 ? null : { idx: best, k: bi, d: bd };
  }
  function enqueue(cellIdx, c, d) { const cell = cells[cellIdx]; cell.state = 1; queue.push({ cell, c, d }); c.used++; }
  function matchBatch(cands) {
    const tol = tolNow();
    for (const c of cands) {
      if (queue.length > Math.max(60, cfg.mosaicRate * 6)) return;
      if (empty.length) {
        const b = bestEmpty(c, tol);
        if (b) { empty[b.k] = empty[empty.length - 1]; empty.pop(); enqueue(b.idx, c, b.d); continue; }
      }
      // refinamiento: reemplaza una pieza ya puesta si ésta encaja claramente mejor
      for (let n = 0; n < 60; n++) {
        const cell = cells[(Math.random() * cells.length) | 0];
        if (cell.state !== 2) continue;
        const d = dist(cell, c, c.used);
        if (d < cell.d * 0.65 && cell.d > 28) { cell.state = 1; queue.push({ cell, c, d }); c.used++; break; }
      }
    }
  }

  // ---------- dibujo ----------
  function place({ cell, c, d }) {
    ctx.drawImage(c.cvs, c.sx, c.sy, c.s, c.s, cell.x, cell.y, cell.w + 0.6, cell.h + 0.6);
    const a = cfg.mosaicTint / 100;
    if (a > 0) { ctx.globalAlpha = a; ctx.fillStyle = `rgb(${cell.r | 0},${cell.g | 0},${cell.b | 0})`; ctx.fillRect(cell.x, cell.y, cell.w + 0.6, cell.h + 0.6); ctx.globalAlpha = 1; }
    if (cell.state === 1 && cell.d === Infinity) filled++;
    cell.state = 2; cell.d = d; cell.tile = c;
    fx.strokeStyle = 'rgba(255,255,255,.9)'; fx.lineWidth = 1.5; fx.strokeRect(cell.x + 0.5, cell.y + 0.5, cell.w - 1, cell.h - 1);
  }
  function frame() {
    if (active) {
      fx.globalCompositeOperation = 'destination-out'; fx.fillStyle = 'rgba(0,0,0,.14)'; fx.fillRect(0, 0, W, H); fx.globalCompositeOperation = 'source-over';
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  let carry = 0;
  setInterval(() => {                                                // colocación al ritmo elegido
    if (!active || !cells.length) return;
    carry += cfg.mosaicRate * 0.06;
    while (carry >= 1 && queue.length) { place(queue.shift()); carry--; }
    if (!queue.length) carry = 0;
  }, 60);
  setInterval(() => {                                                // relleno continuo con lo que ya hay en la reserva
    if (!active || !cells.length || !pool.length || queue.length > cfg.mosaicRate * 2) return;
    const sample = []; for (let i = 0; i < 70; i++) sample.push(pool[(Math.random() * pool.length) | 0]);
    matchBatch(sample);
  }, 500);

  // ---------- API pública ----------
  async function addImage(item) {
    const key = item.thumb || item.src;
    if (!key || seen.has(key)) return;
    seen.add(key);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.crossOrigin = 'anonymous'; i.src = /^(\/|blob:)/.test(key) ? key : (window.STANDALONE ? key : '/api/img?u=' + encodeURIComponent(key)); });
      const k = Math.min(1, SMALL / Math.max(img.naturalWidth, img.naturalHeight));
      const cvs = document.createElement('canvas'); cvs.width = Math.max(8, Math.round(img.naturalWidth * k)); cvs.height = Math.max(8, Math.round(img.naturalHeight * k));
      cvs.getContext('2d').drawImage(img, 0, 0, cvs.width, cvs.height);
      const cands = addCandidates(key, cvs);
      pool.push(...cands); order.push(key); images.set(key, cvs);
      while (order.length > MAX_IMAGES) {                            // descarta lo más antiguo
        const old = order.shift(); images.delete(old);
        for (let i = pool.length - 1; i >= 0; i--) if (pool[i].id === old) pool.splice(i, 1);
      }
      if (active && cells.length) matchBatch(cands);
    } catch { /* imagen no disponible: se ignora */ }
  }
  function loadTarget(url) {
    return new Promise(res => { const i = new Image(); i.onload = () => { targetImg = i; res(true); }; i.onerror = () => { targetImg = null; res(false); }; i.src = url; });
  }
  async function configure(s, hasTarget, version) {
    const prev = cfg;
    cfg = { mosaicCols: s.mosaicCols, mosaicTint: s.mosaicTint, mosaicGhost: s.mosaicGhost, mosaicRate: s.mosaicRate, mosaicTol: s.mosaicTol, mosaicFit: s.mosaicFit };
    ghostC.style.opacity = s.mosaicGhost / 100;
    let need = false;
    if (hasTarget && version !== targetVer) { targetVer = version; await loadTarget(window.resolveUrl ? await window.resolveUrl('/api/target?v=' + version) : '/api/target?v=' + version); need = true; }
    if (!hasTarget && targetImg) { targetImg = null; targetVer = 0; need = true; }
    if (s.mosaicReset !== resetTok) { resetTok = s.mosaicReset; need = true; }
    if (prev.mosaicCols !== cfg.mosaicCols || prev.mosaicFit !== cfg.mosaicFit) need = true;
    if (need) { clearTimeout(rebuildTimer); rebuildTimer = setTimeout(rebuild, 400); }
  }
  function setActive(on) {
    active = on;
    for (const c of [ghostC, baseC, fxC]) c.style.display = on ? 'block' : 'none';
    if (on && !cells.length && targetImg) rebuild();
  }
  addEventListener('resize', () => { if (active) { clearTimeout(rebuildTimer); rebuildTimer = setTimeout(rebuild, 600); } });
  window.Mosaic = { addImage, configure, setActive, stats: () => ({ filled, total, queued: queue.length, images: order.length, pieces: pool.length }) };
})();
