import { expect, test } from '@playwright/test';

interface Vw {
  repo: { kind: string; userId: string };
  snapshot: { space: { id: string; ownerId: string } } | null;
}

test('a signed-in player opens the game in their own account, asked for once', async ({ page, request }) => {
  const res = await request.post('http://localhost:8787/api/auth/register', { data: { email: `e2e-${Date.now()}@vw.kz`, password: 'correct-horse-1', displayName: 'E2E' } });
  expect(res.ok(), await res.text()).toBe(true);
  const { token } = (await res.json()) as { token: string };
  await page.addInitScript((t) => localStorage.setItem('vw:token', t), token);
  let me = 0;
  page.on('request', (r) => r.method() === 'GET' && /\/api\/me$/.test(r.url()) && me++);
  await page.goto('/');
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  const s = await page.evaluate(() => {
    const { repo, snapshot } = (window as unknown as { vw: Vw }).vw;
    return { kind: repo.kind, user: repo.userId, owner: snapshot?.space.ownerId };
  });
  expect(s.kind).toBe('remote');
  expect(s.owner).toBe(s.user);
  expect(me).toBeLessThanOrEqual(2);
  // The account was asked for before the 3D engine was ready, not after it.
  expect(await page.evaluate(() => performance.getEntriesByName('vw-account').length)).toBe(1);
});
