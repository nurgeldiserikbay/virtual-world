/**
 * ORB features (FAST corners, Harris ranking, orientation, rBRIEF descriptors)
 * and Hamming matching, compiled to WebAssembly. It follows OpenCV's ORB
 * (modules/features2d/src/orb.cpp, fast.cpp, fast_score.cpp; Apache 2.0),
 * so a print made here matches one made by OpenCV, at a few tens of kilobytes
 * instead of OpenCV's 13 MB. The pattern table below is OpenCV's
 * bit_pattern_31_ (see assembly/NOTICE).
 *
 * No objects here: the caller lays out every buffer in linear memory, after
 * heapBase(), and passes pointers. Images are 8-bit gray, rows `w` bytes long.
 * Build: `pnpm --filter @vw/game build:wasm`.
 */

/** 512 points = 256 pairs (x0, y0, x1, y1) for the 256 descriptor bits. */
const PATTERN: usize = memory.data<i32>([8,-3,9,5,4,2,7,-12,-11,9,-8,2,7,-12,12,-13,2,-13,2,12,1,-7,1,6,-2,-10,-2,-4,-13,-13,-11,-8,-13,-3,-12,-9,10,4,11,9,-13,-8,-8,-9,-11,7,-9,12,7,7,12,6,-4,-5,-3,0,-13,2,-12,-3,-9,0,-7,5,12,-6,12,-1,-3,6,-2,12,-6,-13,-4,-8,11,-13,12,-8,4,7,5,1,5,-3,10,-3,3,-7,6,12,-8,-7,-6,-2,-2,11,-1,-10,-13,12,-8,10,-7,3,-5,-3,-4,2,-3,7,-10,-12,-6,11,5,-12,6,-7,5,-6,7,-1,1,0,4,-5,9,11,11,-13,4,7,4,12,2,-1,4,4,-4,-12,-2,7,-8,-5,-7,-10,4,11,9,12,0,-8,1,-13,-13,-2,-8,2,-3,-2,-2,3,-6,9,-4,-9,8,12,10,7,0,9,1,3,7,-5,11,-10,-13,-6,-11,0,10,7,12,1,-6,-3,-6,12,10,-9,12,-4,-13,8,-8,-12,-13,0,-8,-4,3,3,7,8,5,7,10,-7,-1,7,1,-12,3,-10,5,6,2,-4,3,-10,-13,0,-13,5,-13,-7,-12,12,-13,3,-11,8,-7,12,-4,7,6,-10,12,8,-9,-1,-7,-6,-2,-5,0,12,-12,5,-7,5,3,-10,8,-13,-7,-7,-4,5,-3,-2,-1,-7,2,9,5,-11,-11,-13,-5,-13,-1,6,0,-1,5,-3,5,2,-4,-13,-4,12,-9,-6,-9,6,-12,-10,-8,-4,10,2,12,-3,7,12,12,12,-7,-13,-6,5,-4,9,-3,4,7,-1,12,2,-7,6,-5,1,-13,11,-12,5,-3,7,-2,-6,7,-8,12,-7,-13,-7,-11,-12,1,-3,12,12,2,-6,3,0,-4,3,-2,-13,-1,-13,1,9,7,1,8,-6,1,-1,3,12,9,1,12,6,-1,-9,-1,3,-13,-13,-10,5,7,7,10,12,12,-5,12,9,6,3,7,11,5,-13,6,10,2,-12,2,3,3,8,4,-6,2,6,12,-13,9,-12,10,3,-8,4,-7,9,-11,12,-4,-6,1,12,2,-8,6,-9,7,-4,2,3,3,-2,6,3,11,0,3,-3,8,-8,7,8,9,3,-11,-5,-6,-4,-10,11,-5,10,-5,-8,-3,12,-10,5,-9,0,8,-1,12,-6,4,-6,6,-11,-10,12,-8,7,4,-2,6,7,-2,0,-2,12,-5,-8,-5,2,7,-6,10,12,-9,-13,-8,-8,-5,-13,-5,-2,8,-8,9,-13,-9,-11,-9,0,1,-8,1,-2,7,-4,9,1,-2,1,-1,-4,11,-6,12,-11,-12,-9,-6,4,3,7,7,12,5,5,10,8,0,-4,2,8,-9,12,-5,-13,0,7,2,12,-1,2,1,7,5,11,7,-9,3,5,6,-8,-13,-4,-8,9,-5,9,-3,-3,-4,-7,-3,-12,6,5,8,0,-7,6,-6,12,-13,6,-5,-2,1,-10,3,10,4,1,8,-4,-2,-2,2,-13,2,-12,12,12,-2,-13,0,-6,4,1,9,3,-6,-10,-3,-5,-3,-13,-1,1,7,5,12,-11,4,-2,5,-7,-13,9,-9,-5,7,1,8,6,7,-8,7,6,-7,-4,-7,1,-8,11,-7,-8,-13,6,-12,-8,2,4,3,9,10,-5,12,3,-6,-5,-6,7,8,-3,9,-8,2,-12,2,8,-11,-2,-10,3,-12,-13,-7,-9,-11,0,-10,-5,5,-3,11,8,-2,-13,-1,12,-1,-8,0,9,-13,-11,-12,-5,-10,-2,-10,11,-3,9,-2,-13,2,-3,3,2,-9,-13,-4,0,-4,6,-3,-10,-4,12,-2,-7,-6,-11,-4,9,6,-3,6,11,-13,11,-5,5,11,11,12,6,7,-5,12,-2,-1,12,0,7,-4,-8,-3,-2,-7,1,-6,7,-13,-12,-8,-13,-7,-2,-6,-8,-8,5,-6,-9,-5,-1,-4,5,-13,7,-8,10,1,5,5,-13,1,0,10,-13,9,12,10,-1,5,-8,10,-9,-1,11,1,-13,-9,-3,-6,2,-1,-10,1,12,-13,1,-8,-10,8,-11,10,-6,2,-13,3,-6,7,-13,12,-9,-10,-10,-5,-7,-10,-8,-8,-13,4,-6,8,5,3,12,8,-13,-4,2,-3,-3,5,-13,10,-12,4,-13,5,-1,-9,9,-4,3,0,3,3,-9,-12,1,-6,1,3,2,4,-8,-10,-10,-10,9,8,-13,12,12,-8,-12,-6,-5,2,2,3,7,10,6,11,-8,6,8,8,-12,-7,10,-6,5,-3,-9,-3,9,-1,-13,-1,5,-3,-7,-3,4,-8,-2,-8,3,4,2,12,12,2,-5,3,11,6,-9,11,-13,3,-1,7,12,11,-1,12,4,-3,0,-3,6,4,-11,4,12,2,-4,2,1,-10,-6,-8,1,-13,7,-11,1,-13,12,-11,-13,6,0,11,-13,0,-1,1,4,-13,3,-9,-2,-9,8,-6,-3,-13,-6,-8,-2,5,-9,8,10,2,7,3,-9,-1,-6,-1,-1,9,5,11,-2,11,-3,12,-8,3,0,3,5,-1,4,0,10,3,-6,4,5,-13,0,-10,5,5,8,12,11,8,9,9,-6,7,-4,8,-12,-10,4,-10,9,7,3,12,4,9,-7,10,-2,7,0,12,-2,-1,-6,0,-11]);

export function heapBase(): usize {
  return __heap_base;
}

/** OpenCV equalizeHist. */
export function equalize(src: usize, dst: usize, n: i32): void {
  const hist = __heap_base; // 256 × i32 scratch at the very start of the heap: callers start their buffers after 1 KB.
  memory.fill(hist, 0, 1024);
  for (let i = 0; i < n; i++) {
    const p = hist + (<usize>load<u8>(src + i) << 2);
    store<i32>(p, load<i32>(p) + 1);
  }
  let i = 0;
  while (load<i32>(hist + (<usize>i << 2)) == 0) i++;
  const first = load<i32>(hist + (<usize>i << 2));
  if (first == n) {
    memory.fill(dst, <u8>i, n);
    return;
  }
  const scale: f32 = 255.0 / <f32>(n - first);
  // lut in place of hist
  let sum = 0;
  store<i32>(hist + (<usize>i << 2), 0);
  i++;
  for (; i < 256; i++) {
    sum += load<i32>(hist + (<usize>i << 2));
    let v = <i32>nearest<f32>(<f32>sum * scale);
    store<i32>(hist + (<usize>i << 2), v > 255 ? 255 : v);
  }
  for (let k = 0; k < n; k++) store<u8>(dst + k, <u8>load<i32>(hist + (<usize>load<u8>(src + k) << 2)));
}

/** Bilinear resize, pixel centres at +0.5 (like INTER_LINEAR). `cols`: dw × 8 bytes of scratch. */
export function resize(src: usize, sw: i32, sh: i32, dst: usize, dw: i32, dh: i32, cols: usize): void {
  const fx: f32 = <f32>sw / <f32>dw;
  const fy: f32 = <f32>sh / <f32>dh;
  for (let x = 0; x < dw; x++) {
    let sx: f32 = (<f32>x + 0.5) * fx - 0.5;
    if (sx < 0) sx = 0;
    let x0 = <i32>sx;
    if (x0 > sw - 2) x0 = sw - 2;
    let ax: f32 = sx - <f32>x0;
    if (ax > 1) ax = 1;
    store<i32>(cols + (<usize>x << 3), x0);
    store<f32>(cols + (<usize>x << 3) + 4, ax);
  }
  for (let y = 0; y < dh; y++) {
    let sy: f32 = (<f32>y + 0.5) * fy - 0.5;
    if (sy < 0) sy = 0;
    let y0 = <i32>sy;
    if (y0 > sh - 2) y0 = sh - 2;
    let ay: f32 = sy - <f32>y0;
    if (ay > 1) ay = 1;
    const r0 = src + <usize>(y0 * sw);
    const r1 = r0 + <usize>sw;
    const out = dst + <usize>(y * dw);
    for (let x = 0; x < dw; x++) {
      const c = cols + (<usize>x << 3);
      const x0 = <usize>load<i32>(c);
      const ax = load<f32>(c + 4);
      const top: f32 = <f32>load<u8>(r0 + x0) + (<f32>load<u8>(r0 + x0 + 1) - <f32>load<u8>(r0 + x0)) * ax;
      const bot: f32 = <f32>load<u8>(r1 + x0) + (<f32>load<u8>(r1 + x0 + 1) - <f32>load<u8>(r1 + x0)) * ax;
      store<u8>(out + x, <u8>(<i32>nearest<f32>(top + (bot - top) * ay)));
    }
  }
}

// Circle of 16 pixels at radius 3 (OpenCV's offsets16), as (dx, dy).
const CIRCLE: usize = memory.data<i32>([0, 3, 1, 3, 2, 2, 3, 1, 3, 0, 3, -1, 2, -2, 1, -3, 0, -3, -1, -3, -2, -2, -3, -1, -3, 0, -3, 1, -2, 2, -1, 3]);

/** OpenCV cornerScore<16>: the largest threshold the corner still passes, minus one. */
function cornerScore(p: usize, ofs: usize, threshold: i32): i32 {
  const v = <i32>load<u8>(p);
  // d[k] = v - circle[k], k = 0..24 (wrapping), kept at ofs + 100.
  const d = ofs + 100;
  for (let k = 0; k < 16; k++) store<i32>(d + (<usize>k << 2), v - <i32>load<u8>(p + <usize>load<i32>(ofs + (<usize>k << 2))));
  memory.copy(d + 64, d, 36);
  let a0 = threshold;
  for (let k = 0; k < 16; k += 2) {
    let a = min(D(d, k + 1), D(d, k + 2));
    a = min(a, D(d, k + 3));
    if (a <= a0) continue;
    a = min(a, D(d, k + 4));
    a = min(a, D(d, k + 5));
    a = min(a, D(d, k + 6));
    a = min(a, D(d, k + 7));
    a = min(a, D(d, k + 8));
    a0 = max(a0, min(a, D(d, k)));
    a0 = max(a0, min(a, D(d, k + 9)));
  }
  let b0 = -a0;
  for (let k = 0; k < 16; k += 2) {
    let b = max(D(d, k + 1), D(d, k + 2));
    b = max(b, D(d, k + 3));
    b = max(b, D(d, k + 4));
    b = max(b, D(d, k + 5));
    if (b >= b0) continue;
    b = max(b, D(d, k + 6));
    b = max(b, D(d, k + 7));
    b = max(b, D(d, k + 8));
    b0 = min(b0, max(b, D(d, k)));
    b0 = min(b0, max(b, D(d, k + 9)));
  }
  return -b0 - 1;
}

@inline function D(d: usize, k: i32): i32 {
  return load<i32>(d + (<usize>k << 2));
}

@inline function cls(p: usize, o: i32, lo: i32, hi: i32): i32 {
  const c = <i32>load<u8>(p + o);
  return (c < lo ? 1 : 0) | (c > hi ? 2 : 0);
}

/**
 * FAST-9 corners with non-maximum suppression. `scores` is w·h i32 of
 * scratch; `ofs` 64 bytes of scratch + 100 more for the score. Corners closer
 * than `border` to an edge are dropped. Returns how many were written to
 * outX / outY / outS (i32 each), at most `max`.
 */
export function fast(img: usize, w: i32, h: i32, threshold: i32, border: i32, scores: usize, ofs: usize, outX: usize, outY: usize, outS: usize, max: i32): i32 {
  for (let k = 0; k < 16; k++) store<i32>(ofs + (<usize>k << 2), load<i32>(CIRCLE + (<usize>(k * 2) << 2)) + load<i32>(CIRCLE + (<usize>(k * 2 + 1) << 2)) * w);
  memory.fill(scores, 0, <usize>(w * h) << 2);
  // The circle as plain offsets, for the quick rejection below.
  const o0 = load<i32>(ofs), o1 = load<i32>(ofs + 4), o2 = load<i32>(ofs + 8), o3 = load<i32>(ofs + 12);
  const o4 = load<i32>(ofs + 16), o5 = load<i32>(ofs + 20), o6 = load<i32>(ofs + 24), o7 = load<i32>(ofs + 28);
  const o8 = load<i32>(ofs + 32), o9 = load<i32>(ofs + 36), o10 = load<i32>(ofs + 40), o11 = load<i32>(ofs + 44);
  const o12 = load<i32>(ofs + 48), o13 = load<i32>(ofs + 52), o14 = load<i32>(ofs + 56), o15 = load<i32>(ofs + 60);
  for (let y = 3; y < h - 3; y++) {
    const row = img + <usize>(y * w);
    const srow = scores + (<usize>(y * w) << 2);
    for (let x = 3; x < w - 3; x++) {
      const p = row + x;
      const v = <i32>load<u8>(p);
      const lo = v - threshold;
      const hi = v + threshold;
      // Like OpenCV: bit 1 darker, bit 2 brighter. Nine in a row must include one of
      // every pair of opposite pixels, so most pixels are dropped after a few reads.
      let d = cls(p, o0, lo, hi) | cls(p, o8, lo, hi);
      if (d == 0) continue;
      d &= cls(p, o2, lo, hi) | cls(p, o10, lo, hi);
      d &= cls(p, o4, lo, hi) | cls(p, o12, lo, hi);
      d &= cls(p, o6, lo, hi) | cls(p, o14, lo, hi);
      if (d == 0) continue;
      d &= cls(p, o1, lo, hi) | cls(p, o9, lo, hi);
      d &= cls(p, o3, lo, hi) | cls(p, o11, lo, hi);
      d &= cls(p, o5, lo, hi) | cls(p, o13, lo, hi);
      d &= cls(p, o7, lo, hi) | cls(p, o15, lo, hi);
      if (d == 0) continue;
      const sc = cornerScore(p, ofs, threshold);
      // The score is at least the threshold exactly when nine in a row pass it.
      if (sc >= threshold) store<i32>(srow + (<usize>x << 2), sc);
    }
  }
  let n = 0;
  const b = border > 4 ? border : 4;
  for (let y = b; y < h - b; y++) {
    for (let x = b; x < w - b; x++) {
      const s = load<i32>(scores + (<usize>(y * w + x) << 2));
      if (s <= 0) continue;
      let peak = true;
      for (let dy = -1; dy <= 1 && peak; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx == 0 && dy == 0) continue;
          if (load<i32>(scores + (<usize>((y + dy) * w + x + dx) << 2)) >= s) {
            peak = false;
            break;
          }
        }
      }
      if (!peak) continue;
      if (n >= max) return n;
      store<i32>(outX + (<usize>n << 2), x);
      store<i32>(outY + (<usize>n << 2), y);
      store<i32>(outS + (<usize>n << 2), s);
      n++;
    }
  }
  return n;
}

/** OpenCV HarrisResponses, block 7, k = 0.04. */
export function harris(img: usize, w: i32, xs: usize, ys: usize, n: i32, out: usize): void {
  const r = 3;
  const scale: f32 = 1.0 / (4.0 * 7.0 * 255.0);
  const s4: f32 = scale * scale * scale * scale;
  for (let i = 0; i < n; i++) {
    const x0 = load<i32>(xs + (<usize>i << 2));
    const y0 = load<i32>(ys + (<usize>i << 2));
    let a = 0;
    let b = 0;
    let c = 0;
    for (let yy = 0; yy < 7; yy++) {
      for (let xx = 0; xx < 7; xx++) {
        const p = img + <usize>((y0 - r + yy) * w + (x0 - r + xx));
        const ix = (<i32>load<u8>(p + 1) - <i32>load<u8>(p - 1)) * 2 + (<i32>load<u8>(p - w + 1) - <i32>load<u8>(p - w - 1)) + (<i32>load<u8>(p + w + 1) - <i32>load<u8>(p + w - 1));
        const iy = (<i32>load<u8>(p + w) - <i32>load<u8>(p - w)) * 2 + (<i32>load<u8>(p + w - 1) - <i32>load<u8>(p - w - 1)) + (<i32>load<u8>(p + w + 1) - <i32>load<u8>(p - w + 1));
        a += ix * ix;
        b += iy * iy;
        c += ix * iy;
      }
    }
    const fa = <f32>a;
    const fb = <f32>b;
    const fc = <f32>c;
    store<f32>(out + (<usize>i << 2), (fa * fb - fc * fc - 0.04 * (fa + fb) * (fa + fb)) * s4);
  }
}

/** OpenCV ICAngles: orientation by the intensity centroid, in degrees [0, 360). `umax`: 16 i32. */
export function angles(img: usize, w: i32, xs: usize, ys: usize, n: i32, umax: usize, out: usize): void {
  const half = 15;
  for (let i = 0; i < n; i++) {
    const center = img + <usize>(load<i32>(ys + (<usize>i << 2)) * w + load<i32>(xs + (<usize>i << 2)));
    let m01 = 0;
    let m10 = 0;
    for (let u = -half; u <= half; u++) m10 += u * <i32>load<u8>(center + u);
    for (let v = 1; v <= half; v++) {
      let vsum = 0;
      const d = load<i32>(umax + (<usize>v << 2));
      for (let u = -d; u <= d; u++) {
        const plus = <i32>load<u8>(center + u + v * w);
        const minus = <i32>load<u8>(center + u - v * w);
        vsum += plus - minus;
        m10 += u * (plus + minus);
      }
      m01 += v * vsum;
    }
    let deg = Mathf.atan2(<f32>m01, <f32>m10) * (180.0 / Mathf.PI);
    if (deg < 0) deg += 360;
    store<f32>(out + (<usize>i << 2), deg);
  }
}

/** Gaussian blur 7×7, sigma 2, border reflected (OpenCV BORDER_REFLECT_101). `tmp`: w·h f32. */
export function blur7(src: usize, dst: usize, tmp: usize, w: i32, h: i32): void {
  // getGaussianKernel(7, 2)
  let k0: f32 = Mathf.exp(-9.0 / 8.0);
  let k1: f32 = Mathf.exp(-4.0 / 8.0);
  let k2: f32 = Mathf.exp(-1.0 / 8.0);
  const sum: f32 = 1 + 2 * (k0 + k1 + k2);
  k0 /= sum;
  k1 /= sum;
  k2 /= sum;
  const kc: f32 = 1 / sum;
  for (let y = 0; y < h; y++) {
    const row = src + <usize>(y * w);
    const trow = tmp + (<usize>(y * w) << 2);
    for (let x = 0; x < w; x++) {
      // Inside the picture no edge checks are needed.
      if (x == 3 && w > 6) {
        for (; x < w - 3; x++) {
          const q = row + x;
          const v: f32 =
            (<f32>load<u8>(q - 3) + <f32>load<u8>(q + 3)) * k0 +
            (<f32>load<u8>(q - 2) + <f32>load<u8>(q + 2)) * k1 +
            (<f32>load<u8>(q - 1) + <f32>load<u8>(q + 1)) * k2 +
            <f32>load<u8>(q) * kc;
          store<f32>(trow + (<usize>x << 2), v);
        }
        if (x >= w) break;
      }
      const v: f32 =
        <f32>load<u8>(row + reflect(x - 3, w)) * k0 +
        <f32>load<u8>(row + reflect(x - 2, w)) * k1 +
        <f32>load<u8>(row + reflect(x - 1, w)) * k2 +
        <f32>load<u8>(row + x) * kc +
        <f32>load<u8>(row + reflect(x + 1, w)) * k2 +
        <f32>load<u8>(row + reflect(x + 2, w)) * k1 +
        <f32>load<u8>(row + reflect(x + 3, w)) * k0;
      store<f32>(trow + (<usize>x << 2), v);
    }
  }
  const stride = <usize>w << 2;
  for (let y = 0; y < h; y++) {
    const inner = y >= 3 && y < h - 3;
    const r0 = tmp + (<usize>(y * w) << 2);
    for (let x = 0; x < w; x++) {
      let v: f32;
      if (inner) {
        const q = r0 + (<usize>x << 2);
        v =
          (load<f32>(q - 3 * stride) + load<f32>(q + 3 * stride)) * k0 +
          (load<f32>(q - 2 * stride) + load<f32>(q + 2 * stride)) * k1 +
          (load<f32>(q - stride) + load<f32>(q + stride)) * k2 +
          load<f32>(q) * kc;
      } else {
        v =
          T(tmp, reflect(y - 3, h), x, w) * k0 +
          T(tmp, reflect(y - 2, h), x, w) * k1 +
          T(tmp, reflect(y - 1, h), x, w) * k2 +
          T(tmp, y, x, w) * kc +
          T(tmp, reflect(y + 1, h), x, w) * k2 +
          T(tmp, reflect(y + 2, h), x, w) * k1 +
          T(tmp, reflect(y + 3, h), x, w) * k0;
      }
      store<u8>(dst + <usize>(y * w + x), <u8>(<i32>nearest<f32>(v)));
    }
  }
}

@inline function T(tmp: usize, y: i32, x: i32, w: i32): f32 {
  return load<f32>(tmp + (<usize>(y * w + x) << 2));
}

@inline function reflect(i: i32, n: i32): i32 {
  if (i < 0) return -i;
  if (i >= n) return 2 * n - i - 2;
  return i;
}

/** OpenCV computeOrbDescriptors with WTA_K = 2: 32 bytes per corner, on the blurred level. */
export function brief(img: usize, w: i32, xs: usize, ys: usize, angs: usize, n: i32, out: usize): void {
  for (let j = 0; j < n; j++) {
    const ang: f32 = load<f32>(angs + (<usize>j << 2)) * (Mathf.PI / 180.0);
    const a: f32 = Mathf.cos(ang);
    const b: f32 = Mathf.sin(ang);
    const center = img + <usize>(load<i32>(ys + (<usize>j << 2)) * w + load<i32>(xs + (<usize>j << 2)));
    const desc = out + <usize>(j * 32);
    for (let i = 0; i < 32; i++) {
      let val = 0;
      for (let bit = 0; bit < 8; bit++) {
        const idx = i * 16 + bit * 2;
        const t0 = value(center, w, idx, a, b);
        const t1 = value(center, w, idx + 1, a, b);
        if (t0 < t1) val |= 1 << bit;
      }
      store<u8>(desc + i, <u8>val);
    }
  }
}

@inline function value(center: usize, w: i32, idx: i32, a: f32, b: f32): i32 {
  const px = <f32>load<i32>(PATTERN + (<usize>(idx * 2) << 2));
  const py = <f32>load<i32>(PATTERN + (<usize>(idx * 2 + 1) << 2));
  const ix = <i32>nearest<f32>(px * a - py * b);
  const iy = <i32>nearest<f32>(px * b + py * a);
  return <i32>load<u8>(center + iy * w + ix);
}

/**
 * For each descriptor of `a`, the nearest and second nearest in `b` by
 * Hamming distance: out[i] = (index, d1, d2) as i32; index −1 and 256 when
 * `b` is too small.
 */
export function knn2(a: usize, na: i32, b: usize, nb: i32, out: usize): void {
  for (let i = 0; i < na; i++) {
    const pa = a + <usize>(i * 32);
    const a0 = load<u64>(pa);
    const a1 = load<u64>(pa + 8);
    const a2 = load<u64>(pa + 16);
    const a3 = load<u64>(pa + 24);
    let best = -1;
    let d1 = 257;
    let d2 = 257;
    for (let j = 0; j < nb; j++) {
      const pb = b + <usize>(j * 32);
      const d = <i32>(popcnt<u64>(a0 ^ load<u64>(pb)) + popcnt<u64>(a1 ^ load<u64>(pb + 8)) + popcnt<u64>(a2 ^ load<u64>(pb + 16)) + popcnt<u64>(a3 ^ load<u64>(pb + 24)));
      if (d < d1) {
        d2 = d1;
        d1 = d;
        best = j;
      } else if (d < d2) d2 = d;
    }
    const o = out + <usize>(i * 12);
    store<i32>(o, best);
    store<i32>(o + 4, d1);
    store<i32>(o + 8, d2);
  }
}
