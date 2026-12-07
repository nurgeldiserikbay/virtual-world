/**
 * A place print: what the camera saw of a spot, without the picture. It keeps
 * only the feature spots (where in the picture) and their ORB descriptors (32
 * bytes of "what it looks like"), plus where the camera stood in the space's
 * frame. A face, a car number or a room can't be drawn back from it, so prints
 * of public places can be given to anyone passing by; and the phone that finds
 * the tree no longer has to download photos and pick features out of them.
 *
 * Layout: "VWP1", u16 header length, JSON header, zero padding to 4 bytes,
 * Float32 spots (x, y) × n, Uint8 descriptors 32 × n. Little endian.
 */
import type { CamPose, Intrinsics } from './relocMath';

export const PRINT_MAGIC = 'VWP1';
export const DESC_BYTES = 32;
/** Biggest print the server keeps (1000 spots ≈ 40 KB). */
export const MAX_PRINT_BYTES = 64 * 1024;

export interface PlacePrint {
  /** Camera pose in the space's frame when the spots were seen. */
  pose: CamPose;
  k: Intrinsics;
  /** Picture size the spots are measured in. */
  w: number;
  h: number;
  /** Spot positions in pixels: x0, y0, x1, y1… */
  pts: Float32Array;
  /** ORB descriptors, DESC_BYTES per spot. */
  desc: Uint8Array;
  /** When it was seen (ISO): day and night look different. */
  at: string;
  /** How bright it was, 0..1, when known. */
  light?: number;
}

interface Header {
  pose: CamPose;
  k: Intrinsics;
  w: number;
  h: number;
  n: number;
  at: string;
  light?: number;
}

export function encodePrint(p: PlacePrint): Uint8Array {
  const n = p.pts.length / 2;
  if (p.desc.length !== n * DESC_BYTES) throw new Error('descriptors do not match the spots');
  const header: Header = { pose: p.pose, k: p.k, w: p.w, h: p.h, n, at: p.at, ...(p.light !== undefined ? { light: p.light } : {}) };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const start = align4(6 + json.length);
  const out = new Uint8Array(start + n * 8 + n * DESC_BYTES);
  out.set(new TextEncoder().encode(PRINT_MAGIC), 0);
  new DataView(out.buffer).setUint16(4, json.length, true);
  out.set(json, 6);
  const f = new Float32Array(n * 2);
  f.set(p.pts);
  out.set(new Uint8Array(f.buffer), start);
  out.set(p.desc, start + n * 8);
  return out;
}

export function decodePrint(bytes: Uint8Array): PlacePrint {
  if (bytes.length < 6 || new TextDecoder().decode(bytes.subarray(0, 4)) !== PRINT_MAGIC) throw new Error('not a place print');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = dv.getUint16(4, true);
  const h = JSON.parse(new TextDecoder().decode(bytes.subarray(6, 6 + len))) as Header;
  const n = h.n;
  const start = align4(6 + len);
  if (!Number.isInteger(n) || n < 0 || bytes.length !== start + n * 8 + n * DESC_BYTES) throw new Error('broken place print');
  // Copies: the spots must be 4-byte aligned, and the caller may hand the buffers to a worker.
  const pts = new Float32Array(bytes.slice(start, start + n * 8).buffer);
  const desc = bytes.slice(start + n * 8, start + n * 8 + n * DESC_BYTES);
  return { pose: h.pose, k: h.k, w: h.w, h: h.h, pts, desc, at: h.at, ...(h.light !== undefined ? { light: h.light } : {}) };
}

const align4 = (x: number) => (x + 3) & ~3;
