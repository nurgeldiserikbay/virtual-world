import { expect, test } from '@playwright/test';

test.use({ locale: 'ru-RU' });

test('the code never arrives: a way to load it again', async ({ page }) => {
  await page.route('**/src/main.ts*', (r) => r.abort());
  await page.goto('/');
  await expect(page.locator('#boot-help button')).toHaveText('Загрузить заново', { timeout: 25_000 });
  await page.unroute('**/src/main.ts*');
  await page.locator('#boot-help button').tap();
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  await expect(page.locator('#boot-help')).toHaveCount(0);
});

test('after a start that froze, the next one is reported and lighter', async ({ page }) => {
  // Reports go out as blobs, which the test can't read from the request: keep a copy.
  await page.addInitScript(() => {
    const B = window.Blob;
    (window as any).sent = '';
    window.Blob = class extends B {
      constructor(parts?: BlobPart[], o?: BlobPropertyBag) {
        super(parts, o);
        if (typeof parts?.[0] === 'string') (window as any).sent += parts[0];
      }
    };
  });
  await page.goto('/');
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  const note = (await page.evaluate(() => localStorage.getItem('vw-boot')))!;
  expect(JSON.parse(note).stage).toBe('ready');
  // A frozen page leaves its note behind.
  await page.addInitScript((n) => sessionStorage.getItem('done') || (sessionStorage.setItem('done', '1'), localStorage.setItem('vw-boot', n)), note);
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  expect(await page.evaluate(() => (window as any).sent)).toContain('boot_stuck');
  expect(await page.evaluate(() => !!(window as any).vw.scene.getTransformNodeByName('sky-snow'))).toBe(false);
});
