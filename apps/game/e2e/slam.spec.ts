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
    // The phone is held upright, looking ahead.
    setInterval(() => {
      window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: 85, gamma: 0 }));
      window.dispatchEvent(new DeviceMotionEvent('devicemotion', { accelerationIncludingGravity: { x: 0, y: 9.8, z: 0.85 }, acceleration: { x: 0, y: 0, z: 0 }, rotationRate: { alpha: 0, beta: 0, gamma: 0 }, interval: 16 }));
    }, 16);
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
    if (visit === 0) {
      // A garland on a wall the engine can't see: the player shows where it is.
      const hit = await page.evaluate(() => {
        const g = (window as unknown as { vw: any }).vw;
        g.startRope(g.manifest.catalog.find((d: any) => d.components?.rope), 5, null);
        const { origin, direction } = g.mode.aimRay();
        g.mode.markWall({ x: origin.x + direction.x * 2, y: 0, z: origin.z + direction.z * 2 });
        const h = g.mode.surfaceHit();
        return h && { upright: Math.abs(h.normal.y) < 0.01, high: h.point.y > 0.5 };
      });
      expect(hit).toEqual({ upright: true, high: true });
      await expect(page.locator('#actions')).toContainText('Стена здесь');
      // The way a player does it: aim at the foot of a wall (the phone looks ahead, so the check tilts the aim).
      const hung = await page.evaluate(() => {
        const g = (window as unknown as { vw: any }).vw;
        g.ropes.update(0.016);
        const first = g.ropes.attach();
        return { first, onWall: !!g.ropes.wallAt, grid: !!g.scene.getMeshByName('wall-grid') };
      });
      expect(hung).toEqual({ first: true, onWall: true, grid: true });
    }
    await page.evaluate(() => (window as unknown as { vw: { exit(): Promise<void> } }).vw.exit());
    await expect(debug).toContainText('mode:menu');
  }
  expect(engine).toEqual([]);
});
