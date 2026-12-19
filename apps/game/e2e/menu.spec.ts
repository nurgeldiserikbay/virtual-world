import { expect, test } from '@playwright/test';

/** Errors thrown in the page, collected for the test to check at the end. */
function watchErrors(page: import('@playwright/test').Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

const LANGS: [string, string, string][] = [
  ['ru-RU', 'Играть', 'ltr'],
  ['kk-KZ', 'Ойнау', 'ltr'],
  ['ar', 'العب', 'rtl'],
  ['en-US', 'Play', 'ltr'],
];

for (const [locale, play, dir] of LANGS) {
  test.describe(`menu in ${locale}`, () => {
    test.use({ locale });
    test('shows the menu in the phone language and gets ready without errors', async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto('/');
      await expect(page.locator('#play-label')).toHaveText(play);
      await expect(page.locator('html')).toHaveAttribute('dir', dir);
      await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
      await expect(page.locator('#btn-play')).toBeEnabled();
      expect(errors).toEqual([]);
    });
  });
}

test('the menu is on screen before the 3D engine is ready', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  const [shell, ready] = await page.evaluate(() => ['vw-shell', 'vw-ready'].map((n) => performance.getEntriesByName(n)[0]!.startTime));
  expect(shell).toBeLessThan(ready!);
});

for (const size of [
  { width: 320, height: 568 },
  { width: 360, height: 640 },
]) {
  test(`small screen ${size.width}×${size.height}: Play and the bottom buttons fit`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/');
    await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
    for (const id of ['#btn-play', '#btn-board', '#btn-lang']) {
      const box = (await page.locator(id).boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(size.height);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    }
  });
}

test('a browser without 3D graphics is told so, not left waiting', async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return /webgl/.test(type) ? null : (get as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof get;
  });
  await page.goto('/');
  await expect(page.locator('#account-status')).toContainText('Chrome');
  await expect(page.locator('#btn-play')).toBeHidden();
});
