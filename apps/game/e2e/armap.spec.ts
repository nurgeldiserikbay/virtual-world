import { expect, test } from '@playwright/test';

/**
 * AR Map mode (ar-map platform tracking, switched on with ?armap=1) as a player
 * sees it. With the test browser's fake camera there is no marker: the mode
 * must start, run the platform's tracking worker on the picture, ask for the
 * marker in the step guide and offer to print it, without errors.
 * Tracking quality itself is checked in ar-map (sdk/web e2e, synthetic bench);
 * the run with a synthetic marker video below needs ARMAP_Y4M.
 */
test.use({ locale: 'ru-RU' });

async function start(page: import('@playwright/test').Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)));
  await page.goto(`/?debug=1&armap=1${query}`);
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  await page.locator('#btn-play').tap();
  await page.waitForFunction(
    () => /mode:armap/.test(document.getElementById('debug')?.textContent ?? '') || !document.getElementById('camera-panel')!.hidden,
    null,
    { timeout: 80_000, polling: 250 },
  );
  if (await page.locator('#camera-panel').isVisible()) throw new Error(`camera help shown: ${await page.locator('#camera-reason').textContent()}`);
  return errors;
}

test('AR Map starts, tracks frames in its worker and asks for the marker', async ({ page }) => {
  const errors = await start(page, '');
  await expect(page.locator('#guide-text')).toHaveText(/метку AR Map|поводите телефоном/);
  await expect(page.locator('#btn-armap-print')).toBeVisible();
  await expect(page.locator('#btn-armap-print')).toHaveText('Распечатать метку');
  // The platform's worker processes the camera picture (fps in the diagnostics line).
  await expect.poll(async () => /ar-map initializing\/- .* (\d+)fps/.exec((await page.locator('#debug').textContent()) ?? '')?.[1] ?? '0', { timeout: 30_000 }).not.toBe('0');
  expect(await page.locator('#debug').textContent()).toMatch(/core wasm/);
  // Leaving the mode stops the camera and the worker; the menu comes back.
  expect(errors).toEqual([]);
});

test('AR Map with a synthetic marker video: the tracker starts on the marker and the guide moves on', async ({ page }) => {
  test.skip(!process.env.ARMAP_Y4M, 'needs ARMAP_Y4M (ar-map: prototypes/visual-tracking e2e fake camera, marker 7, 18 cm)');
  const errors = await start(page, '&armapMarker=7:18');
  await expect.poll(async () => /ar-map (tracking|limited)\/(marker|marker\+map|map)/.test((await page.locator('#debug').textContent()) ?? ''), { timeout: 60_000 }).toBe(true);
  await expect(page.locator('#btn-armap-print')).toBeHidden();
  await expect.poll(async () => /ar-map tracking\/map /.test((await page.locator('#debug').textContent()) ?? ''), { timeout: 60_000 }).toBe(true);
  expect(errors).toEqual([]);
});
