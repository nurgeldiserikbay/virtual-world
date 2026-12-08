import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildVectors } from '../scripts/spatialVectors';

describe('shared place-print reference vectors', () => {
  it('the code still produces exactly the published vectors', () => {
    const file = JSON.parse(readFileSync(new URL('./spatial-vectors.json', import.meta.url), 'utf8'));
    expect(JSON.parse(JSON.stringify(buildVectors()))).toEqual(file);
  });
});
