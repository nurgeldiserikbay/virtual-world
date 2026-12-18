import { expect, test, type Page } from '@playwright/test';
import { cam, installMarkerCamera, trueCamera, WALK_MARKER } from './markerCamera';

/**
 * AR Map mode (ar-map platform tracking, switched on with ?armap=1) as a player
 * sees it, on a synthetic camera walk with known true poses: the marker comes
 * into view, leaves it, comes back; tracking is lost; the camera freezes or is
 * taken away. This proves the game's behaviour and its use of the SDK. It says
 * nothing about accuracy or speed on a real phone.
 */
test.use({ locale: 'ru-RU' });

interface Vw {
  mode: { kind: string; camera: { position: { asArray(): number[] }; layerMask: number; getDirection(v: unknown): { asArray(): number[] } }; contentVisible(): boolean; floorPoint(): unknown } | null;
  root: { position: { x: number; z: number; set(x: number, y: number, z: number): void }; rotation: { y: number } };
  snapshot: { space: { id: string } };
  controller: { placing: { valid: boolean; hint: string | null } | null; start(def: unknown): void; cancel(): void };
  defs(id: string): unknown;
  repo: { place(spaceId: string, p: unknown, price: number): Promise<{ id: string }> };
  reload(): Promise<void>;
  rootSettled(): void;
  exit(): Promise<void>;
}

async function start(page: Page, query = ''): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)));
  await page.goto(`/?debug=1&armap=1${query}`);
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  await play(page);
  return errors;
}

async function play(page: Page): Promise<void> {
  await page.locator('#btn-play').tap();
  await page.waitForFunction(
    () => /mode:armap/.test(document.getElementById('debug')?.textContent ?? '') || !document.getElementById('camera-panel')!.hidden,
    null,
    { timeout: 80_000, polling: 250 },
  );
  if (await page.locator('#camera-panel').isVisible()) throw new Error(`camera help shown: ${await page.locator('#camera-reason').textContent()}`);
}

const debug = async (page: Page): Promise<string> => (await page.locator('#debug').textContent()) ?? '';
const shown = (page: Page): Promise<boolean> => page.evaluate(() => (window as unknown as { vw: Vw }).vw.mode?.camera.layerMask !== 0);
const root = (page: Page): Promise<number[]> =>
  page.evaluate(() => {
    const r = (window as unknown as { vw: Vw }).vw.root;
    return [r.position.x, r.position.z, r.rotation.y];
  });

/** A player stands by the marker until the SDK has measured the camera and started its map (up to 8 s). */
async function findMarker(page: Page): Promise<void> {
  await cam.playTo(page, 2);
  await expect.poll(() => shown(page), { timeout: 60_000 }).toBe(true);
}

/** Distance (m) between the game's camera and the true one, the picture held at second `s`. */
async function cameraError(page: Page, s: number): Promise<number> {
  await page.waitForTimeout(700);
  const p = await page.evaluate(() => (window as unknown as { vw: Vw }).vw.mode!.camera.position.asArray());
  const t = trueCamera(s).pos;
  return Math.hypot(p[0]! - t[0], p[1]! - t[1], p[2]! - t[2]);
}

test('asks for the marker and shows nothing until it is found', async ({ page }) => {
  // The browser's own fake camera: no marker in it.
  const errors = await start(page);
  await expect(page.locator('#guide-text')).toHaveText(/метку AR Map|поводите телефоном/);
  await expect(page.locator('#btn-armap-print')).toBeVisible();
  await expect(page.locator('#btn-armap-print')).toHaveText('Распечатать метку');
  await expect.poll(async () => /ar-map initializing\/- .* (\d+)fps/.exec(await debug(page))?.[1] ?? '0', { timeout: 30_000 }).not.toBe('0');
  expect(await debug(page)).toMatch(/core wasm/);
  expect(await shown(page)).toBe(false);
  expect(errors).toEqual([]);
});

test('marker found, out of view, tracking lost and found again: items keep their place', async ({ page }) => {
  test.setTimeout(240_000);
  await installMarkerCamera(page);
  const errors = await start(page, `&armapMarker=${WALK_MARKER}`);

  // The marker comes into view: the space stands on it.
  await findMarker(page);
  await expect(page.locator('#btn-armap-print')).toBeHidden();
  const placed = await root(page);
  expect(Math.hypot(placed[0]!, placed[1]!)).toBeLessThan(0.001);

  // Walking on, the marker is out of view: the platform tracks from its map of the room.
  // A thin map is sometimes lost right there; then the player goes back to the marker, as the hint says.
  let at = 0;
  let onMap = false;
  for (let attempt = 1; attempt <= 4 && !onMap; attempt++) {
    if (attempt > 1) {
      console.log(`map lost after leaving the marker, attempt ${attempt}`);
      await cam.seek(page, 0);
      await findMarker(page);
    }
    await cam.playTo(page, 3, 0.25);
    at = await cam.playTo(page, 8, 0.25);
    await page.waitForTimeout(700);
    onMap = /ar-map (tracking|limited)\/map /.test(await debug(page)) && (await shown(page));
  }
  expect(onMap).toBe(true);
  const errOut = await cameraError(page, at);
  console.log(`camera error, marker out of view: ${(errOut * 100).toFixed(1)} cm`);
  // A sanity bound (axes, scale, frame), not an accuracy claim: single runs gave 2–14 cm.
  expect(errOut).toBeLessThan(0.3);
  expect(await root(page)).toEqual(placed);

  // Placing works while tracked…
  await page.evaluate(() => {
    const vw = (window as unknown as { vw: Vw }).vw;
    vw.controller.start(vw.defs('ny-gift'));
  });
  // …and stops, with everything hidden, when the picture goes dark.
  await cam.set(page, { dark: true });
  await expect.poll(() => shown(page), { timeout: 20_000 }).toBe(false);
  const lost = await page.evaluate(() => {
    const vw = (window as unknown as { vw: Vw }).vw;
    return { valid: vw.controller.placing?.valid, hint: vw.controller.placing?.hint, floor: vw.mode!.floorPoint() };
  });
  expect(lost).toEqual({ valid: false, hint: 'tracking_lost', floor: null });
  await expect(page.locator('#guide-text')).toHaveText('Отслеживание потеряно: снова наведите камеру на метку');
  await page.evaluate(() => (window as unknown as { vw: Vw }).vw.controller.cancel());
  // A tap does nothing but shake the hint.
  await page.locator('#scene').tap({ position: { x: 200, y: 300 }, force: true });
  expect(await root(page)).toEqual(placed);

  // Back at the marker: the same place to the millimetre, the camera where it really is.
  await cam.seek(page, 17);
  await cam.set(page, { dark: false });
  await expect.poll(() => shown(page), { timeout: 60_000 }).toBe(true);
  const errBack = await cameraError(page, 17);
  console.log(`camera error after relocalization: ${(errBack * 100).toFixed(1)} cm`);
  expect(errBack).toBeLessThan(0.3);
  expect(await root(page)).toEqual(placed);
  expect(errors).toEqual([]);
});

test('a frozen camera hides the items; a camera taken away leads to the 3D game', async ({ page }) => {
  await installMarkerCamera(page);
  await start(page, `&armapMarker=${WALK_MARKER}`);
  await findMarker(page);

  await cam.set(page, { frozen: true });
  await expect.poll(() => shown(page), { timeout: 10_000 }).toBe(false);
  await cam.set(page, { frozen: false });
  await expect.poll(() => shown(page), { timeout: 30_000 }).toBe(true);

  await cam.end(page);
  await expect(page.locator('#camera-panel')).toBeVisible();
  await page.locator('#btn-camera-3d').tap();
  await expect.poll(() => debug(page)).toMatch(/mode:3d VIRTUAL/);
  await expect(page.locator('#camera-panel')).toBeHidden();
});

test('the space comes back to the same spot beside the marker in the next session', async ({ page }) => {
  await installMarkerCamera(page);
  await start(page, `&armapMarker=${WALK_MARKER}`);
  await findMarker(page);
  // The player moved the space and turned it.
  await page.evaluate(() => {
    const vw = (window as unknown as { vw: Vw }).vw;
    vw.root.position.set(0.8, 0, 1.1);
    vw.root.rotation.y = 0.6;
    vw.rootSettled();
  });
  await page.evaluate(() => (window as unknown as { vw: Vw }).vw.exit());
  await cam.seek(page, 0);
  await play(page);
  expect(await shown(page)).toBe(false);
  await findMarker(page);
  const r = await root(page);
  expect(r[0]).toBeCloseTo(0.8, 5);
  expect(r[1]).toBeCloseTo(1.1, 5);
  expect(r[2]).toBeCloseTo(0.6, 5);
});

test('a refused camera still leaves the 3D game', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await page.goto('/?debug=1&armap=1');
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  await page.locator('#btn-play').tap();
  await expect(page.locator('#camera-panel')).toBeVisible();
  await page.locator('#btn-camera-3d').tap();
  await expect.poll(() => debug(page)).toMatch(/mode:3d/);
});
