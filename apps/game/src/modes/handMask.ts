/**
 * From a "person here" mask to what should hide the decorations: the player's
 * own hand (or a pet, a child leaning in) close to the camera. People further
 * away are left to the depth map, which handles them well enough at a
 * distance; up close the mask's sharp edges are what makes a hand look right.
 */

/** A blob of the mask: one hand, one person. */
export interface Blob {
  /** Cells of the blob (index y * w + x). */
  cells: number[];
  /** Touches the bottom, left or right edge: hands come into the picture from there. */
  fromEdge: boolean;
  /** A few cells spread over the blob, for reading its depth. */
  probes: number[];
}

/** Blobs smaller than this share of the picture are noise. */
const MIN_SHARE = 0.004;
const PROBES = 20;
/** Nearer than this a blob counts as "in front of the decorations" (a hand, someone leaning in). */
export const NEAR_M = 1.3;
/** Without depth, a hand is assumed this far: arm's length, nearer than anything the player decorates. */
export const HAND_GUESS_M = 0.45;

/** Connected blobs of `mask` (1 = foreground), 4-neighbour, largest first. */
export function blobsOf(mask: Uint8Array, w: number, h: number): Blob[] {
  const seen = new Uint8Array(mask.length);
  const out: Blob[] = [];
  const stack: number[] = [];
  const min = Math.max(4, Math.round(w * h * MIN_SHARE));
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const cells: number[] = [];
    let fromEdge = false;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      cells.push(i);
      const x = i % w;
      const y = (i - x) / w;
      if (y === h - 1 || x === 0 || x === w - 1) fromEdge = true;
      if (x > 0 && mask[i - 1] && !seen[i - 1]) (seen[i - 1] = 1), stack.push(i - 1);
      if (x < w - 1 && mask[i + 1] && !seen[i + 1]) (seen[i + 1] = 1), stack.push(i + 1);
      if (y > 0 && mask[i - w] && !seen[i - w]) (seen[i - w] = 1), stack.push(i - w);
      if (y < h - 1 && mask[i + w] && !seen[i + w]) (seen[i + w] = 1), stack.push(i + w);
    }
    if (cells.length < min) continue;
    const step = Math.max(1, Math.floor(cells.length / PROBES));
    const probes: number[] = [];
    for (let k = Math.floor(step / 2); k < cells.length && probes.length < PROBES; k += step) probes.push(cells[k]!);
    out.push({ cells, fromEdge, probes });
  }
  return out.sort((a, b) => b.cells.length - a.cells.length);
}

export function median(v: number[]): number {
  if (!v.length) return NaN;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

/**
 * Which blobs hide the decorations, and how far away the hiding surface is.
 * `depths[i]` is blob i's median depth in metres, or NaN where unknown; with
 * no depth at all (`depths` null) only blobs coming in from the edges count.
 */
export function occluders(blobs: Blob[], depths: number[] | null): { keep: Blob[]; distance: number } {
  if (!depths) {
    const keep = blobs.filter((b) => b.fromEdge);
    return { keep, distance: HAND_GUESS_M };
  }
  const keep: Blob[] = [];
  let far = 0;
  blobs.forEach((b, i) => {
    const d = depths[i]!;
    // Depth unknown for this blob: trust it only if it comes in from the edge, like a hand.
    if (Number.isNaN(d)) {
      if (b.fromEdge) {
        keep.push(b);
        far = Math.max(far, HAND_GUESS_M);
      }
      return;
    }
    if (d > 0.08 && d < NEAR_M) {
      keep.push(b);
      far = Math.max(far, d);
    }
  });
  return { keep, distance: far || HAND_GUESS_M };
}

/** The mask to draw: kept blobs as 255, grown by one cell so edges don't let the decoration through. */
export function paint(keep: Blob[], w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (const b of keep) {
    for (const i of b.cells) {
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w) out[yy * w + xx] = 255;
        }
      }
    }
  }
  return out;
}
