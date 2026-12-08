import { describe, expect, it } from 'vitest';
import { compose, invert, linkKey, posesAgree, relative, trustedLink, type Pose } from '../src/index.js';

const close = (p: Pose, q: Pose) => {
  expect(p.x).toBeCloseTo(q.x, 6);
  expect(p.y).toBeCloseTo(q.y, 6);
  expect(p.z).toBeCloseTo(q.z, 6);
  expect(Math.atan2(Math.sin(p.yaw - q.yaw), Math.cos(p.yaw - q.yaw))).toBeCloseTo(0, 6);
};

describe('links between trees', () => {
  const a: Pose = { x: 2, y: 0.1, z: -3, yaw: 0.7 };
  const b: Pose = { x: -1.5, y: 0, z: 4, yaw: -2.1 };

  it('relative and compose undo each other', () => {
    close(compose(a, relative(a, b)), b);
    close(compose(a, invert(a)), { x: 0, y: 0, z: 0, yaw: 0 });
  });

  it('finding one tree puts the linked one exactly where it was seen, in any session frame', () => {
    const link = relative(a, b);
    // Another day the phone's frame is turned and shifted: both trees move together.
    const day2: Pose = { x: 10, y: -0.2, z: 7, yaw: 2.4 };
    const a2 = compose(day2, a);
    close(compose(a2, link), compose(day2, b));
  });

  it('is stored one way round whichever tree came first', () => {
    const one = linkKey('s1', 's2', relative(a, b));
    const two = linkKey('s2', 's1', relative(b, a));
    expect([one.a, one.b]).toEqual(['s1', 's2']);
    close(one.pose, two.pose);
  });

  it('is trusted only once two observers agree', () => {
    const p = relative(a, b);
    const near = { ...p, x: p.x + 0.05, yaw: p.yaw + 0.02 };
    const wrong = { ...p, x: p.x + 1.5 };
    expect(trustedLink([{ observer: 'u1', pose: p }])).toBe(null);
    // The same player twice is not two observers.
    expect(trustedLink([{ observer: 'u1', pose: p }, { observer: 'u1', pose: near }])).toBe(null);
    // Two players who disagree: not trusted.
    expect(trustedLink([{ observer: 'u1', pose: p }, { observer: 'u2', pose: wrong }])).toBe(null);
    const t = trustedLink([{ observer: 'u1', pose: p }, { observer: 'u2', pose: near }, { observer: 'u3', pose: wrong }])!;
    expect(posesAgree(t, p)).toBe(true);
    expect(t.x).toBeCloseTo(p.x + 0.025, 6);
  });
});
