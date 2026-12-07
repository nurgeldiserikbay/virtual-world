/**
 * ORB features and matching on our own WebAssembly module (assembly/orb.ts,
 * ~12 KB) instead of OpenCV (13 MB). The steps follow OpenCV's ORB with its
 * defaults (scale 1.2, 8 levels, edge 31, patch 31, FAST 20, Harris score):
 * this file lays out memory and picks the best corners per level, the module
 * does the pixel work.
 */

export interface OrbExports {
  memory: WebAssembly.Memory;
  heapBase(): number;
  equalize(src: number, dst: number, n: number): void;
  resize(src: number, sw: number, sh: number, dst: number, dw: number, dh: number, cols: number): void;
  fast(img: number, w: number, h: number, threshold: number, border: number, scores: number, ofs: number, outX: number, outY: number, outS: number, max: number): number;
  harris(img: number, w: number, xs: number, ys: number, n: number, out: number): void;
  angles(img: number, w: number, xs: number, ys: number, n: number, umax: number, out: number): void;
  blur7(src: number, dst: number, tmp: number, w: number, h: number): void;
  brief(img: number, w: number, xs: number, ys: number, angs: number, n: number, out: number): void;
  knn2(a: number, na: number, b: number, nb: number, out: number): void;
}

export interface OrbFeatures {
  /** Corner positions in the picture's pixels: x0, y0, x1, y1… */
  pts: Float32Array;
  /** 32 bytes per corner. */
  desc: Uint8Array;
}

/** Nearest and second nearest by Hamming distance, per query descriptor. */
export interface Knn {
  idx: Int32Array;
  d1: Int32Array;
  d2: Int32Array;
}

const SCALE = 1.2;
const LEVELS = 8;
const EDGE = 31;
const FAST_T = 20;
const HALF_PATCH = 15;

/** Rows of the circular patch for the orientation (OpenCV's u_max for patch 31). */
function umax(): Int32Array {
  const half = HALF_PATCH;
  const u = new Int32Array(half + 2);
  const vmax = Math.floor((half * Math.SQRT2) / 2 + 1);
  const vmin = Math.ceil((half * Math.SQRT2) / 2);
  for (let v = 0; v <= vmax; v++) u[v] = Math.round(Math.sqrt(half * half - v * v));
  for (let v = half, v0 = 0; v >= vmin; v--) {
    while (u[v0] === u[v0 + 1]) v0++;
    u[v] = v0;
    v0++;
  }
  return u;
}

/** OpenCV retainBest: the n best, plus any tied with the n-th. */
function retainBest(idx: number[], score: (i: number) => number, n: number): number[] {
  if (n <= 0) return [];
  if (idx.length <= n) return idx;
  const sorted = idx.slice().sort((a, b) => score(b) - score(a));
  const cut = score(sorted[n - 1]!);
  let end = n;
  while (end < sorted.length && score(sorted[end]!) >= cut) end++;
  return sorted.slice(0, end);
}

export class OrbKit {
  private readonly umax = umax();

  private constructor(private readonly x: OrbExports) {}

  static async fromBytes(bytes: BufferSource): Promise<OrbKit> {
    const { instance } = await WebAssembly.instantiate(bytes, {
      env: {
        abort: () => {
          throw new Error('orb.wasm aborted');
        },
      },
    });
    return new OrbKit(instance.exports as unknown as OrbExports);
  }

  static async fromUrl(url: string): Promise<OrbKit> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`orb.wasm: HTTP ${res.status}`);
    return OrbKit.fromBytes(await res.arrayBuffer());
  }

  /** Lays buffers out one after another from the heap start (1 KB kept for the module's own scratch). */
  private layout(sizes: number[]): number[] {
    let at = (this.x.heapBase() + 1024 + 15) & ~15;
    const out = sizes.map((s) => {
      const p = at;
      at = (at + s + 15) & ~15;
      return p;
    });
    const need = at - this.x.memory.buffer.byteLength;
    if (need > 0) this.x.memory.grow(Math.ceil(need / 65536));
    return out;
  }

  private get u8(): Uint8Array {
    return new Uint8Array(this.x.memory.buffer);
  }

  /** Spreads up to `n` corners over the levels like OpenCV: more on the fine levels. */
  private static perLevel(n: number): number[] {
    const factor = 1 / SCALE;
    let desired = (n * (1 - factor)) / (1 - Math.pow(factor, LEVELS));
    const out: number[] = [];
    let sum = 0;
    for (let l = 0; l < LEVELS - 1; l++) {
      const k = Math.round(desired);
      out.push(k);
      sum += k;
      desired *= factor;
    }
    out.push(Math.max(n - sum, 0));
    return out;
  }

  /** ORB corners and descriptors of a gray picture (evened out first, like the engine always did). */
  detect(gray: Uint8Array, w: number, h: number, nfeatures: number): OrbFeatures {
    const x = this.x;
    const sizes: { w: number; h: number; s: number }[] = [];
    for (let l = 0; l < LEVELS; l++) {
      const s = Math.pow(SCALE, l);
      sizes.push({ w: Math.round(w / s), h: Math.round(h / s), s });
    }
    const n0 = w * h;
    const MAXC = Math.max(1024, n0 >> 3);
    // Per level: picture, blurred picture. Shared: scores, f32 tmp, scratch, corner lists, umax.
    const ptrs = this.layout([
      ...sizes.flatMap((z) => [z.w * z.h, z.w * z.h]),
      n0 * 4, // scores
      n0 * 4, // blur tmp
      256, // FAST scratch
      MAXC * 4,
      MAXC * 4,
      MAXC * 4, // fast x, y, score
      MAXC * 4, // harris
      this.umax.length * 4,
    ]);
    const img = (l: number) => ptrs[l * 2]!;
    const blurred = (l: number) => ptrs[l * 2 + 1]!;
    let p = LEVELS * 2;
    const scores = ptrs[p++]!;
    const tmp = ptrs[p++]!;
    const scratch = ptrs[p++]!;
    const fx = ptrs[p++]!;
    const fy = ptrs[p++]!;
    const fs = ptrs[p++]!;
    const hr = ptrs[p++]!;
    const um = ptrs[p++]!;

    this.u8.set(gray.subarray(0, n0), img(0));
    x.equalize(img(0), img(0), n0);
    // The score buffer is free until FAST: it holds the resize's column table meanwhile.
    for (let l = 1; l < LEVELS; l++) x.resize(img(l - 1), sizes[l - 1]!.w, sizes[l - 1]!.h, img(l), sizes[l]!.w, sizes[l]!.h, scores);
    new Int32Array(x.memory.buffer, um, this.umax.length).set(this.umax);

    const want = OrbKit.perLevel(nfeatures);
    const kept: { l: number; xs: Int32Array; ys: Int32Array }[] = [];
    let total = 0;
    for (let l = 0; l < LEVELS; l++) {
      const z = sizes[l]!;
      if (want[l]! <= 0 || z.w <= 2 * EDGE || z.h <= 2 * EDGE) continue;
      const n = x.fast(img(l), z.w, z.h, FAST_T, EDGE, scores, scratch, fx, fy, fs, MAXC);
      if (!n) continue;
      const mem = x.memory.buffer;
      const cx = new Int32Array(mem, fx, n).slice();
      const cy = new Int32Array(mem, fy, n).slice();
      const cs = new Int32Array(mem, fs, n).slice();
      // FAST finds plenty of weak corners: keep twice as many, then rank by Harris.
      let idx = retainBest(
        Array.from({ length: n }, (_, i) => i),
        (i) => cs[i]!,
        2 * want[l]!,
      );
      new Int32Array(x.memory.buffer, fx, idx.length).set(idx.map((i) => cx[i]!));
      new Int32Array(x.memory.buffer, fy, idx.length).set(idx.map((i) => cy[i]!));
      x.harris(img(l), z.w, fx, fy, idx.length, hr);
      const hs = new Float32Array(x.memory.buffer, hr, idx.length).slice();
      const order = retainBest(
        idx.map((_, k) => k),
        (k) => hs[k]!,
        want[l]!,
      );
      idx = order.map((k) => idx[k]!);
      kept.push({ l, xs: Int32Array.from(idx, (i) => cx[i]!), ys: Int32Array.from(idx, (i) => cy[i]!) });
      total += idx.length;
    }

    const pts = new Float32Array(total * 2);
    const desc = new Uint8Array(total * 32);
    if (!total) return { pts, desc };
    // Corner lists, angles and descriptors for the busiest level fit in the FAST buffers.
    const [ax, ay, aa, ad] = this.layoutAfter(ptrs[ptrs.length - 1]! + this.umax.length * 4, [MAXC * 4, MAXC * 4, MAXC * 4, MAXC * 32]);
    let at = 0;
    for (const k of kept) {
      const z = sizes[k.l]!;
      const n = k.xs.length;
      new Int32Array(x.memory.buffer, ax!, n).set(k.xs);
      new Int32Array(x.memory.buffer, ay!, n).set(k.ys);
      x.angles(img(k.l), z.w, ax!, ay!, n, um, aa!);
      x.blur7(img(k.l), blurred(k.l), tmp, z.w, z.h);
      x.brief(blurred(k.l), z.w, ax!, ay!, aa!, n, ad!);
      desc.set(new Uint8Array(x.memory.buffer, ad!, n * 32), at * 32);
      for (let i = 0; i < n; i++) {
        pts[(at + i) * 2] = k.xs[i]! * z.s;
        pts[(at + i) * 2 + 1] = k.ys[i]! * z.s;
      }
      at += n;
    }
    return { pts, desc };
  }

  /** Nearest two of `b` for every descriptor of `a`. */
  knn(a: Uint8Array, b: Uint8Array): Knn {
    const na = a.length / 32;
    const nb = b.length / 32;
    const [pa, pb, po] = this.layout([a.length, b.length, na * 12]);
    const u8 = this.u8;
    u8.set(a, pa!);
    u8.set(b, pb!);
    this.x.knn2(pa!, na, pb!, nb, po!);
    const out = new Int32Array(this.x.memory.buffer, po!, na * 3);
    const idx = new Int32Array(na);
    const d1 = new Int32Array(na);
    const d2 = new Int32Array(na);
    for (let i = 0; i < na; i++) {
      idx[i] = out[i * 3]!;
      d1[i] = out[i * 3 + 1]!;
      d2[i] = out[i * 3 + 2]!;
    }
    return { idx, d1, d2 };
  }

  private layoutAfter(start: number, sizes: number[]): number[] {
    let at = (start + 15) & ~15;
    const out = sizes.map((s) => {
      const p = at;
      at = (at + s + 15) & ~15;
      return p;
    });
    const need = at - this.x.memory.buffer.byteLength;
    if (need > 0) this.x.memory.grow(Math.ceil(need / 65536));
    return out;
  }
}
