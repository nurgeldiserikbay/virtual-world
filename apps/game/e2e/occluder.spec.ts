import { expect, test } from '@playwright/test';

/** Pixel colours of the test canvas at the given points. */
async function pixels(page: import('@playwright/test').Page, pts: [number, number][]): Promise<number[][]> {
  return page.evaluate((points) => {
    const c = document.getElementById('c') as HTMLCanvasElement;
    const t = document.createElement('canvas');
    t.width = c.width;
    t.height = c.height;
    const x = t.getContext('2d')!;
    x.drawImage(c, 0, 0);
    return points.map(([a, b]) => Array.from(x.getImageData(a, b, 1, 1).data));
  }, pts);
}

for (const minZ of [0.05, 1]) {
  test(`the hand hides what is behind it (camera near plane ${minZ} m)`, async ({ page }) => {
    await page.goto(`/e2e/occluder.html?minZ=${minZ}`);
    await page.waitForFunction(() => (window as unknown as { done?: boolean }).done === true);
    const [left, right] = await pixels(page, [
      [100, 150],
      [300, 150],
    ]);
    // Hand side: nothing drawn (transparent), so the camera picture shows.
    expect(left![3]).toBe(0);
    // Other side: the red box.
    expect(right![0]).toBeGreaterThan(200);
    expect(right![3]).toBe(255);
  });
}

test('a real sofa from the ar-map room geometry hides what is behind it; a wall behind does not', async ({ page }) => {
  await page.goto('/e2e/roomOccluder.html');
  await page.waitForFunction(() => (window as unknown as { done?: boolean }).done === true);
  const [left, right] = await pixels(page, [
    [100, 150],
    [300, 150],
  ]);
  expect(left![3]).toBe(0);
  expect(right![0]).toBeGreaterThan(200);
  expect(right![3]).toBe(255);
});
