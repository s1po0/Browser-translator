/* ============================================================
   AI UltraCam — image processing engine v2.1 (fast paths)
   Pipeline: auto-levels WB → chroma blur (half-res, heavy) +
   luma soften (fine noise) → local tone mapping + global curve
   → vibrance + vivo-style skin warmth → skin-aware beautify →
   color filter grade (+grain) → two-band detail recovery →
   highlight bloom. Hand-written, no libraries.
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

function enhance(d, w, h, o) {
  const st = typeof o.strength === 'number' ? o.strength : 1;
  const pDenoise = (o.denoise || 0) * st;
  const pWb = (o.wb != null ? o.wb : 0.8) * st;
  const pTone = (o.tone || 0) * st;
  const pVib = (o.vibrance || 0) * st;
  const pDetail = (o.detail || 0) * st;
  const pBloom = (o.bloom || 0) * st;
  const pSkin = (o.skin || 0) * st;
  const pGrain = (o.grain || 0) * st;
  const filter = o.filter || 'none';
  const n = w * h;

  if (pWb > 0.02) autoLevelsWB(d, n, pWb);
  if (pDenoise > 0.03) denoiseFast(d, w, h, pDenoise);
  if (pTone > 0.02) tone(d, w, h, pTone);
  if (pVib > 0.02) vibranceWarmth(d, n, pVib);
  if (pSkin > 0.03) skinFast(d, w, h, pSkin);
  if (filter !== 'none') gradeFilter(d, n, filter);
  if (pGrain > 0.02) addGrain(d, n, pGrain);
  if (pDetail > 0.02) detailFast(d, w, h, pDetail);
  if (pBloom > 0.03) bloom(d, w, h, pBloom);

  return d;
}

/* ---------- 1) WB: per-channel percentile auto-levels + gray-world ---------- */
function autoLevelsWB(d, n, p) {
  const h0 = new Uint32Array(256), h1 = new Uint32Array(256), h2 = new Uint32Array(256);
  for (let j = 0; j < n * 4; j += 4) {
    h0[d[j]]++; h1[d[j + 1]]++; h2[d[j + 2]]++;
  }
  const luts = [];
  const sums = [0, 0, 0];
  const hs = [h0, h1, h2];
  for (let c = 0; c < 3; c++) {
    const lo = n * 0.004, hi = n * 0.996;
    let acc = 0, loV = 0, hiV = 255;
    for (let i = 0; i < 256; i++) { acc += hs[c][i]; if (acc >= lo) { loV = i; break; } }
    acc = 0;
    for (let i = 255; i >= 0; i--) { acc += hs[c][i]; if (acc >= n - hi) { hiV = i; break; } }
    if (hiV - loV < 30) { loV = 0; hiV = 255; }
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hs[c][i];
    sums[c] = sum / n;
    const lut = new Uint8ClampedArray(256);
    const mix = p * 0.65;
    const span = hiV - loV;
    for (let i = 0; i < 256; i++) {
      lut[i] = clamp255(i + ((i - loV) * 255 / span - i) * mix);
    }
    luts.push(lut);
  }
  const avg = (sums[0] + sums[1] + sums[2]) / 3;
  const g0 = Math.min(1.22, Math.max(0.82, 1 + (avg / Math.max(sums[0], 1) - 1) * p * 0.8));
  const g1 = Math.min(1.22, Math.max(0.82, 1 + (avg / Math.max(sums[1], 1) - 1) * p * 0.8));
  const g2 = Math.min(1.22, Math.max(0.82, 1 + (avg / Math.max(sums[2], 1) - 1) * p * 0.8));
  for (let j = 0; j < n * 4; j += 4) {
    d[j] = luts[0][d[j]] * g0;
    d[j + 1] = luts[1][d[j + 1]] * g1;
    d[j + 2] = luts[2][d[j + 2]] * g2;
  }
}

/* ---------- 2) fast denoise: chroma blur (half-res) + luma soften ---------- */
function denoiseFast(d, w, h, p) {
  const n = w * h;
  const Y = new Float32Array(n), Cb = new Float32Array(n), Cr = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = d[j], g = d[j + 1], b = d[j + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    Y[i] = y; Cb[i] = (b - y) / 1.772; Cr[i] = (r - y) / 1.402;
  }
  // chroma: downsample to half → box blur (radius scales with strength) → upsample
  const hw = (w + 1) >> 1, hh = (h + 1) >> 1;
  const cbS = new Float32Array(hw * hh), crS = new Float32Array(hw * hh);
  for (let y = 0; y < hh; y++) {
    const y0 = y * 2, y1 = Math.min(h - 1, y0 + 1);
    for (let x = 0; x < hw; x++) {
      const x0 = x * 2, x1 = Math.min(w - 1, x0 + 1);
      const a = y0 * w, b = y1 * w;
      cbS[y * hw + x] = (Cb[a + x0] + Cb[a + x1] + Cb[b + x0] + Cb[b + x1]) * 0.25;
      crS[y * hw + x] = (Cr[a + x0] + Cr[a + x1] + Cr[b + x0] + Cr[b + x1]) * 0.25;
    }
  }
  const r = p > 0.55 ? 3 : 2;
  boxBlurF(cbS, hw, hh, r, 2);
  boxBlurF(crS, hw, hh, r, 2);
  // luma soften: fine-grain noise only, structure kept for detail stage
  const k = Math.min(0.75, 0.3 + p * 0.6);
  const soft = boxBlurF(Float32Array.from(Y), w, h, 1, 1);
  for (let i = 0; i < n; i++) Y[i] += (soft[i] - Y[i]) * k;
  // rebuild RGB with denoised chroma + softened luma
  for (let y = 0; y < h; y++) {
    const fy = y < 1 ? 0 : y > h - 2 ? hh - 1 : (y - 1) / 2;
    const gy0 = Math.max(0, Math.min(hh - 1, Math.floor(fy)));
    const gy1 = Math.min(hh - 1, gy0 + 1);
    const wy = fy - gy0;
    const ra = gy0 * hw, rb = gy1 * hw;
    for (let x = 0; x < w; x++) {
      const fx = x < 1 ? 0 : x > w - 2 ? hw - 1 : (x - 1) / 2;
      const gx0 = Math.max(0, Math.min(hw - 1, Math.floor(fx)));
      const gx1 = Math.min(hw - 1, gx0 + 1);
      const wx = fx - gx0;
      const cb = (cbS[ra + gx0] * (1 - wx) + cbS[ra + gx1] * wx) * (1 - wy) + (cbS[rb + gx0] * (1 - wx) + cbS[rb + gx1] * wx) * wy;
      const cr = (crS[ra + gx0] * (1 - wx) + crS[ra + gx1] * wx) * (1 - wy) + (crS[rb + gx0] * (1 - wx) + crS[rb + gx1] * wx) * wy;
      const i = y * w + x, j = i * 4;
      const yv = Y[i];
      d[j] = yv + 1.402 * cr;
      d[j + 1] = yv - 0.344 * cb - 0.714 * cr;
      d[j + 2] = yv + 1.772 * cb;
    }
  }
}

/* ---------- 3) tone: local tone mapping + global curve ---------- */
function tone(d, w, h, pTone) {
  const n = w * h;
  const Y = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    Y[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  }
  const GW = Math.ceil(w / 32), GH = Math.ceil(h / 32);
  const gain = new Float32Array(GW * GH);
  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx++) {
      let sum = 0, cnt = 0;
      const y0 = gy * 32, y1 = Math.min(h, y0 + 32), x0 = gx * 32, x1 = Math.min(w, x0 + 32);
      for (let y = y0; y < y1; y += 2) {
        const row = y * w;
        for (let x = x0; x < x1; x += 2) { sum += Y[row + x]; cnt++; }
      }
      const mean = sum / (cnt || 1);
      let g = 120 / (mean < 22 ? 22 : mean);
      g = g < 0.72 ? 0.72 : g > 1.9 ? 1.9 : g;
      gain[gy * GW + gx] = 1 + (g - 1) * Math.min(1, pTone * 1.15);
    }
  }
  for (let it = 0; it < 2; it++) {
    const g0 = Float32Array.from(gain);
    for (let gy = 0; gy < GH; gy++) {
      for (let gx = 0; gx < GW; gx++) {
        let s = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = gy + dy; if (yy < 0 || yy >= GH) continue;
          const r0 = yy * GW;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = gx + dx; if (xx < 0 || xx >= GW) continue;
            s += g0[r0 + xx]; c++;
          }
        }
        gain[gy * GW + gx] = s / c;
      }
    }
  }
  // expand gains to full res (bilinear) while applying
  for (let y = 0; y < h; y++) {
    const fy = Math.min(GH - 1, Math.max(0, (y - 16) / 32));
    const gy0 = Math.floor(fy), wy = fy - gy0, gy1 = Math.min(GH - 1, gy0 + 1);
    const ra = gy0 * GW, rb = gy1 * GW;
    const rowY = y * w;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(GW - 1, Math.max(0, (x - 16) / 32));
      const gx0 = Math.floor(fx), wx = fx - gx0, gx1 = Math.min(GW - 1, gx0 + 1);
      const g = (gain[ra + gx0] * (1 - wx) + gain[ra + gx1] * wx) * (1 - wy) + (gain[rb + gx0] * (1 - wx) + gain[rb + gx1] * wx) * wy;
      let v = Y[rowY + x] * g;
      Y[rowY + x] = v > 250 ? 250 : v;
    }
  }
  // global curve
  const hist = new Float64Array(256);
  for (let i = 0; i < n; i++) { let v = Y[i] | 0; hist[v < 0 ? 0 : v > 255 ? 255 : v]++; }
  const cdf = new Float64Array(256);
  let acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; cdf[i] = acc / n; }
  let med = 128;
  for (let i = 0; i < 256; i++) { if (cdf[i] >= 0.5) { med = i; break; } }
  const gainG = Math.min(1.3, Math.max(0.8, 118 / (med < 22 ? 22 : med)));
  const tK = pTone * 0.35, liftK = pTone * 0.12, sK = pTone * 0.15;
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const xg = Math.min(255, Math.max(0, Math.round(i * gainG)));
    let yv = xg + tK * (cdf[xg] * 255 - xg);
    yv += liftK * Math.max(0, 100 - yv) * 0.6;
    if (yv > 238) yv = 238 + (yv - 238) * 0.45;
    let t = yv / 255;
    const s = t * t * (3 - 2 * t);
    t = t + sK * (s - t);
    lut[i] = clamp255(t * 255);
  }
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const base = Y[i];
    const idx = base < 0 ? 0 : base > 255 ? 255 : base | 0;
    const target = lut[idx];
    const f = base > 6 ? target / base : 1;
    const fc = f < 0.55 ? 0.55 : f > 1.9 ? 1.9 : f;
    d[j] *= fc; d[j + 1] *= fc; d[j + 2] *= fc;
  }
}

/* ---------- 4) vibrance + vivo-style skin warmth ---------- */
function vibranceWarmth(d, n, k) {
  const boost = k * 1.35;
  for (let j = 0; j < n * 4; j += 4) {
    const r = d[j], g = d[j + 1], b = d[j + 2];
    const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    const bb = boost * (1 - (mx - mn) / 255);
    let nr = l + (r - l) * (1 + bb);
    let ng = l + (g - l) * (1 + bb);
    let nb = l + (b - l) * (1 + bb);
    if (r > 95 && g > 40 && b > 20 && r > g && g > b && (mx - mn) > 15 && l > 60 && l < 220) {
      const wgt = k * 0.5;
      nr += 6 * wgt; ng += 1.5 * wgt; nb -= 4 * wgt;
    }
    d[j] = nr; d[j + 1] = ng; d[j + 2] = nb;
  }
}

/* ---------- 5) skin-aware beautify (fast: half-res smooth) ---------- */
function skinFast(d, w, h, amt) {
  const n = w * h;
  const Y = new Float32Array(n), Cb = new Float32Array(n), Cr = new Float32Array(n);
  const mask = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = d[j], g = d[j + 1], b = d[j + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = (b - y) / 1.772, cr = (r - y) / 1.402;
    Y[i] = y; Cb[i] = cb; Cr[i] = cr;
    mask[i] = (cb >= -18 && cb <= 26 && cr >= 12 && cr <= 45 && y > 55 &&
      r > 95 && g > 40 && b > 20 && r > g && g > b) ? 1 : 0;
  }
  const hw = (w + 1) >> 1, hh = (h + 1) >> 1;
  function down(src) {
    const o = new Float32Array(hw * hh);
    for (let y = 0; y < hh; y++) {
      const y0 = y * 2, y1 = Math.min(h - 1, y0 + 1);
      for (let x = 0; x < hw; x++) {
        const x0 = x * 2, x1 = Math.min(w - 1, x0 + 1);
        const a = y0 * w, b = y1 * w;
        o[y * hw + x] = (src[a + x0] + src[a + x1] + src[b + x0] + src[b + x1]) * 0.25;
      }
    }
    return o;
  }
  const Yh = down(Y), Cbh = down(Cb), Crh = down(Cr);
  boxBlurF(Yh, hw, hh, 2, 2);
  boxBlurF(Cbh, hw, hh, 2, 2);
  boxBlurF(Crh, hw, hh, 2, 2);
  const mh = down(mask);
  boxBlurF(mh, hw, hh, 3, 2);
  const m = amt * 0.85;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(hh - 1, Math.max(0, (y - 1) / 2));
    const gy0 = Math.floor(fy), wy = fy - gy0, gy1 = Math.min(hh - 1, gy0 + 1);
    const ra = gy0 * hw, rb = gy1 * hw;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(hw - 1, Math.max(0, (x - 1) / 2));
      const gx0 = Math.floor(fx), wx = fx - gx0, gx1 = Math.min(hw - 1, gx0 + 1);
      const iA = ra + gx0, iB = ra + gx1, iC = rb + gx0, iD = rb + gx1;
      const mk = (mh[iA] * (1 - wx) + mh[iB] * wx) * (1 - wy) + (mh[iC] * (1 - wx) + mh[iD] * wx) * wy;
      if (mk <= 0.03) continue;
      const wt = mk * m;
      const ny = (Yh[iA] * (1 - wx) + Yh[iB] * wx) * (1 - wy) + (Yh[iC] * (1 - wx) + Yh[iD] * wx) * wy;
      const ncb = (Cbh[iA] * (1 - wx) + Cbh[iB] * wx) * (1 - wy) + (Cbh[iC] * (1 - wx) + Cbh[iD] * wx) * wy;
      const ncr = (Crh[iA] * (1 - wx) + Crh[iB] * wx) * (1 - wy) + (Crh[iC] * (1 - wx) + Crh[iD] * wx) * wy;
      const j = (y * w + x) * 4;
      const nr = ny + 1.402 * ncr, ng = ny - 0.344 * ncb - 0.714 * ncr, nb = ny + 1.772 * ncb;
      d[j] += (nr - d[j]) * wt;
      d[j + 1] += (ng - d[j + 1]) * wt;
      d[j + 2] += (nb - d[j + 2]) * wt;
    }
  }
}

/* ---------- 6) color filter grading ---------- */
function gradeFilter(d, n, id) {
  switch (id) {
    case 'vivid':
      colorLoop(d, n, vividFn);
      break;
    case 'zeiss':
      colorLoop(d, n, zeissFn);
      break;
    case 'warm':
      colorLoop(d, n, warmFn);
      break;
    case 'film':
      colorLoop(d, n, filmFn);
      break;
    case 'bw':
      colorLoop(d, n, bwFn);
      break;
    case 'cine':
      colorLoop(d, n, cineFn);
      break;
  }
}

function vividFn(r, g, b, x) {
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  return [l + (r - l) * 1.32, l + (g - l) * 1.32, l + (b - l) * 1.32, 1.06];
}
function zeissFn(r, g, b, x) {
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  const sh = l < 110 ? 1 - l / 110 : 0;
  return [l + (r - l) * 1.16 - 6 * sh, l + (g - l) * 1.16 + 5 * sh, l + (b - l) * 1.16 + 12 * sh, 1.04];
}
function warmFn(r, g, b, x) {
  return [r * 1.06 + 3, g * 1.01, b * 0.92, 1.1];
}
function filmFn(r, g, b, x) {
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  const gr = (hash(x) - 0.5) * 14;
  return [(l + (r - l) * 0.92) * 0.93 + 16 + gr, (l + (g - l) * 0.92) * 0.94 + 12 + gr * 0.8, (l + (b - l) * 0.92) * 0.96 + 8 + gr * 0.6, 1.0];
}
function bwFn(r, g, b, x) {
  let gy = (0.31 * r + 0.57 * g + 0.12 * b - 128) * 1.2 + 132;
  const gr = (hash(x) - 0.5) * 8;
  return [gy + gr, gy + gr, gy + gr, 1.0];
}
function cineFn(r, g, b, x) {
  const l = 0.299 * r + 0.587 * g + 0.114 * b;
  const sh = l < 120 ? 1 - l / 120 : 0;
  const hi = l > 140 ? (l - 140) / 115 : 0;
  let nr = r - 0 * sh + 14 * hi, ng = g + 6 * sh + 6 * hi, nb = b + 16 * sh - 8 * hi;
  const lum2 = 0.299 * nr + 0.587 * ng + 0.114 * nb;
  return [lum2 + (nr - lum2) * 0.95, lum2 + (ng - lum2) * 0.95, lum2 + (nb - lum2) * 0.95, 1.1];
}

function colorLoop(d, n, fn) {
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const out = fn(d[j], d[j + 1], d[j + 2], j);
    const m = out[3] || 1;
    let r = out[0] * m, g = out[1] * m, b = out[2] * m;
    if (r > 240) r = 240 + (r - 240) * 0.4;
    if (g > 240) g = 240 + (g - 240) * 0.4;
    if (b > 240) b = 240 + (b - 240) * 0.4;
    d[j] = r; d[j + 1] = g; d[j + 2] = b;
  }
}

function hash(x) {
  let t = (x + 0x9e3779b9) | 0;
  t = Math.imul(t ^ (t >>> 16), 0x21f0aaad);
  t = Math.imul(t ^ (t >>> 15), 0x735a2d97);
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
}

function addGrain(d, n, amt) {
  const g = amt * 9;
  for (let j = 0; j < n * 4; j += 4) {
    const v = (hash(j) - 0.5) * g;
    d[j] += v; d[j + 1] += v * 0.9; d[j + 2] += v * 0.8;
  }
}

/* ---------- 7) two-band detail recovery ---------- */
function detailFast(d, w, h, amt) {
  const n = w * h;
  const Y = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    Y[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  }
  const b1 = boxBlurF(Float32Array.from(Y), w, h, 1, 1);
  const b3 = boxBlurF(Float32Array.from(Y), w, h, 3, 1);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const base = Y[i];
    const detail = 0.95 * (base - b1[i]) + 0.5 * (b1[i] - b3[i]);
    const target = base + amt * detail;
    const f = base > 6 ? target / base : 1;
    const fc = f < 0.6 ? 0.6 : f > 1.7 ? 1.7 : f;
    d[j] *= fc; d[j + 1] *= fc; d[j + 2] *= fc;
  }
}

/* ---------- 8) highlight bloom (half-res for speed) ---------- */
function bloom(d, w, h, amt) {
  const n = w * h;
  const hw = (w + 1) >> 1, hh = (h + 1) >> 1;
  const hi = new Float32Array(hw * hh);
  for (let y = 0; y < hh; y++) {
    const y0 = y * 2, y1 = Math.min(h - 1, y0 + 1);
    for (let x = 0; x < hw; x++) {
      const x0 = x * 2, x1 = Math.min(w - 1, x0 + 1);
      const a = y0 * w, b = y1 * w;
      const l = (0.299 * (d[(a + x0) * 4] + d[(a + x1) * 4] + d[(b + x0) * 4] + d[(b + x1) * 4]) +
        0.587 * (d[(a + x0) * 4 + 1] + d[(a + x1) * 4 + 1] + d[(b + x0) * 4 + 1] + d[(b + x1) * 4 + 1]) +
        0.114 * (d[(a + x0) * 4 + 2] + d[(a + x1) * 4 + 2] + d[(b + x0) * 4 + 2] + d[(b + x1) * 4 + 2])) * 0.25;
      hi[y * hw + x] = l > 185 ? (l - 185) / 70 : 0;
    }
  }
  boxBlurF(hi, hw, hh, 4, 2);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(hh - 1, Math.max(0, (y - 1) / 2));
    const gy0 = Math.floor(fy), wy = fy - gy0, gy1 = Math.min(hh - 1, gy0 + 1);
    const ra = gy0 * hw, rb = gy1 * hw;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(hw - 1, Math.max(0, (x - 1) / 2));
      const gx0 = Math.floor(fx), wx = fx - gx0, gx1 = Math.min(hw - 1, gx0 + 1);
      const v = (hi[ra + gx0] * (1 - wx) + hi[ra + gx1] * wx) * (1 - wy) + (hi[rb + gx0] * (1 - wx) + hi[rb + gx1] * wx) * wy;
      const add = v * amt * 190;
      if (add < 1) continue;
      const j = (y * w + x) * 4;
      d[j] = 255 - (255 - d[j]) * (255 - add) / 255;
      d[j + 1] = 255 - (255 - d[j + 1]) * (255 - add) / 255;
      d[j + 2] = 255 - (255 - d[j + 2]) * (255 - add) / 255;
    }
  }
}

/* ---------- separable box blur (clamped edges) ---------- */
function boxBlurF(src, w, h, r, iters) {
  let a = src;
  const b = new Float32Array(src.length);
  for (let it = 0; it < iters; it++) {
    blurH(a, b, w, h, r);
    blurV(b, a, w, h, r);
  }
  return a;
}
function blurH(src, dst, w, h, r) {
  const win = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = src[row] * (r + 1);
    for (let x = 1; x <= r; x++) sum += src[row + (x < w ? x : w - 1)];
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum / win;
      const xa = x + r + 1, xs = x - r;
      sum += src[row + (xa < w ? xa : w - 1)] - src[row + (xs > 0 ? xs : 0)];
    }
  }
}
function blurV(src, dst, w, h, r) {
  const win = r * 2 + 1;
  for (let x = 0; x < w; x++) {
    let sum = src[x] * (r + 1);
    for (let y = 1; y <= r; y++) sum += src[(y < h ? y : h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / win;
      const ya = y + r + 1, ys = y - r;
      sum += src[(ya < h ? ya : h - 1) * w + x] - src[(ys > 0 ? ys : 0) * w + x];
    }
  }
}
