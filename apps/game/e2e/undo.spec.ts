import { expect, test } from '@playwright/test';

test.use({ locale: 'en-US' });

type Vw = {
  enter(kind: string): Promise<unknown>;
  snapshot: { space: { id: string }; placements: { id: string; status: string; pos: { x: number } }[] };
  repo: { place(spaceId: string, p: unknown, price: number): Promise<{ id: string; pos: unknown; rot: unknown; parentId: null; slotIndex: null }> };
  history: { push(step: unknown): void };
  reload(): Promise<void>;
  renderUi(): void;
};

test('undo puts a new item away, redo brings it back to the same spot', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => performance.getEntriesByName('vw-ready').length > 0, null, { timeout: 60_000 });
  // The 3D view (no camera needed); an item put down through the game's own repository and history.
  const id = await page.evaluate(async () => {
    const vw = (window as unknown as { vw: Vw }).vw;
    await vw.enter('3d');
    const placed = await vw.repo.place(
      vw.snapshot.space.id,
      { itemDefId: 'ny-gift', parentId: null, slotIndex: null, pos: { x: 1.25, y: 0, z: 0.5 }, rot: [0, 0, 0, 1], scale: 1, status: 'placed', placedBy: 'guest' },
      0,
    );
    vw.history.push({ kind: 'place', id: placed.id, where: { pos: placed.pos, rot: placed.rot, parentId: null, slotIndex: null } });
    await vw.reload();
    vw.renderUi();
    return placed.id;
  });
  const status = () =>
    page.evaluate((pid) => {
      const p = (window as unknown as { vw: Vw }).vw.snapshot.placements.find((x) => x.id === pid);
      return p ? `${p.status} ${p.pos.x}` : 'gone';
    }, id);

  const undo = page.getByRole('button', { name: 'Undo' });
  const redo = page.getByRole('button', { name: 'Redo' });
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();

  await undo.click();
  await expect.poll(status).toBe('stored 1.25');
  await expect(redo).toBeEnabled();

  await redo.click();
  await expect.poll(status).toBe('placed 1.25');
  await expect(undo).toBeEnabled();
});
