import { expect, test } from '@playwright/test';

test.use({ locale: 'ru-RU' });

/** Starts the game with the fake camera; a test browser has no AR and no gyroscope. */
async function play(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  await page.locator('#btn-play').tap();
  // The tracker (8th Wall) fails without a gyroscope here; the plain camera mode takes over.
  await expect(page.locator('#debug')).toContainText(/mode:(camera|slam)/, { timeout: 45_000 });
}

test('the camera opens and the first step is shown', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await play(page);
  await expect(page.locator('#guide')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a notice shown with the step guide goes into it: one card, not two', async ({ page }) => {
  await play(page);
  await expect(page.locator('#guide')).toBeVisible();
  // "Hold the phone in front of you…" comes with the camera: inside the guide card.
  await expect(page.locator('#guide-note')).toBeVisible();
  await expect(page.locator('#toast')).toBeHidden();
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
