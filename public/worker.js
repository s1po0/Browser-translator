/* ============================================================
   AI UltraCam — image processing worker
   Pipeline: auto white-balance → edge-aware denoise → tone
   (auto-exposure + histogram blend + shadow lift + S-curve)
   → vibrance → clarity (local contrast) → unsharp sharpen
   → optional skin smoothing.
   Runs off the main thread so the UI stays responsive.
   ============================================================ */
'use strict';

self.onmessage = function (e) {
  const msg = e.data || {};
  if (msg.cmd !== 'enhance') return;
  try {
    const d = new Uint8ClampedArray(msg.buf);
    const out = enhance(d, msg.w, msg.h, msg.opts || {});
    self.postMessage({ id: msg.id, buf: out.buffer, w: msg.w, h: msg.h }, [out.buffer]);
  } catch (err) {
    self.postMessage({ id: msg.id, error: (err && err.message) || String(err) });
  }
};

function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }
function clampGain(v) { return v < 0.65 ? 0.65 : v > 1.6 ? 1.6 : v; }

function enhance(d, w, h, o) {
  const st = typeof o.strength === 'number' ? o.strength : 1;
  const pDenoise = (o.denoise || 0) * st;
  const pWb = (o.wb != null ? o.wb : 0.7) * st;
  const pTone = (o.tone || 0) * st;
  const pVib = (o.vibrance || 0) * st;
  const pClar = (o.clarity || 0) * st;
  const pSharp = (o.sharpen || 0) * st;
  const pSkin = (o.skin || 0) * st;
  const n = w * h;
  const L = new Float32Array(n);

  const recalcL = function () {
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      L[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    }
  };
  recalcL();

  // 1) Auto white balance (gray-world, gain-clamped)
  if (pWb > 0.02) {
    let sr = 0, sg = 0, sb = 0;
    for (let j = 0; j < n * 4; j += 4) { sr += d[j]; sg += d[j + 1]; sb += d[j + 2]; }
    const mr = sr / n, mg = sg / n, mb = sb / n;
    const avg = (mr + mg + mb) / 3;
    const kr = 1 + (clampGain(avg / Math.max(mr, 1)) - 1) * pWb;
    const kg = 1 + (clampGain(avg / Math.max(mg, 1)) - 1) * pWb;
    const kb = 1 + (clampGain(avg / Math.max(mb, 1)) - 1) * pWb;
    for (let j = 0; j < n * 4; j += 4) {
      d[j] = clamp255(d[j] * kr);
      d[j + 1] = clamp255(d[j + 1] * kg);
      d[j + 2] = clamp255(d[j + 2] * kb);
    }
    recalcL();
  }

  // 2) Edge-aware denoise (bilateral-lite 5×5)
  if (pDenoise > 0.05) {
    bilateralLite(d, L, w, h, 12 + 70 * pDenoise);
    recalcL();
  }

  // 3) Tone: auto exposure + histogram blend + shadow lift + soft S
  if (pTone > 0.02) {
    const lut = buildToneLut(L, n, pTone);
    for (let j = 0; j < n * 4; j += 4) {
      d[j] = lut[d[j]];
      d[j + 1] = lut[d[j + 1]];
      d[j + 2] = lut[d[j + 2]];
    }
    recalcL();
  }

  // 4) Vibrance (boosts low-saturation pixels, protects skin tones)
  if (pVib > 0.02) {
    const k = pVib * 1.35;
    for (let j = 0; j < n * 4; j += 4) {
      const r = d[j], g = d[j + 1], b = d[j + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const boost = k * (1 - (mx - mn) / 255);
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      d[j] = clamp255(l + (r - l) * (1 + boost));
      d[j + 1] = clamp255(l + (g - l) * (1 + boost));
      d[j + 2] = clamp255(l + (b - l) * (1 + boost));
    }
    recalcL();
  }

  // 5) Clarity — large-radius local contrast on luminance
  if (pClar > 0.02) {
    const r1 = Math.max(6, Math.min(24, Math.round(Math.min(w, h) / 70)));
    const blur = boxBlurF(L, w, h, r1, 2);
    const amt = pClar * 0.85;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const base = L[i];
      const target = base + amt * (base - blur[i]);
      const f = base > 4 ? target / base : 1;
      d[j] = clamp255(d[j] * f);
      d[j + 1] = clamp255(d[j + 1] * f);
      d[j + 2] = clamp255(d[j + 2] * f);
      L[i] = target;
    }
  }

  // 6) Unsharp-mask sharpen (radius 1) on luminance
  if (pSharp > 0.02) {
    const blur = boxBlurF(L, w, h, 1, 2);
    const amt = pSharp * 1.15;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const base = L[i];
      const target = base + amt * (base - blur[i]);
      const f = base > 4 ? target / base : 1;
      d[j] = clamp255(d[j] * f);
      d[j + 1] = clamp255(d[j + 1] * f);
      d[j + 2] = clamp255(d[j + 2] * f);
      L[i] = target;
    }
  }

  // 7) Skin smoothing (center-weighted edge-aware smoothing)
  if (pSkin > 0.02) {
    skinSmooth(d, L, w, h, pSkin);
  }

  return d;
}

/* ---------- bilateral-lite denoise ---------- */
function bilateralLite(d, L, w, h, sigmaR) {
  const RAD = 2, N = 5;
  const lut = new Float32Array(512);
  for (let i = 0; i < 512; i++) lut[i] = Math.exp(-(i * i) / (2 * sigmaR * sigmaR));
  const sw = [];
  let swSum = 0;
  for (let dy = -RAD; dy <= RAD; dy++) {
    for (let dx = -RAD; dx <= RAD; dx++) {
      const v = Math.exp(-(dx * dx + dy * dy) / (2 * 1.6 * 1.6));
      sw.push(v); swSum += v;
    }
  }
  const Lsrc = Float32Array.from(L);
  const out = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - RAD), y1 = Math.min(h - 1, y + RAD);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const lp = Lsrc[i];
      const x0 = Math.max(0, x - RAD), x1 = Math.min(w - 1, x + RAD);
      let wsum = 0.000001, r = 0, g = 0, b = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const rowBase = yy * w;
        const sdy = yy - y;
        for (let xx = x0; xx <= x1; xx++) {
          const sdx = xx - x;
          const t = (sdy + RAD) * N + (sdx + RAD);
          const j = rowBase + xx;
          let diff = Math.abs(Lsrc[j] - lp);
          if (diff > 511) diff = 511;
          const wr = sw[t] * lut[diff | 0];
          const q = j * 4;
          r += wr * d[q]; g += wr * d[q + 1]; b += wr * d[q + 2];
          wsum += wr;
        }
      }
      const o = i * 3;
      out[o] = r / wsum; out[o + 1] = g / wsum; out[o + 2] = b / wsum;
    }
  }
  for (let i = 0, j = 0, o = 0; i < w * h; i++, j += 4, o += 3) {
    d[j] = out[o]; d[j + 1] = out[o + 1]; d[j + 2] = out[o + 2];
  }
}

/* ---------- tone LUT ---------- */
function buildToneLut(L, n, tone) {
  const hist = new Float64Array(256);
  for (let i = 0; i < n; i++) {
    let v = L[i] | 0;
    if (v < 0) v = 0; else if (v > 255) v = 255;
    hist[v]++;
  }
  // CDF
  const cdf = new Float64Array(256);
  let acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; cdf[i] = acc / n; }
  // median → auto exposure gain
  let med = 128;
  for (let i = 0; i < 256; i++) { if (cdf[i] >= 0.5) { med = i; break; } }
  const gain = Math.min(1.4, Math.max(0.75, 115 / Math.max(med, 20)));
  const tK = tone * 0.5;
  const liftK = tone * 0.15;
  const sK = tone * 0.18;
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const xg = Math.min(255, Math.max(0, Math.round(i * gain)));
    let y = xg + tK * (cdf[xg] * 255 - xg);
    y += liftK * Math.max(0, 100 - y) * 0.6;
    if (y > 236) y = 236 + (y - 236) * 0.45;
    let t = y / 255;
    const s = t * t * (3 - 2 * t);
    t = t + sK * (s - t);
    lut[i] = clamp255(t * 255);
  }
  return lut;
}

/* ---------- separable box blur (Float32, 1 channel) ---------- */
function boxBlurF(src, w, h, r, iters) {
  let a = Float32Array.from(src);
  let b = new Float32Array(src.length);
  const tmp = a;
  for (let it = 0; it < iters; it++) {
    blurH(a, b, w, h, r);
    blurV(b, a, w, h, r);
  }
  return tmp;
}
function blurH(src, dst, w, h, r) {
  const win = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = src[row] * (r + 1);
    for (let x = 1; x <= r; x++) sum += src[row + Math.min(w - 1, x)];
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum / win;
      const add = src[row + Math.min(w - 1, x + r + 1)];
      const sub = src[row + Math.max(0, x - r)];
      sum += add - sub;
    }
  }
}
function blurV(src, dst, w, h, r) {
  const win = r * 2 + 1;
  for (let x = 0; x < w; x++) {
    let sum = src[x] * (r + 1);
    for (let y = 1; y <= r; y++) sum += src[Math.min(h - 1, y) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / win;
      const add = src[Math.min(h - 1, y + r + 1) * w + x];
      const sub = src[Math.max(0, y - r) * w + x];
      sum += add - sub;
    }
  }
}

/* ---------- skin smoothing (center ellipse) ---------- */
function skinSmooth(d, L, w, h, amt) {
  const cx = w * 0.5, cy = h * 0.44, rx = w * 0.27, ry = h * 0.37;
  const RAD = 2, N = 5;
  const lut = new Float32Array(512);
  const sigmaR = 26;
  for (let i = 0; i < 512; i++) lut[i] = Math.exp(-(i * i) / (2 * sigmaR * sigmaR));
  const sw = [];
  for (let dy = -RAD; dy <= RAD; dy++) {
    for (let dx = -RAD; dx <= RAD; dx++) {
      sw.push(Math.exp(-(dx * dx + dy * dy) / (2 * 1.6 * 1.6)));
    }
  }
  const Lsrc = Float32Array.from(L);
  const y0 = Math.max(0, Math.floor(cy - 1.6 * ry));
  const y1 = Math.min(h - 1, Math.ceil(cy + 1.6 * ry));
  const x0 = Math.max(0, Math.floor(cx - 1.6 * rx));
  const x1 = Math.min(w - 1, Math.ceil(cx + 1.6 * rx));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const nx = (x - cx) / rx, ny = (y - cy) / ry;
      const dist2 = nx * nx + ny * ny;
      let m = 0;
      if (dist2 <= 1) m = 1;
      else if (dist2 <= 2.56) m = 1 - (Math.sqrt(dist2) - 1) / 0.6;
      m *= amt * 0.8;
      if (m <= 0.01) continue;
      const i = y * w + x;
      const lp = Lsrc[i];
      const by0 = Math.max(0, y - RAD), by1 = Math.min(h - 1, y + RAD);
      const bx0 = Math.max(0, x - RAD), bx1 = Math.min(w - 1, x + RAD);
      let wsum = 0.000001, r = 0, g = 0, b = 0;
      for (let yy = by0; yy <= by1; yy++) {
        const rowBase = yy * w;
        const sdy = yy - y;
        for (let xx = bx0; xx <= bx1; xx++) {
          const sdx = xx - x;
          const t = (sdy + RAD) * N + (sdx + RAD);
          const j = rowBase + xx;
          let diff = Math.abs(Lsrc[j] - lp);
          if (diff > 511) diff = 511;
          const wr = sw[t] * lut[diff | 0];
          const q = j * 4;
          r += wr * d[q]; g += wr * d[q + 1]; b += wr * d[q + 2];
          wsum += wr;
        }
      }
      r /= wsum; g /= wsum; b /= wsum;
      const q = i * 4;
      d[q] = clamp255(d[q] * (1 - m) + r * m);
      d[q + 1] = clamp255(d[q + 1] * (1 - m) + g * m);
      d[q + 2] = clamp255(d[q + 2] * (1 - m) + b * m);
      L[i] = 0.299 * d[q] + 0.587 * d[q + 1] + 0.114 * d[q + 2];
    }
  }
}
