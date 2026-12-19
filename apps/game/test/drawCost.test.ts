import { describe, expect, it } from 'vitest';
import { LoadQueue } from '../src/render/loadQueue';
import { QualityState } from '../src/render/quality';

describe('model loading', () => {
  it('runs two at a time, the one the player waits for goes next, a failure does not stop the rest', async () => {
    const q = new LoadQueue(2);
    const order: string[] = [];
    const end = new Map<string, (ok: boolean) => void>();
    const job = (k: string) =>
      q.run(k, () => {
        order.push(k);
        return new Promise<string>((res, rej) => end.set(k, (ok) => (ok ? res(k) : rej(new Error(k)))));
      });
    const all = ['tree', 'star', 'ball', 'gift'].map(job);
    expect(order).toEqual(['tree', 'star']);
    q.hurry('gift');
    end.get('star')!(false);
    await expect(all[1]).rejects.toThrow('star');
    expect(order).toEqual(['tree', 'star', 'gift']);
    end.get('tree')!(true);
    await all[0];
    await Promise.resolve();
    expect(order).toEqual(['tree', 'star', 'gift', 'ball']);
  });
});

describe('quality under load', () => {
  const run = (q: QualityState, ms: number): void => {
    for (let t = 0; t < 2000; t += ms) q.frame(ms, 33, 10_000);
  };
  it('drops the tier, then the resolution, and stops at 70 %', () => {
    const q = new QualityState(1);
    let calls = 0;
    q.onChange(() => calls++);
    const seen = Array.from({ length: 5 }, () => (run(q, 80), [q.tier, q.renderScale]));
    expect(seen).toEqual([[0, 2], [0, 1.7], [0, 1.4], [0, 1.4], [0, 1.4]]); // a computer's base is 2
    expect(calls).toBe(3);
  });
  it('leaves a smooth phone alone', () => {
    const q = new QualityState(0);
    run(q, 33);
    expect([q.tier, q.renderScale]).toEqual([0, 2]);
  });
});
