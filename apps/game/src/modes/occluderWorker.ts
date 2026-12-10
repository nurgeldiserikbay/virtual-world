/// <reference lib="webworker" />
/**
 * Marks people (hands) and pets in small camera frames, off the main thread,
 * so the AR view never stutters while the network runs.
 */
import { ImageSegmenter } from '@mediapipe/tasks-vision';

export type ToOccluder = { type: 'init'; base: string; models: string[] } | { type: 'frame'; w: number; h: number; data: ArrayBuffer };
export type FromOccluder = { type: 'ready'; ok: boolean } | { type: 'mask'; w: number; h: number; data: ArrayBuffer } | { type: 'none' };

/** What hides the decorations. Furniture is left to the depth map. */
const FOREGROUND = new Set(['person', 'cat', 'dog']);

const ctx = self as unknown as DedicatedWorkerGlobalScope;

// In a module worker (the dev server's) MediaPipe can't importScripts its
// loader and imports it instead, but the loader is a plain script whose
// globals a module import would hide. Run it as a script: fetched, then
// evaluated in the worker's global scope.
(ctx as unknown as { import?: (url: string) => Promise<void> }).import = async (url: string) => {
  const code = await (await fetch(url)).text();
  (0, eval)(code);
};
const post = (m: FromOccluder, t: Transferable[] = []) => ctx.postMessage(m, t);
let seg: ImageSegmenter | null = null;
let isFg: boolean[] = [];

/** The first model source that loads (our own copy, then Google's). */
async function createAny(base: string, models: string[]): Promise<ImageSegmenter> {
  let last: unknown = new Error('no model');
  for (const m of models) {
    try {
      return await create(base, m);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

async function create(base: string, model: string): Promise<ImageSegmenter> {
  // The same files the print cleaner uses (scripts/copy-xr.mjs puts them under /seg/<version>/).
  const fileset = { wasmLoaderPath: `${base}vision_wasm_internal.js`, wasmBinaryPath: `${base}vision_wasm_internal.wasm` };
  try {
    return await ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: model, delegate: 'GPU' },
      canvas: new OffscreenCanvas(1, 1),
      runningMode: 'IMAGE',
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    });
  } catch {
    // No WebGL in workers on this phone: the CPU is slower but still off the main thread.
    return ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: model, delegate: 'CPU' },
      runningMode: 'IMAGE',
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    });
  }
}

ctx.onmessage = async (e: MessageEvent<ToOccluder>) => {
  const m = e.data;
  if (m.type === 'init') {
    try {
      seg = await createAny(m.base, m.models);
      const labels = seg.getLabels().map((l) => l.toLowerCase());
      // A model without these labels (a selfie or hand model): anything but background counts.
      isFg = labels.some((l) => FOREGROUND.has(l)) ? labels.map((l) => FOREGROUND.has(l)) : labels.map((_, i) => i !== 0);
      post({ type: 'ready', ok: true });
    } catch {
      post({ type: 'ready', ok: false });
    }
    return;
  }
  if (!seg) return post({ type: 'none' });
  try {
    const img = new ImageData(new Uint8ClampedArray(m.data), m.w, m.h);
    const r = seg.segment(img);
    try {
      const cm = r.categoryMask;
      if (!cm) return post({ type: 'none' });
      const cats = cm.getAsUint8Array();
      const out = new Uint8Array(cm.width * cm.height);
      for (let i = 0; i < out.length; i++) out[i] = isFg[cats[i]!] || (isFg.length === 0 && cats[i]! > 0) ? 1 : 0;
      post({ type: 'mask', w: cm.width, h: cm.height, data: out.buffer }, [out.buffer]);
    } finally {
      r.close();
    }
  } catch {
    post({ type: 'none' });
  }
};
