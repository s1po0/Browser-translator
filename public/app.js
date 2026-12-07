/* ============================================================
   AI UltraCam — main app
   Camera (getUserMedia) + modes (photo / portrait / night / HDR / pro)
   + AI enhancement worker + gallery (IndexedDB) + wireless share (QR)
   ============================================================ */
'use strict';

/* ---------- tiny helpers ---------- */
const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = {
  get(k, d) { try { const v = localStorage.getItem('xucam.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('xucam.' + k, JSON.stringify(v)); } catch (e) {} },
};

const els = {
  splash: $('#splash'), camError: $('#cam-error'),
  btnStart: $('#btn-start'), btnPick: $('#btn-pick'), fileInput: $('#file-input'),
  camera: $('#camera'), video: $('#video'), viewfinder: $('#viewfinder'),
  gridOverlay: $('#grid-overlay'), focusRing: $('#focus-ring'), countdown: $('#countdown'),
  zoomChip: $('#zoom-chip'), resChip: $('#res-chip'), modeBadge: $('#mode-badge'),
  btnFlash: $('#btn-flash'), btnGrid: $('#btn-grid'), btnTimer: $('#btn-timer'), timerLabel: $('#timer-label'),
  btnSettingsTop: $('#btn-settings'),
  zoomRow: $('#zoom-row'), proPanel: $('#pro-panel'), proNote: $('#pro-note'),
  modes: $('#modes'), shutterRow: $('#shutter-row'),
  btnThumb: $('#btn-thumb'), thumbImg: $('#thumb-img'), thumbPh: $('#thumb-ph'), galleryCount: $('#gallery-count'),
  btnShutter: $('#btn-shutter'), btnSwitch: $('#btn-switch'),
  processing: $('#processing'), procText: $('#proc-text'), procFill: $('#proc-fill'),
  peaking: $('#peaking'), histo: $('#histo'), flashOverlay: $('#flash-overlay'), filtersRow: $('#filters'),
  setPeakingBox: $('#set-peaking'),
  review: $('#review'), reviewImg: $('#review-img'),
  btnRetake: $('#btn-retake'), btnSave: $('#btn-save'), btnDlNow: $('#btn-dl-now'),
  gallery: $('#gallery'), galleryGrid: $('#gallery-grid'), galleryEmpty: $('#gallery-empty'),
  btnGalleryClose: $('#btn-gallery-close'),
  viewer: $('#viewer'), viewerImg: $('#viewer-img'), btnViewerClose: $('#btn-viewer-close'),
  btnShare: $('#btn-share'), btnDownload: $('#btn-download'), btnDelete: $('#btn-delete'),
  share: $('#share'), shareQr: $('#share-qr'), shareUrl: $('#share-url'), btnCopy: $('#btn-copy'), btnShareClose: $('#btn-share-close'),
  settings: $('#settings'), btnSettingsClose: $('#btn-settings-close'),
  setStrength: $('#set-strength'), strengthVal: $('#strength-val'),
  setAspect: $('#set-aspect'), setTimer: $('#set-timer'), setGrid: $('#set-grid'), setMirror: $('#set-mirror'),
  toast: $('#toast'),
};

const S = {
  stream: null, track: null, caps: {},
  facing: store.get('facing', 'environment'),
  mode: 'photo',
  zoomM: 1,
  timer: store.get('timer', 0),
  grid: store.get('grid', false),
  aspect: store.get('aspect', 'full'),
  mirrorFront: store.get('mirrorFront', true),
  strength: store.get('strength', 1),
  filter: store.get('filter', 'none'),
  peaking: store.get('peaking', true),
  torch: false,
  capturing: false,
};

/* AI presets v2 (scaled by strength) */
const PRESETS = {
  photo:    { denoise: .35, wb: .8,  tone: .5,  vibrance: .5,  detail: .6,  bloom: 0,   grain: 0,   skin: 0   },
  portrait: { denoise: .4,  wb: .8,  tone: .45, vibrance: .45, detail: .45, bloom: 0,   grain: 0,   skin: .65 },
  night:    { denoise: .75, wb: .85, tone: .85, vibrance: .5,  detail: .5,  bloom: .45, grain: .15, skin: 0   },
  hdr:      { denoise: .35, wb: .8,  tone: .6,  vibrance: .5,  detail: .55, bloom: 0,   grain: 0,   skin: 0   },
  pick:     { denoise: .4,  wb: .85, tone: .55, vibrance: .5,  detail: .6,  bloom: 0,   grain: 0,   skin: 0   },
};

/* ZEISS/film-style color filters */
const FILTERS = [
  { id: 'none',   name: 'ئۆریجینال', css: '' },
  { id: 'vivid',  name: 'ڤیڤید',     css: 'saturate(1.3) contrast(1.06)' },
  { id: 'zeiss',  name: 'زایس',      css: 'saturate(1.15) hue-rotate(-6deg)' },
  { id: 'warm',   name: 'گەرم',      css: 'saturate(1.12) sepia(.14)' },
  { id: 'film',   name: 'فیلمی',     css: 'contrast(.95) sepia(.2) brightness(1.05)' },
  { id: 'bw',     name: 'ڕەش‌وسپی',   css: 'grayscale(1) contrast(1.15)' },
  { id: 'cine',   name: 'سینەمایی',  css: 'saturate(.95) contrast(1.1) hue-rotate(-8deg)' },
];

/* ZEISS portrait lens styles (vivo-style) */
const PORTRAIT_STYLES = [
  { id: 'sonnar',   name: 'سۆنار',    css: '' },
  { id: 'biotar',   name: 'بایۆتار',  css: 'saturate(1.06) contrast(1.03)' },
  { id: 'distagon', name: 'دیستاگۆن', css: 'saturate(.94)' },
  { id: 'cine',     name: 'سینە فلەیر', css: 'contrast(1.06) saturate(1.02)' },
  { id: 'film',     name: 'فیلم',     css: 'sepia(.12)' },
];

let toastTimer = 0;
function toast(msg, ms) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, ms || 2200);
}

function showProc(text) { els.procText.textContent = text || 'پرۆسێسی AI…'; els.procFill.style.width = '0%'; els.processing.hidden = false; }
function setProcText(t) { els.procText.textContent = t; }
function procProg(p) { els.procFill.style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + '%'; }
function hideProc() { els.processing.hidden = true; }

/* ---------- AI worker pool ---------- */
const WorkerProc = (() => {
  let worker = null, tried = false, seq = 0;
  const pending = new Map();
  function ensure() {
    if (tried) return worker;
    tried = true;
    try {
      worker = new Worker('worker.js');
      worker.onmessage = (e) => {
        const d = e.data || {};
        const p = pending.get(d.id);
        if (!p) return;
        pending.delete(d.id);
        if (d.error) p.reject(new Error(d.error));
        else p.resolve(new ImageData(new Uint8ClampedArray(d.buf), d.w, d.h));
      };
      worker.onerror = () => {
        pending.forEach((p) => p.reject(new Error('worker_failed')));
        pending.clear();
      };
    } catch (e) {
      worker = null; // file:// / APK WebView: workers unavailable → main-thread fallback
    }
    return worker;
  }
  function enhance(imageData, opts) {
    const w = ensure();
    if (!w) return enhanceInline(imageData, opts);
    const id = ++seq;
    const buf = imageData.data.buffer.slice(0);
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.postMessage({ cmd: 'enhance', id, buf, w: imageData.width, h: imageData.height, opts }, [buf]);
    });
  }
  return { enhance };
})();

/* Main-thread fallback — used when Web Workers are unavailable (Android WebView file://) */
function enhanceInline(imageData, opts) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        const fn = typeof enhance === 'function' ? enhance : null; /* worker.js loaded as classic script */
        if (!fn) throw new Error('engine_missing');
        const out = fn(imageData.data, imageData.width, imageData.height, opts);
        resolve(new ImageData(out, imageData.width, imageData.height));
      } catch (e) { reject(e); }
    }, 60);
  });
}

function runEnhance(imageData, preset) {
  return WorkerProc.enhance(imageData, Object.assign({}, preset, { strength: S.strength, filter: S.filter }));
}

/* ---------- camera control ---------- */
function stopCamera() {
  if (S.stream) { S.stream.getTracks().forEach((t) => t.stop()); S.stream = null; }
  S.track = null; S.caps = {}; S.torch = false;
  els.video.srcObject = null;
}

function showCamError(err) {
  const name = err && err.name || '';
  let msg;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    msg = 'مۆڵەتی کامێرا ڕەتکرایەوە. تکایە لە ڕێکخستنی وێبگەڕەکەت مۆڵەتی کامێرا بدە بەم ماڵپەڕە، یان لە تابەکی نوێ بیکەرەوە.';
  } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    msg = 'هیچ کامێرایەک نەدۆزرایەوە لەسەر ئەم ئامێرە.';
  } else if (name === 'NotReadableError') {
    msg = 'کامێرا لەلایەن بەرنامەیەکی ترەوە بەکارهاتووە.';
  } else {
    msg = 'کامێرا نەکرایەوە: ' + (err && err.message ? err.message : name || 'هەڵەیەکی نەزانراو');
  }
  els.camError.innerHTML = '';
  const p = document.createElement('div'); p.textContent = msg; els.camError.appendChild(p);
  const b = document.createElement('button');
  b.textContent = 'کردنەوە لە تابەکی نوێ';
  b.onclick = () => window.open(location.href, '_blank');
  els.camError.appendChild(b);
  els.camError.hidden = false;
}

async function startCamera() {
  stopCamera();
  els.camError.hidden = true;
  const constraints = {
    audio: false,
    video: {
      facingMode: S.facing,
      width: { ideal: 3840 },
      height: { ideal: 2160 },
      frameRate: { ideal: 30 },
    },
  };
  let stream = null, err = null;
  try { stream = await navigator.mediaDevices.getUserMedia(constraints); }
  catch (e1) {
    err = e1;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true }); }
    catch (e2) { err = e2; stream = null; }
  }
  if (!stream) { showCamError(err); return false; }

  S.stream = stream;
  els.video.srcObject = stream;
  try { await els.video.play(); } catch (e) {}
  S.track = stream.getVideoTracks()[0];
  try { S.caps = (S.track && S.track.getCapabilities && S.track.getCapabilities()) || {}; }
  catch (e) { S.caps = {}; }

  els.splash.hidden = true;
  els.camera.hidden = false;
  els.btnFlash.hidden = !(S.caps && S.caps.torch);
  S.zoomM = 1;
  applyZoom();
  setupProPanel();
  applyLiveFilter();
  setPeaking(S.mode === 'pro' && S.peaking);
  els.video.onloadedmetadata = () => {
    els.resChip.textContent = els.video.videoWidth + '×' + els.video.videoHeight;
  };
  return true;
}

async function switchCamera() {
  S.facing = S.facing === 'environment' ? 'user' : 'environment';
  store.set('facing', S.facing);
  toast(S.facing === 'user' ? 'کامێرای پێشەوە' : 'کامێرای پاشەوە');
  const ok = await startCamera();
  if (!ok) { S.facing = S.facing === 'user' ? 'environment' : 'user'; store.set('facing', S.facing); }
}

/* ---------- zoom ---------- */
function hwZoomValue(m) {
  const zc = S.caps && S.caps.zoom;
  if (!zc) return null;
  const min = zc.min != null ? zc.min : 1;
  const max = zc.max != null ? zc.max : min;
  const t = Math.min(1, Math.max(0, (m - 1) / 3));
  return Math.min(max, min + (max - min) * t);
}
function applyZoom() {
  const hw = hwZoomValue(S.zoomM);
  const dz = hw != null ? 1 : S.zoomM;
  const mir = (S.facing === 'user' && S.mirrorFront) ? -1 : 1;
  els.video.style.transform = 'scaleX(' + (dz * mir).toFixed(3) + ') scaleY(' + dz.toFixed(3) + ')';
  document.querySelectorAll('.zpill').forEach((p) => {
    const z = Number(p.dataset.z);
    p.classList.toggle('active', Math.abs(z - S.zoomM) < 0.3);
  });
}
async function applyHWZoom() {
  const hw = hwZoomValue(S.zoomM);
  if (hw != null && S.track) {
    try { await S.track.applyConstraints({ advanced: [{ zoom: hw }] }); } catch (e) {}
  }
}

/* pinch-to-zoom on viewfinder */
let pinch = null, pinchRAF = 0;
function touchDist(e) {
  const a = e.touches[0], b = e.touches[1];
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}
els.viewfinder.addEventListener('touchstart', (e) => {
  if (e.touches.length === 2) { pinch = { d: touchDist(e), z: S.zoomM }; showZoomChip(); }
}, { passive: true });
els.viewfinder.addEventListener('touchmove', (e) => {
  if (!pinch || e.touches.length !== 2) return;
  e.preventDefault();
  const ratio = touchDist(e) / Math.max(1, pinch.d);
  S.zoomM = Math.min(4, Math.max(1, pinch.z * ratio));
  applyZoom();
  showZoomChip();
}, { passive: false });
els.viewfinder.addEventListener('touchend', (e) => {
  if (pinch && e.touches.length < 2) { pinch = null; applyHWZoom(); hideZoomChipSoon(); }
}, { passive: true });

let zoomChipTimer = 0;
function showZoomChip() {
  els.zoomChip.textContent = S.zoomM.toFixed(1) + '×';
  els.zoomChip.hidden = false;
  clearTimeout(zoomChipTimer);
}
function hideZoomChipSoon() { zoomChipTimer = setTimeout(() => { els.zoomChip.hidden = true; }, 900); }

/* tap to focus */
els.viewfinder.addEventListener('pointerdown', (e) => {
  if (S.capturing || pinch) return;
  const r = els.viewfinder.getBoundingClientRect();
  const ring = els.focusRing;
  ring.style.left = (e.clientX - r.left) + 'px';
  ring.style.top = (e.clientY - r.top) + 'px';
  ring.hidden = false;
  ring.style.animation = 'none';
  void ring.offsetWidth;
  ring.style.animation = '';
  setTimeout(() => { ring.hidden = true; }, 750);
  if (S.caps && S.caps.pointsOfInterest && S.track) {
    const nx = (e.clientX - r.left) / r.width;
    const ny = (e.clientY - r.top) / r.height;
    S.track.applyConstraints({ advanced: [{ pointsOfInterest: [{ x: nx, y: ny }] }] }).catch(() => {});
  }
});

/* ---------- pro panel ---------- */
function setupProPanel() {
  const caps = S.caps || {};
  let any = false;
  const wire = (rowId, rangeId, valId, cap, fmt, key) => {
    const row = document.getElementById(rowId);
    if (!cap || typeof cap.min !== 'number') { row.hidden = true; return; }
    row.hidden = false; any = true;
    const range = document.getElementById(rangeId);
    const val = document.getElementById(valId);
    range.min = cap.min;
    range.max = cap.max;
    range.step = cap.step || ((cap.max - cap.min) / 100);
    let current = null;
    try { current = S.track.getSettings()[key]; } catch (e) {}
    range.value = current != null ? current : (cap.min + cap.max) / 2;
    val.textContent = fmt(range.value);
    range.oninput = () => {
      val.textContent = fmt(range.value);
      if (S.track) S.track.applyConstraints({ advanced: [{ [key]: Number(range.value) }] }).catch(() => {});
    };
  };
  wire('pro-ev', 'ev-range', 'ev-val', caps.exposureCompensation, (v) => Number(v).toFixed(1), 'exposureCompensation');
  wire('pro-iso', 'iso-range', 'iso-val', caps.iso, (v) => String(Math.round(v)), 'iso');
  wire('pro-wb', 'wb-range', 'wb-val', caps.colorTemperature, (v) => Math.round(v) + 'K', 'colorTemperature');
  wire('pro-focus', 'focus-range', 'focus-val', caps.focusDistance, (v) => Number(v).toFixed(2), 'focusDistance');
  els.proNote.hidden = !(!any);
}

/* ---------- frame grabbing ---------- */
function cropRect(vw, vh) {
  const asp = S.aspect;
  let target;
  if (asp === '1:1') target = 1;
  else if (asp === '16:9') target = 16 / 9;
  else if (asp === '4:3') target = 4 / 3;
  else target = vw / vh;
  let cw = vw, ch = vh;
  if (vw / vh > target) cw = Math.round(vh * target); else ch = Math.round(vw / target);
  const hw = hwZoomValue(S.zoomM);
  const dz = hw != null ? 1 : S.zoomM;
  cw = Math.max(16, Math.round(cw / dz));
  ch = Math.max(16, Math.round(ch / dz));
  return { x: Math.round((vw - cw) / 2), y: Math.round((vh - ch) / 2), w: cw, h: ch };
}

function captureScale(maxMP) {
  const vw = els.video.videoWidth, vh = els.video.videoHeight;
  if (!vw || !vh) return 1;
  const r = cropRect(vw, vh);
  return Math.min(1, Math.sqrt((maxMP * 1e6) / (r.w * r.h)));
}

function grabFrame(scale) {
  const vw = els.video.videoWidth, vh = els.video.videoHeight;
  if (!vw || !vh) return null;
  const rect = cropRect(vw, vh);
  const cw = Math.max(2, Math.round(rect.w * scale));
  const ch = Math.max(2, Math.round(rect.h * scale));
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const mirror = S.facing === 'user' && S.mirrorFront;
  const sx = mirror ? vw - rect.x - rect.w : rect.x;
  if (mirror) { ctx.translate(cw, 0); ctx.scale(-1, 1); }
  ctx.drawImage(els.video, sx, rect.y, rect.w, rect.h, 0, 0, cw, ch);
  return c;
}

function nextFrame() {
  return new Promise((res) => {
    if (els.video.requestVideoFrameCallback) els.video.requestVideoFrameCallback(() => res());
    else setTimeout(res, 45);
  });
}

async function grabStack(n, scale, intervalMs, onProg) {
  const frames = [];
  for (let i = 0; i < n; i++) {
    if (i > 0) { await nextFrame(); await sleep(intervalMs); }
    const c = grabFrame(scale);
    if (c) frames.push(c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height));
    if (onProg) onProg((i + 1) / n);
  }
  return frames;
}

function stackAverage(frames) {
  const f0 = frames[0];
  const w = f0.width, h = f0.height, n = frames.length;
  const acc = new Float64Array(w * h * 3);
  for (const f of frames) {
    const d = f.data;
    for (let j = 0, o = 0; o < acc.length; j += 4, o += 3) {
      acc[o] += d[j]; acc[o + 1] += d[j + 1]; acc[o + 2] += d[j + 2];
    }
  }
  const out = new ImageData(w, h);
  const od = out.data;
  for (let j = 0, o = 0; o < acc.length; j += 4, o += 3) {
    od[j] = acc[o] / n; od[j + 1] = acc[o + 1] / n; od[j + 2] = acc[o + 2] / n; od[j + 3] = 255;
  }
  return out;
}

/* Motion-robust temporal fusion (night): weight frames by luminance
   agreement with the mean — moving objects / shake get down-weighted. */
function stackRobust(frames) {
  const w = frames[0].width, h = frames[0].height, n = w * h, N = frames.length;
  const lums = frames.map((f) => {
    const d = f.data, L = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) L[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    return L;
  });
  const mean = new Float32Array(n), dev = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < N; k++) s += lums[k][i];
    mean[i] = s / N;
  }
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < N; k++) { const dd = lums[k][i] - mean[i]; s += dd * dd; }
    dev[i] = Math.sqrt(s / N);
  }
  const out = new ImageData(w, h);
  const od = out.data;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const sigma = Math.max(dev[i], 6) * 2.2;
    let wr = 0, wg = 0, wb = 0, wsum = 0;
    for (let k = 0; k < N; k++) {
      const d = frames[k].data;
      const dd = lums[k][i] - mean[i];
      const wgt = Math.exp(-(dd * dd) / (2 * sigma * sigma)) + 0.02;
      wr += wgt * d[j]; wg += wgt * d[j + 1]; wb += wgt * d[j + 2]; wsum += wgt;
    }
    od[j] = wr / wsum; od[j + 1] = wg / wsum; od[j + 2] = wb / wsum; od[j + 3] = 255;
  }
  return out;
}

function hdrFuse(frames) {
  const w = frames[0].width, h = frames[0].height;
  const acc = new Float64Array(w * h * 3);
  const wsum = new Float64Array(w * h);
  for (const f of frames) {
    const d = f.data;
    for (let i = 0, j = 0, o = 0; i < w * h; i++, j += 4, o += 3) {
      const L = (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) / 255;
      const t = (L - 0.5) / 0.26;
      const wgt = Math.exp(-t * t) + 0.0001;
      acc[o] += wgt * d[j]; acc[o + 1] += wgt * d[j + 1]; acc[o + 2] += wgt * d[j + 2];
      wsum[i] += wgt;
    }
  }
  const out = new ImageData(w, h);
  const od = out.data;
  for (let i = 0, j = 0, o = 0; i < w * h; i++, j += 4, o += 3) {
    od[j] = acc[o] / wsum[i]; od[j + 1] = acc[o + 1] / wsum[i]; od[j + 2] = acc[o + 2] / wsum[i]; od[j + 3] = 255;
  }
  return out;
}

async function grabHDRFrames(scale) {
  const ec = S.caps && S.caps.exposureCompensation;
  if (!ec || typeof ec.min !== 'number' || !S.track) {
    return grabStack(3, scale, 90);
  }
  let orig = null;
  try { orig = S.track.getSettings().exposureCompensation; } catch (e) {}
  const setEv = async (v) => {
    try { await S.track.applyConstraints({ advanced: [{ exposureCompensation: v }] }); } catch (e) {}
    await sleep(240);
  };
  const grab = () => {
    const c = grabFrame(scale);
    return c ? c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height) : null;
  };
  const lo = Math.max(ec.min, -2), hi = Math.min(ec.max, 2);
  setProcText('HDR — وێنەی تاریک…'); await setEv(lo); const f1 = grab();
  setProcText('HDR — وێنەی ئاسایی…'); await setEv(0); const f2 = grab();
  setProcText('HDR — وێنەی ڕووناک…'); await setEv(hi); const f3 = grab();
  await setEv(orig != null ? orig : 0);
  return [f1, f2, f3].filter(Boolean);
}

/* ---------- portrait composite ---------- */
function portraitComposite(src, style) {
  const w = src.width, h = src.height;
  const sharp = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h);
  const st = PORTRAIT_STYLES.find((s) => s.id === style) || PORTRAIT_STYLES[0];
  const blurPx = Math.max(8, Math.round(Math.min(w, h) / 55));
  const bgc = document.createElement('canvas');
  bgc.width = w; bgc.height = h;
  const bx = bgc.getContext('2d', { willReadFrequently: true });
  let blurSupported = false;
  try {
    bx.filter = 'blur(' + blurPx + 'px)';
    blurSupported = typeof bx.filter === 'string' && bx.filter !== 'none';
  } catch (e) { blurSupported = false; }
  if (!blurSupported) return sharp;

  const cx = w * 0.5, cy = h * 0.44;

  if (st.id === 'biotar') {
    /* ZEISS Biotar look: swirl bokeh — stacked rotated blurred passes */
    for (let i = -5; i <= 5; i++) {
      bx.save();
      bx.translate(cx, cy);
      bx.rotate(i * 0.045);
      bx.translate(-cx, -cy);
      bx.globalAlpha = 0.17;
      bx.filter = 'blur(' + Math.round(blurPx * (0.7 + Math.abs(i) * 0.16)) + 'px) saturate(1.1)';
      bx.drawImage(src, 0, 0);
      bx.restore();
    }
    bx.filter = 'none';
    bx.globalAlpha = 1;
    bx.fillStyle = 'rgba(255,185,120,0.07)';
    bx.fillRect(0, 0, w, h);
  } else if (st.id === 'cine') {
    /* anamorphic horizontal streak flare */
    const sc = document.createElement('canvas');
    sc.width = w; sc.height = h;
    const sx2 = sc.getContext('2d');
    sx2.filter = 'blur(' + Math.round(blurPx * 2.2) + 'px) brightness(1.45)';
    sx2.setTransform(1, 0, 0, 0.14, 0, h * 0.43);
    sx2.drawImage(src, 0, 0);
    sx2.setTransform(1, 0, 0, 1, 0, 0);
    sx2.filter = 'none';
    bx.filter = 'blur(' + Math.round(blurPx * 1.4) + 'px) brightness(0.96)';
    bx.drawImage(src, 0, 0);
    bx.filter = 'none';
    bx.globalCompositeOperation = 'screen';
    bx.globalAlpha = 0.55;
    bx.drawImage(sc, 0, 0);
    bx.globalAlpha = 0.2;
    bx.fillStyle = 'rgb(40,110,255)';
    bx.fillRect(0, 0, w, h);
    bx.globalAlpha = 1;
    bx.globalCompositeOperation = 'source-over';
  } else if (st.id === 'distagon') {
    bx.filter = 'blur(' + Math.round(blurPx * 2.4) + 'px) saturate(0.82) brightness(0.98)';
    bx.drawImage(src, 0, 0);
    bx.filter = 'none';
  } else if (st.id === 'film') {
    bx.filter = 'blur(' + Math.round(blurPx * 1.3) + 'px) sepia(0.22) saturate(0.95) brightness(1.03)';
    bx.drawImage(src, 0, 0);
    bx.filter = 'none';
  } else { /* sonnar — smooth creamy bokeh */
    bx.filter = 'blur(' + Math.round(blurPx * 1.8) + 'px) saturate(1.06) brightness(0.97)';
    bx.drawImage(src, 0, 0);
    bx.filter = 'none';
  }

  let bd;
  try { bd = bx.getImageData(0, 0, w, h).data; } catch (e) { return sharp; }
  const sd = sharp.data;
  const out = new ImageData(w, h);
  const od = out.data;
  const rx = w * 0.30, ry = h * 0.38;
  const bloomK = st.bloom != null ? st.bloom : 0.7;
  const vigK = st.vig != null ? st.vig : 0.25;
  for (let y = 0; y < h; y++) {
    const ny = (y - cy) / ry;
    for (let x = 0; x < w; x++) {
      const nx = (x - cx) / rx;
      const dist2 = nx * nx + ny * ny;
      let m = dist2 <= 1 ? 1 : dist2 <= 2.25 ? 1 - (Math.sqrt(dist2) - 1) / 0.5 : 0;
      const i4 = (y * w + x) * 4;
      let rr = sd[i4] * m + bd[i4] * (1 - m);
      let gg = sd[i4 + 1] * m + bd[i4 + 1] * (1 - m);
      let bb = sd[i4 + 2] * m + bd[i4 + 2] * (1 - m);
      const bg = 1 - m;
      if (bg > 0.12) {
        const lum = 0.299 * rr + 0.587 * gg + 0.114 * bb;
        if (lum > 165) {
          const add = (lum - 165) / 90 * bg * bloomK;
          rr += add * 80; gg += add * 70; bb += add * 55;
        }
        const vig = 1 - Math.min(0.4, dist2 * 0.18 * (1 + vigK));
        rr *= vig; gg *= vig; bb *= vig;
      }
      od[i4] = rr; od[i4 + 1] = gg; od[i4 + 2] = bb; od[i4 + 3] = 255;
    }
  }
  return out;
}

/* ---------- capture flows ---------- */
function shutterFlash() {
  els.btnShutter.classList.add('flash');
  setTimeout(() => els.btnShutter.classList.remove('flash'), 260);
}

async function runTimer(sec) {
  els.countdown.hidden = false;
  for (let i = sec; i > 0; i--) {
    els.countdown.textContent = i;
    await sleep(1000);
  }
  els.countdown.hidden = true;
}

async function capturePhoto() {
  // vivo-style AI multi-frame: 4 frames fused for cleaner, sharper output
  const scale = captureScale(3.5);
  showProc('وەرگرتنی چوارچێوەکان…');
  const frames = await grabStack(4, scale, 55, (p) => procProg(p * 0.3));
  if (!frames.length) throw new Error('چوارچێوە نەگرێنرا');
  setProcText('سافکردنی وێنە بە AI…');
  procProg(.45);
  await sleep(20);
  const fused = frames.length > 1 ? stackAverage(frames) : frames[0];
  const out = await runEnhance(fused, PRESETS.photo);
  procProg(1);
  return out;
}

async function captureNight() {
  const scale = captureScale(1.8);
  showProc('دۆخی شەو — وەرگرتنی چوارچێوەکان…');
  const frames = await grabStack(10, scale, 85, (p) => procProg(p * 0.4));
  if (!frames.length) throw new Error('چوارچێوە نەگرێنرا');
  setProcText('یەکخستنی زیرەکی چوارچێوەکان…');
  procProg(.45);
  await sleep(20);
  const fused = frames.length > 1 ? stackRobust(frames) : frames[0];
  setProcText('AI: کەمکردنەوەی دەنگ، ڕووناککردنەوە و بلوم…');
  const out = await runEnhance(fused, PRESETS.night);
  procProg(1);
  return out;
}

async function captureHDR() {
  showProc('HDR — سێ وێنە بە ڕووناکی جیاواز…');
  const scale = captureScale(3);
  const frames = await grabHDRFrames(scale);
  if (frames.length < 2) throw new Error('چوارچێوە پێویست نەبوو');
  setProcText('HDR — یەکخستنی وێنەکان…');
  procProg(.55);
  await sleep(30);
  const fused = hdrFuse(frames);
  setProcText('پرۆسێسی AI…');
  const out = await runEnhance(fused, PRESETS.hdr);
  procProg(1);
  return out;
}

async function capturePortrait() {
  const c = grabFrame(captureScale(3.5));
  if (!c) throw new Error('چوارچێوە نەگرێنرا');
  showProc('پۆرترەیت — ستایلی ' + (PORTRAIT_STYLES.find((s)=>s.id===S.style)||{}).name + '…');
  const img = portraitComposite(c, S.style);
  procProg(.5);
  setProcText('AI: نەرمکردنی پێست و ڕەنگی زایس…');
  const out = await runEnhance(img, PRESETS.portrait);
  procProg(1);
  return out;
}

async function capture() {
  if (S.capturing || !S.stream) return;
  if (!els.video.videoWidth) { toast('کامێرا ئامادە نییە — چەند چرکەیەک چاوەڕێ بکە'); return; }
  S.capturing = true;
  buzz(18);
  shutterFlash();
  flashOverlay();
  try {
    if (S.timer > 0) await runTimer(S.timer);
    let out;
    if (S.mode === 'night') out = await captureNight();
    else if (S.mode === 'hdr') out = await captureHDR();
    else if (S.mode === 'portrait') out = await capturePortrait();
    else out = await capturePhoto();
    const blob = await imageDataToBlob(out, 0.92);
    hideProc();
    showReview(blob, S.mode);
  } catch (err) {
    console.error(err);
    hideProc();
    toast('کێشە لە وەرگرتنی وێنە: ' + (err && err.message ? err.message : ''));
  } finally {
    S.capturing = false;
  }
}

function imageDataToBlob(img, q) {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d').putImageData(img, 0, 0);
  return new Promise((resolve, reject) => {
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob_failed'))), 'image/jpeg', q || 0.92);
  });
}

/* ---------- review ---------- */
let reviewBlob = null, reviewURL = null, reviewMode = 'photo';
function showReview(blob, mode) {
  reviewBlob = blob;
  reviewMode = mode || 'photo';
  if (reviewURL) URL.revokeObjectURL(reviewURL);
  reviewURL = URL.createObjectURL(blob);
  els.reviewImg.src = reviewURL;
  els.review.hidden = false;
}
function hideReview() {
  els.review.hidden = true;
  if (reviewURL) { URL.revokeObjectURL(reviewURL); reviewURL = null; }
}

async function makeThumb(blob) {
  let bmp;
  try { bmp = await createImageBitmap(blob); }
  catch (e) {
    bmp = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = reject;
      im.src = URL.createObjectURL(blob);
    });
  }
  const scale = Math.min(1, 320 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((resolve, reject) => {
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('thumb_failed'))), 'image/jpeg', 0.8);
  });
}

async function saveReview() {
  if (!reviewBlob) return;
  try {
    els.btnSave.disabled = true;
    const rec = {
      id: 'p' + Date.now() + Math.floor(Math.random() * 1e4),
      ts: Date.now(),
      blob: reviewBlob,
      mode: reviewMode,
    };
    try { rec.thumb = await makeThumb(reviewBlob); } catch (e) { rec.thumb = reviewBlob; }
    await idbAdd(rec);
    if (window.AndroidCamera) await saveToDeviceGallery(reviewBlob);
    reviewBlob = null;
    hideReview();
    await refreshGalleryMeta();
    toast('پاشەکەوت کرا ✓');
  } catch (e) {
    toast('پاشەکەوتکردن سەرکەوتوو نەبوو: ' + e.message);
  } finally {
    els.btnSave.disabled = false;
  }
}

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------- Android native bridge (APK) ---------- */
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('read_failed'));
    r.readAsDataURL(blob);
  });
}

/* Saves to the device gallery via the APK JS bridge. Returns false if no bridge (plain browser). */
async function saveToDeviceGallery(blob) {
  const bridge = window.AndroidCamera;
  if (!bridge || typeof bridge.save !== 'function') return false;
  try {
    const dataUrl = await blobToBase64(blob);
    const b64 = String(dataUrl).split(',')[1] || '';
    const res = bridge.save(b64);
    if (res === 'ok') toast('پاشەکەوت کرا لە گەلەری ئەندرۆید ✓ (Pictures/AI UltraCam)', 3200);
    else toast('پاشەکەوتکردنی ڕەسەن سەرکەوتوو نەبوو: ' + res);
  } catch (e) {
    toast('کێشە لە پاشەکەوتکردنی ڕەسەن');
  }
  return true;
}

function fileNameFor(ts) {
  const d = new Date(ts || Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return 'AI-UltraCam_' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.jpg';
}

/* ---------- IndexedDB gallery ---------- */
function idb() {
  return new Promise((resolve, reject) => {
    const rq = indexedDB.open('xucam-db', 1);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
    };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
}
async function idbAdd(rec) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('photos', 'readwrite');
    tx.objectStore('photos').put(rec);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function idbAll() {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const rq = db.transaction('photos', 'readonly').objectStore('photos').getAll();
    rq.onsuccess = () => resolve((rq.result || []).sort((a, b) => b.ts - a.ts));
    rq.onerror = () => reject(rq.error);
  });
}
async function idbDel(id) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('photos', 'readwrite');
    tx.objectStore('photos').delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function refreshGalleryMeta() {
  try {
    const list = await idbAll();
    if (list.length) {
      els.thumbImg.src = '';
      const url = URL.createObjectURL(list[0].thumb || list[0].blob);
      els.thumbImg.src = url;
      els.thumbImg.hidden = false;
      els.thumbPh.hidden = true;
    } else {
      els.thumbImg.hidden = true;
      els.thumbPh.hidden = false;
    }
    els.galleryCount.hidden = list.length === 0;
    els.galleryCount.textContent = list.length > 99 ? '99+' : String(list.length);
  } catch (e) {}
}

/* ---------- gallery modal ---------- */
let galleryURLs = [];
async function openGallery() {
  els.gallery.hidden = false;
  const list = await idbAll();
  galleryURLs.forEach((u) => URL.revokeObjectURL(u));
  galleryURLs = [];
  els.galleryGrid.innerHTML = '';
  els.galleryEmpty.hidden = list.length > 0;
  for (const rec of list) {
    const img = document.createElement('img');
    const url = URL.createObjectURL(rec.thumb || rec.blob);
    galleryURLs.push(url);
    img.src = url;
    img.alt = 'وێنە';
    img.onclick = () => openViewer(rec);
    els.galleryGrid.appendChild(img);
  }
}
function closeGallery() {
  els.gallery.hidden = true;
  galleryURLs.forEach((u) => URL.revokeObjectURL(u));
  galleryURLs = [];
  els.galleryGrid.innerHTML = '';
}

/* ---------- viewer ---------- */
let viewerRec = null, viewerURL = null;
async function openViewer(rec) {
  viewerRec = rec;
  if (viewerURL) URL.revokeObjectURL(viewerURL);
  viewerURL = URL.createObjectURL(rec.blob);
  els.viewerImg.src = viewerURL;
  els.gallery.hidden = true;
  els.viewer.hidden = false;
}
function closeViewer() {
  els.viewer.hidden = true;
  if (viewerURL) { URL.revokeObjectURL(viewerURL); viewerURL = null; }
  viewerRec = null;
}

/* ---------- wireless share (QR) ---------- */
async function sharePhoto(rec) {
  try {
    showProc('ئامادەکردنی بەستەری بێ وایەر…');
    const ext = rec.blob && rec.blob.type === 'image/png' ? 'png' : 'jpg';
    const res = await fetch('/api/upload', { method: 'POST', headers: { 'x-ext': ext }, body: rec.blob });
    if (!res.ok) throw new Error('بارکردن سەرکەوتوو نەبوو');
    const data = await res.json();
    if (!data || !data.id) throw new Error('وەڵامی نەدروست');
    const url = location.origin + '/p/' + data.id;
    hideProc();
    let qr = null;
    try {
      if (typeof QRCode !== 'undefined' && QRCode.toDataURL) {
        qr = await QRCode.toDataURL(url, { width: 460, margin: 2, color: { dark: '#0b1020', light: '#ffffff' } });
      }
    } catch (e) { qr = null; }
    els.shareQr.parentElement.hidden = !qr;
    if (qr) els.shareQr.src = qr;
    els.shareUrl.textContent = url;
    els.share.hidden = false;
  } catch (e) {
    hideProc();
    toast('بڵاوکردنەوە سەرکەوتوو نەبوو: ' + e.message);
  }
}

async function copyShareUrl() {
  const url = els.shareUrl.textContent;
  try {
    await navigator.clipboard.writeText(url);
    toast('لینک کۆپی کرا ✓');
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = url;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('لینک کۆپی کرا ✓'); }
    catch (e2) { toast('نەتوانرا کۆپی بکرێت'); }
    ta.remove();
  }
}

/* ---------- file pick (enhance existing photo) ---------- */
function loadImageEl(file) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('image_load_failed'));
    im.src = URL.createObjectURL(file);
  });
}

async function handlePickedFile(file) {
  if (!file) return;
  try {
    showProc('خوێندنەوەی وێنە…');
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { bmp = await loadImageEl(file); }
    const scale = Math.min(1, Math.sqrt(6e6 / (bmp.width * bmp.height)));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    setProcText('سافکردنی وێنە بە AI…');
    procProg(.4);
    const out = await runEnhance(img, PRESETS.pick);
    procProg(1);
    const blob = await imageDataToBlob(out, 0.92);
    hideProc();
    showReview(blob, 'pick');
  } catch (e) {
    hideProc();
    toast('نەتوانرا وێنە بخوێنرێتەوە');
  }
}

/* ---------- settings ---------- */
function syncSettingsUI() {
  els.setStrength.value = S.strength;
  els.strengthVal.textContent = Math.round(S.strength * 100) + '%';
  els.setAspect.value = S.aspect;
  els.setTimer.value = String(S.timer);
  els.setGrid.checked = S.grid;
  els.setMirror.checked = S.mirrorFront;
  els.gridOverlay.hidden = !S.grid;
  els.btnGrid.classList.toggle('active', S.grid);
  updateTimerUI();
}
function updateTimerUI() {
  els.timerLabel.hidden = S.timer === 0;
  els.timerLabel.textContent = String(S.timer);
  els.btnTimer.classList.toggle('active', S.timer > 0);
}

/* ---------- mode switching ---------- */
const MODE_HINTS = {
  photo: '',
  portrait: 'بابەتەکە لە ناوەڕاستی چوارچێوە ڕابگرە',
  night: 'بۆ باشترین ئەنجام، ئامێر بە جێگیری ڕابگرە',
  hdr: 'سێ وێنە بە ڕووناکی جیاواز یەکدەخرێن',
  pro: 'دەستکاری دەستی: EV، ISO، ڕەنگ، فۆکەس',
};
const MODE_BADGE = { photo: 'AI', portrait: 'زایس', night: 'NIGHT', hdr: 'HDR', pro: 'PRO' };
const MODE_CSS = {
  photo: '', portrait: 'saturate(1.05)', night: 'brightness(1.14) contrast(1.05) saturate(1.1)', hdr: 'contrast(1.08)', pro: '',
};

function setMode(m) {
  S.mode = m;
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
  els.modeBadge.textContent = MODE_BADGE[m] || 'AI';
  els.proPanel.hidden = m !== 'pro';
  setPeaking(m === 'pro' && S.peaking);
  buildFilterChips();
  applyLiveFilter();
  if (MODE_HINTS[m]) toast(MODE_HINTS[m]);
}

/* ---------- live viewfinder look (mode + filter) ---------- */
function applyLiveFilter() {
  if (!els.video) return;
  const f = FILTERS.find((x) => x.id === S.filter) || FILTERS[0];
  const parts = [];
  if (MODE_CSS[S.mode]) parts.push(MODE_CSS[S.mode]);
  if (S.mode === 'portrait') {
    const st = PORTRAIT_STYLES.find((x) => x.id === S.style);
    if (st && st.css) parts.push(st.css);
  } else if (f.css) {
    parts.push(f.css);
  }
  els.video.style.filter = parts.join(' ');
}

function setFilter(id) {
  S.filter = id;
  store.set('filter', id);
  document.querySelectorAll('.filter-chip').forEach((c) => c.classList.toggle('active', c.dataset.filter === id));
  applyLiveFilter();
}

/* ---------- focus peaking + histogram (Pro) ---------- */
let peakingTimer = 0, histoTimer = 0;
function setPeaking(on) {
  clearInterval(peakingTimer); peakingTimer = 0;
  clearInterval(histoTimer); histoTimer = 0;
  if (!on || !S.stream) {
    if (els.peaking) els.peaking.hidden = true;
    return;
  }
  if (els.peaking) els.peaking.hidden = false;
  peakingTimer = setInterval(drawPeaking, 260);
  histoTimer = setInterval(drawHistogram, 480);
}

function drawPeaking() {
  if (!els.video.videoWidth) return;
  const W = 160, H = Math.max(2, Math.round(160 * els.video.videoHeight / els.video.videoWidth));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(els.video, 0, 0, W, H);
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const pc = els.peaking;
  const rw = pc.width || els.viewfinder.clientWidth, rh = pc.height || els.viewfinder.clientHeight;
  if (pc.width !== rw || pc.height !== rh) { pc.width = rw; pc.height = rh; }
  const pctx = pc.getContext('2d');
  pctx.clearRect(0, 0, rw, rh);
  pctx.fillStyle = 'rgba(64,255,220,0.85)';
  const sx = rw / W, sy = rh / H;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = (y * W + x) * 4;
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (l < 40 || l > 235) continue;
      const iR = i + 4, iD = i + W * 4;
      const gx = (0.299 * d[iR] + 0.587 * d[iR + 1] + 0.114 * d[iR + 2]) - l;
      const gy = (0.299 * d[iD] + 0.587 * d[iD + 1] + 0.114 * d[iD + 2]) - l;
      if (gx * gx + gy * gy > 420) pctx.fillRect(x * sx, y * sy, Math.max(1.4, sx * 0.8), Math.max(1.4, sy * 0.8));
    }
  }
}

function drawHistogram() {
  if (!els.video.videoWidth || !els.histo) return;
  const W = 96, H = 54;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(els.video, 0, 0, W, H);
  const d = ctx.getImageData(0, 0, W, H).data;
  const rh = new Uint32Array(256), gh = new Uint32Array(256), bh = new Uint32Array(256);
  for (let j = 0; j < d.length; j += 4) { rh[d[j]]++; gh[d[j + 1]]++; bh[d[j + 2]]++; }
  let max = 1;
  for (let i = 0; i < 256; i++) { max = Math.max(max, rh[i], gh[i], bh[i]); }
  const hc = els.histo.getContext('2d');
  const hw = els.histo.width, hh = els.histo.height;
  hc.clearRect(0, 0, hw, hh);
  hc.globalCompositeOperation = 'lighter';
  const draw = (arr, color) => {
    hc.fillStyle = color;
    hc.beginPath();
    hc.moveTo(0, hh);
    for (let i = 0; i < 256; i++) {
      hc.lineTo(i / 255 * hw, hh - Math.min(1, arr[i] / max) * (hh - 2));
    }
    hc.lineTo(hw, hh);
    hc.fill();
  };
  draw(rh, 'rgba(255,90,90,0.55)');
  draw(gh, 'rgba(90,255,120,0.55)');
  draw(bh, 'rgba(90,140,255,0.55)');
  hc.globalCompositeOperation = 'source-over';
}

/* ---------- haptics + shutter flash ---------- */
function buzz(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }
function flashOverlay() {
  const f = els.flashOverlay;
  if (!f) return;
  f.classList.add('on');
  setTimeout(() => f.classList.remove('on'), 140);
}

/* ---------- event wiring ---------- */
function wire() {
  els.btnStart.onclick = async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showCamError({ name: 'Unsupported', message: 'ئەم وێبگەڕە پشتگیری getUserMedia ناکات' });
      return;
    }
    els.btnStart.disabled = true;
    els.btnStart.textContent = 'چاوەڕێ بکە…';
    const ok = await startCamera();
    els.btnStart.disabled = false;
    els.btnStart.textContent = 'دەستپێکردنی کامێرا';
    if (ok) toast('کامێرا ئامادەیە ✨');
  };

  els.btnPick.onclick = () => els.fileInput.click();
  els.fileInput.onchange = (e) => {
    const f = e.target.files && e.target.files[0];
    els.fileInput.value = '';
    if (f) handlePickedFile(f);
  };

  els.btnShutter.onclick = capture;
  els.btnSwitch.onclick = switchCamera;
  if (els.setPeakingBox) {
    els.setPeakingBox.checked = S.peaking;
    els.setPeakingBox.onchange = () => {
      S.peaking = els.setPeakingBox.checked;
      store.set('peaking', S.peaking);
      setPeaking(S.mode === 'pro' && S.peaking);
    };
  }

  document.querySelectorAll('.mode-btn').forEach((b) => {
    b.onclick = () => { setMode(b.dataset.mode); buzz(10); };
  });

  document.querySelectorAll('.filter-chip').forEach((c) => {
    c.onclick = () => {
      if (c.dataset.style) setStyle(c.dataset.style);
      else setFilter(c.dataset.filter);
      buzz(8);
    };
  });

  document.querySelectorAll('.zpill').forEach((p) => {
    p.onclick = () => {
      S.zoomM = Number(p.dataset.z);
      applyZoom();
      applyHWZoom();
      showZoomChip();
      hideZoomChipSoon();
    };
  });

  els.btnGrid.onclick = () => {
    S.grid = !S.grid;
    store.set('grid', S.grid);
    els.gridOverlay.hidden = !S.grid;
    els.btnGrid.classList.toggle('active', S.grid);
    els.setGrid.checked = S.grid;
  };

  els.btnTimer.onclick = () => {
    S.timer = S.timer === 0 ? 3 : S.timer === 3 ? 10 : 0;
    store.set('timer', S.timer);
    updateTimerUI();
    els.setTimer.value = String(S.timer);
    toast(S.timer === 0 ? 'کاتژمێر ناکوێ' : 'کاتژمێر: ' + S.timer + ' چرکە');
  };

  els.btnFlash.onclick = async () => {
    if (!S.caps.torch || !S.track) { toast('فڵاش بەردەست نییە'); return; }
    S.torch = !S.torch;
    try {
      await S.track.applyConstraints({ advanced: [{ torch: S.torch }] });
      els.btnFlash.classList.toggle('active', S.torch);
    } catch (e) {
      S.torch = false;
      toast('فڵاش بەردەست نییە');
    }
  };

  /* review */
  els.btnRetake.onclick = () => { reviewBlob = null; hideReview(); };
  els.btnSave.onclick = saveReview;
  els.btnDlNow.onclick = async () => {
    if (reviewBlob) {
      if (!(await saveToDeviceGallery(reviewBlob))) downloadBlob(reviewBlob, fileNameFor(Date.now()));
    }
  };

  /* gallery / viewer */
  els.btnThumb.onclick = openGallery;
  els.btnGalleryClose.onclick = closeGallery;
  els.btnViewerClose.onclick = closeViewer;
  els.btnDownload.onclick = async () => {
    if (viewerRec) {
      if (!(await saveToDeviceGallery(viewerRec.blob))) downloadBlob(viewerRec.blob, fileNameFor(viewerRec.ts));
    }
  };
  els.btnDelete.onclick = async () => {
    if (!viewerRec) return;
    await idbDel(viewerRec.id);
    closeViewer();
    await refreshGalleryMeta();
    toast('سڕایەوە');
    openGallery();
  };
  els.btnShare.onclick = () => { if (viewerRec) sharePhoto(viewerRec); };

  /* share */
  els.btnShareClose.onclick = () => { els.share.hidden = true; };
  els.btnCopy.onclick = copyShareUrl;

  /* settings */
  els.btnSettingsTop.onclick = () => { syncSettingsUI(); els.settings.hidden = false; };
  els.btnSettingsClose.onclick = () => { els.settings.hidden = true; };
  els.setStrength.oninput = () => {
    S.strength = Number(els.setStrength.value);
    els.strengthVal.textContent = Math.round(S.strength * 100) + '%';
    store.set('strength', S.strength);
  };
  els.setAspect.onchange = () => { S.aspect = els.setAspect.value; store.set('aspect', S.aspect); };
  els.setTimer.onchange = () => { S.timer = Number(els.setTimer.value); store.set('timer', S.timer); updateTimerUI(); };
  els.setGrid.onchange = () => {
    S.grid = els.setGrid.checked;
    store.set('grid', S.grid);
    els.gridOverlay.hidden = !S.grid;
    els.btnGrid.classList.toggle('active', S.grid);
  };
  els.setMirror.onchange = () => { S.mirrorFront = els.setMirror.checked; store.set('mirrorFront', S.mirrorFront); applyZoom(); };

  /* escape closes topmost modal */
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!els.share.hidden) els.share.hidden = true;
    else if (!els.viewer.hidden) { closeViewer(); openGallery(); }
    else if (!els.gallery.hidden) closeGallery();
    else if (!els.settings.hidden) els.settings.hidden = true;
    else if (!els.review.hidden) { reviewBlob = null; hideReview(); }
  });
}

/* ---------- init ---------- */
function init() {
  wire();
  syncSettingsUI();
  setMode('photo');
  buildFilterChips();
  setFilter(S.filter);
  refreshGalleryMeta();
  try {
    if (window.self !== window.top) {
      const h = document.querySelector('.hint');
      if (h) h.innerHTML += '<br/>⚠️ ئەگەر کامێرا لەم پرێڤیوە کار نەکات، پەڕەکە لە تابەکی نوێ بکەرەوە (کامێرا لە iframe هەندێک جار ڕێگە نادات)';
    }
  } catch (e) {}
  if ('serviceWorker' in navigator && (location.protocol === 'https:')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

function buildFilterChips() {
  if (!els.filtersRow) return;
  els.filtersRow.innerHTML = '';
  const list = S.mode === 'portrait' ? PORTRAIT_STYLES : FILTERS;
  for (const f of list) {
    const b = document.createElement('button');
    b.className = 'filter-chip';
    if (S.mode === 'portrait') b.dataset.style = f.id;
    else b.dataset.filter = f.id;
    b.textContent = f.name;
    els.filtersRow.appendChild(b);
  }
  // mark active
  const activeId = S.mode === 'portrait' ? S.style : S.filter;
  document.querySelectorAll('.filter-chip').forEach((c) => {
    c.classList.toggle('active', (c.dataset.style || c.dataset.filter) === activeId);
  });
}

function setStyle(id) {
  S.style = id;
  store.set('style', id);
  const st = PORTRAIT_STYLES.find((s) => s.id === id);
  if (st) toast('ستایلی ' + st.name + ' — وێنەیەک وەربگرە');
}
init();
