import { expect, it } from 'vitest';
import { beginBoot, bootStage, endBoot, safeStart } from '../src/bootGuard';

it('a start that never finished is reported once and the next one is light, until a new version', () => {
  const m = new Map<string, string>();
  const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as unknown as Storage;
  expect(beginBoot('a', s)).toBeNull();
  expect(safeStart()).toBe(false);
  bootStage('game', 'a', s);
  // Crashed here.
  expect(beginBoot('a', s)).toEqual({ stage: 'game', version: 'a' });
  expect(safeStart()).toBe(true);
  endBoot(s);
  // It went well this time: no report, still light.
  expect(beginBoot('a', s)).toBeNull();
  expect(safeStart()).toBe(true);
  endBoot(s);
  expect(beginBoot('b', s)).toBeNull();
  expect(safeStart()).toBe(false);
  endBoot(s);
});
