import { expect, test } from '@playwright/test';

test.use({ locale: 'ru-RU' });

/** Starts the game with the fake camera; a test browser has no AR and no gyroscope. */
async function play(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  const log: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text().slice(0, 200)}`);
  });
  await page.locator('#btn-play').tap();
  // The tracker (8th Wall) wants a real back camera, so here the plain camera mode takes over (slam.spec.ts checks the tracker).
  // If the camera can't open at all, the help panel says why: report that instead of a bare timeout.
  await page.waitForFunction(
    () => /mode:(camera|slam)/.test(document.getElementById('debug')?.textContent ?? '') || !document.getElementById('camera-panel')!.hidden,
    null,
    { timeout: 80_000, polling: 250 },
  );
  if (await page.locator('#camera-panel').isVisible()) {
    throw new Error(`camera help shown: ${await page.locator('#camera-reason').textContent()}\n${log.join('\n')}`);
  }
}

test('the camera opens and the first step is shown', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await play(page);
  await expect(page.locator('#guide')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a notice shown with the step guide goes into it: one card, not two', async ({ page }) => {
  // Watch the whole time (notices last ~2.6 s, a slow machine may miss them):
  // never a toast bubble while the step guide is up.
  await page.addInitScript(() => {
    const w = window as unknown as { twoCards: boolean; noted: string };
    w.twoCards = false;
    w.noted = '';
    const check = (): void => {
      const toast = document.getElementById('toast');
      const guide = document.getElementById('guide');
      const note = document.getElementById('guide-note');
      if (toast && guide && !toast.hidden && !guide.hidden) w.twoCards = true;
      if (note && !note.hidden && note.textContent) w.noted = note.textContent;
    };
    new MutationObserver(check).observe(document, { subtree: true, attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true });
  });
  await play(page);
  await expect(page.locator('#guide')).toBeVisible();
  // "Hold the phone in front of you…" comes with the camera: inside the guide card.
  await expect.poll(() => page.evaluate(() => (window as unknown as { noted: string }).noted)).not.toBe('');
  expect(await page.evaluate(() => (window as unknown as { twoCards: boolean }).twoCards)).toBe(false);
});

test('a guest opening quests sees what they are, not a login form', async ({ page }) => {
  await play(page);
  await page.locator('#btn-quests').tap();
  await expect(page.locator('#quests-panel')).toBeVisible();
  await expect(page.locator('#auth-panel')).toBeHidden();
  await page.locator('#quests-list button').tap();
  await expect(page.locator('#auth-panel')).toBeVisible();
  // Never signed in on this phone: no "welcome back".
  await expect(page.locator('#auth-title')).toHaveText('Вход в аккаунт');
});
