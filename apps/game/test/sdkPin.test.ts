import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('the ar-map SDK in vendor/ is exactly the pinned build', () => {
  const out = execFileSync(process.execPath, [fileURLToPath(new URL('../../../scripts/update-ar-map.mjs', import.meta.url)), '--verify'], { encoding: 'utf8' });
  expect(out).toMatch(/^ar-map SDK ok: [0-9a-f]{40}/);
});
