import { describe, expect, it } from 'vitest';
import { phoneTier } from '../src/render/quality';

describe('phone quality tier', () => {
  it('puts budget GPUs on the light tier', () => {
    expect(phoneTier('Mali-G57 MC2')).toBe(0); // Redmi Note 13 Pro 4G
    expect(phoneTier('Mali-G72')).toBe(0); // Galaxy A51
    expect(phoneTier('Adreno (TM) 610')).toBe(0);
    expect(phoneTier('')).toBe(0);
  });
  it('gives mid-range chips the middle tier', () => {
    expect(phoneTier('Adreno (TM) 710')).toBe(1); // Redmi Note 13 Pro 5G
    expect(phoneTier('Adreno (TM) 619')).toBe(1);
    expect(phoneTier('Mali-G78 MP14')).toBe(1);
  });
  it('keeps the rich look for flagships', () => {
    expect(phoneTier('Adreno (TM) 740')).toBe(2);
    expect(phoneTier('Immortalis-G715')).toBe(2);
  });
});
