import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dilate, moversFromCategories, SEG_VERSION, segmentationAllowed, stripMovers, type MoverMask } from '../src/room/movers';

const DESC = 32;
/** A 640 × 480 print with spots at the given pixels; each descriptor filled with its index. */
function print(spots: [number, number][]) {
  const pts = new Float32Array(spots.flat());
  const desc = new Uint8Array(spots.length * DESC).map((_, i) => Math.floor(i / DESC));
  return { w: 640, h: 480, pts, desc, at: 'x' };
}
/** A 4 × 3 mask with movers in the given cells. */
function mask(cells: [number, number][]): MoverMask {
  const data = new Uint8Array(12);
  for (const [x, y] of cells) data[y * 4 + x] = 1;
  return { w: 4, h: 3, data };
}

describe('keeping people and cars out of place prints', () => {
  it('drops the spots on movers and keeps the rest with their own descriptors', () => {
    // Cells are 160 × 160 px. A person stands in cell (1, 1).
    const p = print([[10, 10], [200, 200], [630, 470], [319, 170]]);
    const r = stripMovers(p, mask([[1, 1]]), 0);
    expect(r.removed).toBe(2);
    expect(Array.from(r.pts)).toEqual([10, 10, 630, 470]);
    expect(Array.from(r.desc.subarray(0, DESC))).toEqual(new Array(DESC).fill(0));
    expect(Array.from(r.desc.subarray(DESC))).toEqual(new Array(DESC).fill(2));
    expect(r.at).toBe('x');
  });

  it('a mask of any size lines up with the picture by fraction', () => {
    const big = { w: 640, h: 480, data: new Uint8Array(640 * 480) };
    for (let y = 0; y < 480; y++) for (let x = 320; x < 640; x++) big.data[y * 640 + x] = 1;
    const r = stripMovers(print([[100, 100], [400, 100]]), big, 0);
    expect(Array.from(r.pts)).toEqual([100, 100]);
  });

  it('grows the mask so the blurry edge of a person goes too', () => {
    const g = dilate(mask([[1, 1]]), 1);
    expect(Array.from(g.data)).toEqual([1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0]);
  });

  it('marks people, vehicles and animals as movers; furniture and walls stay', () => {
    const labels = ['background', 'aeroplane', 'bicycle', 'bird', 'boat', 'bottle', 'bus', 'car', 'cat', 'chair', 'cow', 'diningtable', 'dog', 'horse', 'motorbike', 'person', 'pottedplant', 'sheep', 'sofa', 'train', 'tv'];
    const cats = new Uint8Array(labels.length).map((_, i) => i);
    const m = moversFromCategories(cats, labels.length, 1, labels);
    const movers = labels.filter((_, i) => m.data[i]);
    expect(movers).toEqual(['aeroplane', 'bicycle', 'bird', 'boat', 'bus', 'car', 'cat', 'cow', 'dog', 'horse', 'motorbike', 'person', 'sheep', 'train']);
  });

  it('does not download the network with data saving on or on a slow connection', () => {
    expect(segmentationAllowed({})).toBe(true);
    expect(segmentationAllowed({ connection: { effectiveType: '4g' } })).toBe(true);
    expect(segmentationAllowed({ connection: { saveData: true, effectiveType: '4g' } })).toBe(false);
    expect(segmentationAllowed({ connection: { effectiveType: '3g' } })).toBe(false);
  });

  it('loads the library version that is installed', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(pkg.dependencies['@mediapipe/tasks-vision']).toContain(SEG_VERSION);
  });
});
