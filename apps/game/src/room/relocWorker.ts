/// <reference lib="webworker" />
/**
 * Finds where the space is from the saved room photos, off the main thread.
 * OpenCV is loaded here only when a room has photos.
 */
import { RelocEngine, type LiveFrame, type PhotoIn } from './relocEngine';
import type { V3 } from './relocMath';

export type { PhotoIn } from './relocEngine';

export type ToWorker = { type: 'init'; cvUrl: string; photos: PhotoIn[] } | ({ type: 'frame' } & LiveFrame);

export type FromWorker =
  | { type: 'ready'; features: number }
  | { type: 'fail'; reason: string }
  | { type: 'busy'; spots: number }
  | { type: 'fix'; pos: V3; yaw: number; inliers: number; err: number; photo: number };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: FromWorker) => ctx.postMessage(m);
let engine: RelocEngine | null = null;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function loadCv(url: string): Promise<any> {
  const g = self as unknown as { cv?: any };
  try {
    (self as unknown as { importScripts: (u: string) => void }).importScripts(url);
  } catch {
    // A module worker (dev server) can't importScripts: run the script text globally.
    const code = await (await fetch(url)).text();
    (0, eval)(code);
  }
  let c = g.cv;
  if (c instanceof Promise) c = await c;
  if (!c?.Mat) await new Promise<void>((r) => (c.onRuntimeInitialized = () => r()));
  return c;
}

ctx.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      engine = new RelocEngine(await loadCv(m.cvUrl), m.photos);
      post({ type: 'ready', features: engine.featureCount });
    } else if (m.type === 'frame' && engine) {
      const r = engine.addFrame(m);
      if (r.fix) post({ type: 'fix', pos: r.fix.pos, yaw: r.fix.yaw, inliers: r.fix.inliers, err: r.fix.err, photo: r.fix.photo });
      // Also tells the main thread it may send the next frame.
      post({ type: 'busy', spots: r.spots });
    }
  } catch (err) {
    post({ type: 'fail', reason: String((err as Error)?.message ?? err) });
  }
};
