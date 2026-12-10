/**
 * People, cars and animals don't belong in a place print: they are gone the
 * next time someone looks, and a print full of them finds nothing (or finds
 * the wrong spot). Before a print is kept, a small neural network marks what
 * in the picture is a person, a vehicle or an animal, and the spots on them
 * are dropped.
 *
 * It runs only when a print is about to be kept (a few times per visit), never
 * on every frame. The library (MediaPipe Tasks Vision, ~4 MB compressed) is
 * served from this site under /seg/ and loaded on first use; the model
 * (DeepLab v3, 2.7 MB, Apache-2.0) from VITE_SEG_MODEL_URL, by default
 * Google's public model storage - only the file is fetched, nothing of the
 * player is sent. With data saving on, on a slow connection, or if anything
 * fails, prints are kept as they are (as before this existed).
 */

import { metrics } from '../metrics';

/** Classes of the model (PASCAL VOC) that move about. Furniture stays: it is part of a room. */
export const MOVER_LABELS = new Set(['person', 'car', 'bus', 'bicycle', 'motorbike', 'cat', 'dog', 'horse', 'cow', 'sheep', 'bird', 'train', 'boat', 'aeroplane']);

/** Which cells of a picture show something that moves: 1 = mover. Row by row, `w` × `h`. */
export interface MoverMask {
  w: number;
  h: number;
  data: Uint8Array;
}

/** What a print needs for stripping: spots in pixels of a `w` × `h` picture, 32-byte descriptors. */
export interface Spots {
  w: number;
  h: number;
  pts: Float32Array;
  desc: Uint8Array;
}

const DESC = 32;
/** Edges of people blur into the background: the mask is grown by this many of its cells. */
const GROW = 2;
/** Must match the installed @mediapipe/tasks-vision (scripts/copy-xr.mjs copies it to /seg/<version>/). */
export const SEG_VERSION = '1.3.0';
export const DEFAULT_SEG_MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/deeplab_v3/float32/1/deeplab_v3.tflite';

/** The copy of DeepLab v3 the build puts on our own site (scripts/copy-xr.mjs). */
export const LOCAL_SEG_MODEL = '/seg/models/deeplab_v3.tflite';

/** The segmentation model to load (VITE_SEG_MODEL_URL, else DeepLab v3 from Google's storage). */
export function segModelUrl(): string {
  return (import.meta.env.VITE_SEG_MODEL_URL as string | undefined) || DEFAULT_SEG_MODEL;
}

/**
 * Where to load the model from, in order: a configured URL, else our own copy
 * and Google's storage as a fallback (when the build couldn't fetch it).
 */
export function segModelUrls(): string[] {
  const configured = import.meta.env.VITE_SEG_MODEL_URL as string | undefined;
  if (configured) return [configured];
  return [new URL(LOCAL_SEG_MODEL, location.href).href, DEFAULT_SEG_MODEL];
}

/**
 * The print without the spots that lie on movers. The mask may have any size:
 * spots are looked up by where they are in the picture, as a fraction.
 */
export function stripMovers<T extends Spots>(p: T, mask: MoverMask, grow = GROW): T & { removed: number } {
  const m = grow > 0 ? dilate(mask, grow) : mask;
  const n = p.pts.length / 2;
  const keep: number[] = [];
  for (let i = 0; i < n; i++) {
    const cx = Math.min(m.w - 1, Math.max(0, Math.floor((p.pts[i * 2]! / p.w) * m.w)));
    const cy = Math.min(m.h - 1, Math.max(0, Math.floor((p.pts[i * 2 + 1]! / p.h) * m.h)));
    if (!m.data[cy * m.w + cx]) keep.push(i);
  }
  const pts = new Float32Array(keep.length * 2);
  const desc = new Uint8Array(keep.length * DESC);
  keep.forEach((i, j) => {
    pts[j * 2] = p.pts[i * 2]!;
    pts[j * 2 + 1] = p.pts[i * 2 + 1]!;
    desc.set(p.desc.subarray(i * DESC, (i + 1) * DESC), j * DESC);
  });
  return { ...p, pts, desc, removed: n - keep.length };
}

/** The mask grown by `r` cells in every direction. */
export function dilate(m: MoverMask, r: number): MoverMask {
  const out = new Uint8Array(m.data.length);
  for (let y = 0; y < m.h; y++) {
    for (let x = 0; x < m.w; x++) {
      if (!m.data[y * m.w + x]) continue;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= m.h) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < m.w) out[yy * m.w + xx] = 1;
        }
      }
    }
  }
  return { w: m.w, h: m.h, data: out };
}

/** The model's category mask turned into a mover mask, given its labels. */
export function moversFromCategories(cats: Uint8Array, w: number, h: number, labels: readonly string[]): MoverMask {
  const isMover = labels.map((l) => MOVER_LABELS.has(l.toLowerCase()));
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = isMover[cats[i]!] ? 1 : 0;
  return { w, h, data };
}

/** Whether downloading the network is fair now: not with data saving on or on a slow connection. */
export function segmentationAllowed(nav: { connection?: { saveData?: boolean; effectiveType?: string } } = navigator as never): boolean {
  const c = nav.connection;
  if (!c) return true;
  if (c.saveData) return false;
  return !c.effectiveType || c.effectiveType === '4g';
}

type Segmenter = {
  segment(image: HTMLCanvasElement | ImageBitmap): { categoryMask?: { width: number; height: number; getAsUint8Array(): Uint8Array }; close(): void };
  getLabels(): string[];
};

let loading: Promise<Segmenter | null> | null = null;

function segmenter(): Promise<Segmenter | null> {
  loading ??= (async () => {
    try {
      const { ImageSegmenter } = await import('@mediapipe/tasks-vision');
      const base = new URL(`/seg/${SEG_VERSION}/`, location.href).href;
      const fileset = { wasmLoaderPath: `${base}vision_wasm_internal.js`, wasmBinaryPath: `${base}vision_wasm_internal.wasm` };
      for (const model of segModelUrls()) {
        try {
          return (await ImageSegmenter.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: model, delegate: 'GPU' },
            runningMode: 'IMAGE',
            outputCategoryMask: true,
            outputConfidenceMasks: false,
          })) as unknown as Segmenter;
        } catch {
          /* next source */
        }
      }
      return null;
    } catch {
      return null;
    }
  })();
  return loading;
}

/** Movers in a picture, or null when the network can't be used now. */
export async function moverMask(image: HTMLCanvasElement | ImageBitmap): Promise<MoverMask | null> {
  if (!segmentationAllowed()) return null;
  const seg = await segmenter();
  if (!seg) return null;
  try {
    const r = seg.segment(image);
    try {
      const m = r.categoryMask;
      return m ? moversFromCategories(m.getAsUint8Array(), m.width, m.height, seg.getLabels()) : null;
    } finally {
      r.close();
    }
  } catch {
    return null;
  }
}

/** A print about to be kept, without people, vehicles and animals (as it is when that can't be checked). */
export async function withoutMovers<T extends Spots>(image: HTMLCanvasElement | ImageBitmap, p: T): Promise<T> {
  const t0 = performance.now();
  const mask = await moverMask(image);
  if (!mask) {
    if (metrics) metrics.segUnavailable++;
    return p;
  }
  const { removed, ...clean } = stripMovers(p, mask);
  metrics?.segmented(removed, performance.now() - t0);
  return clean as unknown as T;
}
