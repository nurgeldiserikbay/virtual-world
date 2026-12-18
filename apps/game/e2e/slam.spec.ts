import { expect, test } from '@playwright/test';

/**
 * Phones without ARCore and iPhones get their floor from the 8th Wall engine.
 * If it doesn't start, the game quietly falls back to a camera that only knows
 * turning, with no floor: every other check still passes. So this one insists
 * on the engine itself, its settings and its first frames.
 */
test.use({ locale: 'ru-RU', permissions: ['camera', 'geolocation', 'accelerometer', 'gyroscope', 'magnetometer'] });

test('phones without ARCore: the tracking engine starts, also the second time', async ({ page }) => {
  await page.addInitScript(() => {
    // The engine asks for a back camera of an exact size, which the browser's test camera doesn't have.
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = () => open({ video: { width: 640, height: 480 } });
  });
  const engine: string[] = [];
  page.on('console', (m) => /\[XR\]|\[slam\]/.test(m.text()) && engine.push(m.text().slice(0, 200)));
  await page.goto('/?debug=1');
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  const debug = page.locator('#debug');
  for (let visit = 0; visit < 2; visit++) {
    await page.locator('#btn-play').tap();
    await expect(debug, engine.join('\n')).toContainText(/mode:(slam|camera)/, { timeout: 80_000 });
    expect(await debug.textContent(), engine.join('\n')).toContain('mode:slam STANDARD');
    await expect(debug).toContainText(/frames:[1-9]/);
    await page.evaluate(() => (window as unknown as { vw: { exit(): Promise<void> } }).vw.exit());
    await expect(debug).toContainText('mode:menu');
  }
  expect(engine).toEqual([]);
});
