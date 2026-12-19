import { describe, expect, it } from 'vitest';
import { magicStateOf, type ItemDef } from '../src/index';

const fairy = { components: { magic: { kind: 'fairy' } } } as unknown as ItemDef;
const ball = { components: {} } as unknown as ItemDef;

describe('magic state', () => {
  it('keeps allowed colour and size', () => {
    expect(magicStateOf(fairy, { magic: { color: '#FFD27A', size: 1.4 } })).toEqual({ magic: { color: '#ffd27a', size: 1.4 } });
  });
  it('drops values outside the palette and steps', () => {
    expect(magicStateOf(fairy, { magic: { color: '#123456', size: 9 } })).toBeNull();
    expect(magicStateOf(fairy, { magic: { color: '#ffffff', size: 3 } })).toEqual({ magic: { color: '#ffffff' } });
  });
  it('ignores items without magic', () => {
    expect(magicStateOf(ball, { magic: { color: '#ffffff' } })).toBeNull();
    expect(magicStateOf(fairy, null)).toBeNull();
  });
});
