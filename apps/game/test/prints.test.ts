import { describe, expect, it } from 'vitest';
import { decodePrint, encodePrint, DESC_BYTES } from '../src/room/prints';
import { rotate, turnY, worldPoseToLocal, type CamPose, type V3 } from '../src/room/relocMath';

describe('place prints', () => {
  it('keep spots, descriptors and pose through bytes', () => {
    const n = 5;
    const pts = new Float32Array(Array.from({ length: n * 2 }, (_, i) => i * 1.5));
    const desc = new Uint8Array(n * DESC_BYTES).map((_, i) => (i * 7) & 255);
    const p = { pose: { pos: [1, 2, 3] as V3, rot: [0, 0, 0, 1] as [number, number, number, number] }, k: { fx: 500, fy: 500, cx: 320, cy: 240 }, w: 640, h: 480, pts, desc, at: '2026-12-07T10:00:00Z', light: 0.4 };
    const back = decodePrint(encodePrint(p));
    expect(Array.from(back.pts)).toEqual(Array.from(pts));
    expect(Array.from(back.desc)).toEqual(Array.from(desc));
    expect(back.pose).toEqual(p.pose);
    expect(back.light).toBe(0.4);
    expect(back.w).toBe(640);
  });

  it('refuse anything else', () => {
    expect(() => decodePrint(new TextEncoder().encode('hello world'))).toThrow();
    const ok = encodePrint({ pose: { pos: [0, 0, 0], rot: [0, 0, 0, 1] }, k: { fx: 1, fy: 1, cx: 0, cy: 0 }, w: 1, h: 1, pts: new Float32Array(2), desc: new Uint8Array(DESC_BYTES), at: 'x' });
    expect(() => decodePrint(ok.slice(0, ok.length - 1))).toThrow();
  });
});

describe('world pose into the space frame', () => {
  it('undoes where the space stands', () => {
    const fix = { pos: [1.5, -1.2, 0.4] as V3, yaw: 0.8 };
    const local: CamPose = { pos: [0.3, 1.4, -0.6], rot: [0.05, 0.3, -0.02, Math.sqrt(1 - 0.05 ** 2 - 0.3 ** 2 - 0.02 ** 2)] };
    // world = turnY(yaw)·local + pos, for positions and for directions.
    const wp = turnY(fix.yaw, local.pos);
    const h = fix.yaw / 2;
    const qy: [number, number, number, number] = [0, Math.sin(h), 0, Math.cos(h)];
    const [ax, ay, az, aw] = qy;
    const [bx, by, bz, bw] = local.rot;
    const world: CamPose = {
      pos: [wp[0] + fix.pos[0], wp[1] + fix.pos[1], wp[2] + fix.pos[2]],
      rot: [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz],
    };
    const back = worldPoseToLocal(fix, world);
    back.pos.forEach((v, i) => expect(v).toBeCloseTo(local.pos[i]!, 9));
    const d1 = rotate(back.rot, [0.2, -0.1, 1]);
    const d2 = rotate(local.rot, [0.2, -0.1, 1]);
    d1.forEach((v, i) => expect(v).toBeCloseTo(d2[i]!, 9));
    // And the world direction really is the local one turned by yaw.
    const dw = rotate(world.rot, [0.2, -0.1, 1]);
    turnY(fix.yaw, d2).forEach((v, i) => expect(v).toBeCloseTo(dw[i]!, 9));
  });
});

describe('choosing prints to look for', async () => {
  const { choosePrints } = await import('../src/room/printStore');
  const p = (n: number, kind: 'owner' | 'crowd', at: string, light?: number) => ({ n, kind, at, pos: [0, 0, 0] as [number, number, number], v: 'x', ...(light !== undefined ? { light } : {}) });
  const list = [p(0, 'owner', '2026-12-01T12:00:00Z', 0.7), p(1, 'owner', '2026-12-01T12:00:00Z', 0.7), p(100, 'crowd', '2026-12-05T20:00:00Z', 0.1), p(101, 'crowd', '2026-12-06T13:00:00Z', 0.6), p(102, 'crowd', '2026-12-07T21:00:00Z', 0.15)];

  it('at night tries night prints first, newest first', () => {
    expect(choosePrints(list, { dark: true, max: 3 }).map((x) => x.n)).toEqual([102, 100, 0]);
  });

  it('leaves out owner prints whose photos the phone already has', () => {
    expect(choosePrints(list, { skip: new Set([0, 1]), dark: false }).map((x) => x.n)).toEqual([101, 102, 100]);
  });

  it('keeps a third of the places for the owner prints, even at night', () => {
    const night = Array.from({ length: 12 }, (_, i) => p(200 + i, 'crowd', `2026-12-0${(i % 7) + 1}T21:00:00Z`, 0.1));
    const got = choosePrints([...list, ...night], { dark: true, max: 10 });
    expect(got).toHaveLength(10);
    expect(got.filter((x) => x.kind === 'owner').map((x) => x.n).sort()).toEqual([0, 1]);
  });

  it('tries at most two untrusted passer-by prints, after the trusted ones', () => {
    const doubtful = Array.from({ length: 4 }, (_, i) => ({ ...p(300 + i, 'crowd', `2026-12-08T12:0${i}:00Z`, 0.6), trusted: false }));
    const got = choosePrints([...list, ...doubtful], { dark: false, max: 10 });
    const untrusted = got.filter((x) => x.trusted === false).map((x) => x.n);
    // The newest two, and only after every trusted print.
    expect(untrusted).toEqual([303, 302]);
    expect(got.slice(-2).map((x) => x.n)).toEqual([303, 302]);
  });
});

describe('vouching for a passer-by print', async () => {
  const { confirmByAgreement } = await import('../src/room/printStore');
  const { auth } = await import('../src/data/remoteRepo');

  it('confirms the untrusted print only when it agreed with a trusted one', () => {
    const calls: string[] = [];
    const g = globalThis as { fetch: unknown };
    const realFetch = g.fetch;
    g.fetch = (url: string) => {
      calls.push(url);
      return Promise.resolve({ ok: true });
    };
    const stored = auth.storedToken;
    (auth as { storedToken: () => string | null }).storedToken = () => 'tok';
    try {
      expect(confirmByAgreement('s1', { trusted: true }, { trusted: false, n: 104 })).toBe(104);
      expect(confirmByAgreement('s1', { trusted: false, n: 105 }, { trusted: false, n: 106 })).toBeNull();
      expect(confirmByAgreement('s1', { trusted: true }, { trusted: true })).toBeNull();
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain('/spaces/s1/prints/104/confirm');
    } finally {
      g.fetch = realFetch;
      (auth as { storedToken: () => string | null }).storedToken = stored;
    }
  });
});

describe('sharing what a phone saw', async () => {
  const { worthSharing, SHARE_MIN_INLIERS, SHARE_MAX_ERR } = await import('../src/room/printStore');
  const strong = { inliers: SHARE_MIN_INLIERS + 5, err: SHARE_MAX_ERR / 2 };

  it('shares a clear find against the owner prints', () => {
    expect(worthSharing(strong, true)).toBe(true);
  });

  it('never breeds a print from a passer-by print', () => {
    expect(worthSharing(strong, false)).toBe(false);
  });

  it('keeps weak or loose finds to this phone', () => {
    expect(worthSharing({ ...strong, inliers: SHARE_MIN_INLIERS - 1 }, true)).toBe(false);
    expect(worthSharing({ ...strong, err: SHARE_MAX_ERR * 1.5 }, true)).toBe(false);
  });
});
