import { describe, expect, it } from 'vitest';
import { fromMap, MarkerAnchors, toMap } from '../src/modes/markerAnchors';

function memory(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), dump: () => [...m.values()].join() };
}
const marker = { id: 0, sizeM: 0.15 };

describe('where a space stands beside the marker', () => {
  it('is stored in the platform\'s right-handed frame, not in the engine\'s', () => {
    const m = toMap({ x: 1, z: 2, yaw: 0.5 });
    expect(m.t[0]).toBeCloseTo(1);
    expect(m.t[1]).toBeCloseTo(0);
    expect(m.t[2]).toBeCloseTo(-2);
    const back = fromMap(m);
    expect(back.x).toBeCloseTo(1);
    expect(back.z).toBeCloseTo(2);
    expect(Math.cos(back.yaw - 0.5)).toBeCloseTo(1);
  });

  it('comes back per space and per marker', () => {
    const s = memory();
    new MarkerAnchors(marker, s).save('a', { x: 0.8, z: -1.1, yaw: -2 });
    const a = new MarkerAnchors(marker, s).load('a')!;
    expect(a.x).toBeCloseTo(0.8);
    expect(a.z).toBeCloseTo(-1.1);
    expect(Math.cos(a.yaw + 2)).toBeCloseTo(1);
    expect(new MarkerAnchors(marker, s).load('b')).toBeNull();
    expect(new MarkerAnchors({ id: 7, sizeM: 0.18 }, s).load('a')).toBeNull();
  });

  it('refuses broken numbers and unknown conventions', () => {
    const s = memory();
    const a = new MarkerAnchors(marker, s);
    a.save('a', { x: NaN, z: 0, yaw: 0 });
    expect(a.load('a')).toBeNull();
    a.save('a', { x: 1, z: 0, yaw: 0 });
    const other = memory({ 'vw.armap.anchors.v1': s.dump().replace('local-rh-y-up/v1', 'local-rh-y-up/v9') });
    expect(new MarkerAnchors(marker, other).load('a')).toBeNull();
    expect(new MarkerAnchors(marker, memory({ 'vw.armap.anchors.v1': 'not json' })).load('a')).toBeNull();
  });

  it('works without storage and keeps only the newest forty', () => {
    expect(() => new MarkerAnchors(marker, null).save('a', { x: 1, z: 1, yaw: 0 })).not.toThrow();
    const s = memory();
    const a = new MarkerAnchors(marker, s);
    for (let i = 0; i < 45; i++) a.save(`s${i}`, { x: i, z: 0, yaw: 0 }, i);
    expect(a.load('s4')).toBeNull();
    expect(a.load('s5')!.x).toBeCloseTo(5);
  });
});
