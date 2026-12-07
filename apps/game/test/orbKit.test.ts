import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OrbKit } from '../src/room/orbKit';
import { photoIntrinsics } from '../src/room/relocMath';
import { H, loadCv, quat, render, W } from './scene';

/**
 * Our ORB (orb.wasm) against OpenCV's on the same picture: the same corners
 * and nearly the same descriptors, so prints made by either match each other.
 */
describe('ORB in our own WebAssembly', () => {
  it('finds the corners OpenCV finds, with matching descriptors', { timeout: 120_000 }, async () => {
    const kit = await OrbKit.fromBytes(readFileSync(new URL('../src/room/orb.wasm', import.meta.url)));
    const k = photoIntrinsics(W, H, 1.0);
    const gray = render({ pos: [0.3, 1.4, -0.6], rot: quat(0.2, 0.05) }, k);
    const ours = kit.detect(gray, W, H, 900);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cv: any = await loadCv();
    const m = new cv.Mat(H, W, cv.CV_8UC1);
    m.data.set(gray);
    cv.equalizeHist(m, m);
    const orb = new cv.ORB(900);
    const kps = new cv.KeyPointVector();
    const desc = new cv.Mat();
    const none = new cv.Mat();
    orb.detectAndCompute(m, none, kps, desc);
    const theirs: { x: number; y: number; d: Uint8Array }[] = [];
    for (let i = 0; i < kps.size(); i++) theirs.push({ x: kps.get(i).pt.x, y: kps.get(i).pt.y, d: desc.data.slice(i * 32, i * 32 + 32) });
    [m, orb, kps, desc, none].forEach((x) => x.delete());

    const n = ours.pts.length / 2;
    expect(n).toBeGreaterThan(theirs.length * 0.8);
    expect(n).toBeLessThan(theirs.length * 1.25);
    // Same corner (within a pixel at their scale) and how far the descriptors are.
    let same = 0;
    let closeDesc = 0;
    for (const t of theirs) {
      let best = -1;
      let bestD = 2.5;
      for (let i = 0; i < n; i++) {
        const d = Math.hypot(ours.pts[i * 2]! - t.x, ours.pts[i * 2 + 1]! - t.y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      if (best < 0) continue;
      same++;
      let ham = 0;
      for (let b = 0; b < 32; b++) {
        let v = ours.desc[best * 32 + b]! ^ t.d[b]!;
        while (v) {
          ham += v & 1;
          v >>= 1;
        }
      }
      if (ham <= 40) closeDesc++;
    }
    console.log(`ours ${n}, OpenCV ${theirs.length}, same corners ${same}, close descriptors ${closeDesc}`);
    expect(same / theirs.length).toBeGreaterThan(0.9);
    expect(closeDesc / same).toBeGreaterThan(0.9);
  });

  it('matches by Hamming distance', async () => {
    const kit = await OrbKit.fromBytes(readFileSync(new URL('../src/room/orb.wasm', import.meta.url)));
    const a = new Uint8Array(64);
    const b = new Uint8Array(96);
    a.fill(0xff, 0, 32); // all ones
    b.fill(0xff, 32, 64); // b1 = all ones
    b.fill(0x0f, 64, 96); // b2 = half
    const r = kit.knn(a, b);
    expect(Array.from(r.idx)).toEqual([1, 0]);
    expect(Array.from(r.d1)).toEqual([0, 0]);
    expect(Array.from(r.d2)).toEqual([128, 128]);
  });
});

describe('orb.wasm in the repository', () => {
  it('is built from assembly/orb.ts as it stands (run `pnpm build:wasm` after changing it)', { timeout: 60_000 }, async () => {
    const asc = await import('assemblyscript/asc');
    let out: Uint8Array | null = null;
    const { error, stderr } = await asc.main(['assembly/orb.ts', '-o', 'orb.wasm', '-O3', '--runtime', 'stub', '--noAssert', '--initialMemory', '1'], {
      writeFile: (name: string, contents: string | Uint8Array) => {
        if (name.endsWith('.wasm') && typeof contents !== 'string') out = contents;
      },
    });
    expect(error, String(stderr)).toBeNull();
    expect(Buffer.from(out!).equals(readFileSync(new URL('../src/room/orb.wasm', import.meta.url)))).toBe(true);
  });
});
