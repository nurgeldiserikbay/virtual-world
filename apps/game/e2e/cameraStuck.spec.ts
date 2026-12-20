import { expect, test } from '@playwright/test';

test.use({ locale: 'ru-RU', permissions: ['camera', 'geolocation', 'accelerometer', 'gyroscope', 'magnetometer'] });

test('a camera that never answers: the player is told, and trying again loads the page anew', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('second')) return;
    navigator.mediaDevices.getUserMedia = () => new Promise(() => undefined);
  });
  await page.goto('/');
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  await page.locator('#btn-play').tap();
  await expect(page.locator('#camera-reason')).toContainText('не отдал камеру', { timeout: 40_000 });
  await page.evaluate(() => sessionStorage.setItem('second', '1'));
  await Promise.all([page.waitForEvent('load'), page.locator('#btn-camera-retry').tap()]);
  await expect(page.locator('#btn-play')).toBeVisible({ timeout: 60_000 });
});

test('the tracker\'s camera video that the browser does not start is started by the game', async ({ page }) => {
  await page.addInitScript(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = () => open({ video: { width: 640, height: 480 } });
    // As a browser that refuses autoplay.
    const set = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (k: string, v: string) {
      if (this instanceof HTMLVideoElement && k === 'autoplay') return;
      set.call(this, k, v);
    };
  });
  await page.goto('/?debug=1');
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  await page.locator('#btn-play').tap();
  await expect(page.locator('#debug')).toContainText('mode:slam', { timeout: 60_000 });
});
