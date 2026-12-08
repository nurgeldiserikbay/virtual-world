import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { localToGeo, type Anchor, type GeoSample } from '@vw/shared';
import { NearbyTrees, type CameraPose } from '../src/nearbyTrees';

// The item renderer asks for its environment texture; no network here, and none needed.
(globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest ??= class {
  readyState = 0;
  status = 0;
  open(): void {}
  send(): void {}
  abort(): void {}
  setRequestHeader(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
};

// The photo finder uses the browser's timers.
(globalThis as { window?: unknown }).window ??= globalThis;

const anchor: Anchor = { lat: 43.2389, lng: 76.8897, headingDeg: 0, accuracyM: 4, createdAt: '2026-12-01T00:00:00Z' };
const pose: CameraPose = { camYaw: 0, headingDeg: 0, cam: { x: 0, z: 0 }, floorY: 0 };
/** The player `north` metres north of the tree, with this GPS error. */
const at = (north: number, east = 0, accuracyM = 5): GeoSample => ({ ...localToGeo(anchor, { x: east, z: north }), accuracyM });

function setup(): { trees: NearbyTrees; root: () => { enabled: boolean; x: number; z: number }; hints: string[] } {
  const scene = new Scene(new NullEngine());
  const trees = new NearbyTrees(scene, () => undefined, () => undefined);
  const hints: string[] = [];
  trees.onRightHere = (t) => hints.push(t.ownerName);
  // Stand-in for a refresh from the server.
  const tree = (trees as unknown as { take(id: string, a: Anchor, title: string, owner: string): { root: { isEnabled(): boolean; position: { x: number; z: number } } } }).take('t1', anchor, 'Ёлка', 'Айгерим');
  return { trees, hints, root: () => ({ enabled: tree.root.isEnabled(), x: tree.root.position.x, z: tree.root.position.z }) };
}

describe('other players’ trees around', () => {
  it('a tree closer than GPS can tell is not drawn: the player is asked to look around, once', () => {
    const { trees, root, hints } = setup();
    trees.place(pose, at(2));
    expect(root().enabled).toBe(false);
    trees.place(pose, at(1));
    expect(hints).toEqual(['Айгерим']);
  });

  it('a tree further away stands on its GPS spot and ignores small GPS wobble', () => {
    const { trees, root } = setup();
    trees.place(pose, at(30));
    const first = root();
    expect(first.enabled).toBe(true);
    expect(Math.hypot(first.x, first.z)).toBeCloseTo(30, 0);
    trees.place(pose, at(30.5, 0.3));
    trees.update(1);
    expect(root()).toEqual(first);
  });

  it('a big GPS change makes the tree glide, never jump', () => {
    const { trees, root } = setup();
    trees.place(pose, at(30));
    const from = root();
    trees.place(pose, at(40));
    trees.update(1 / 60);
    const step = root();
    // 10 m to cover: one frame moves it under a tenth of the way.
    expect(Math.hypot(step.x - from.x, step.z - from.z)).toBeLessThan(1);
    for (let i = 0; i < 300; i++) trees.update(1 / 60);
    expect(Math.hypot(root().x, root().z)).toBeCloseTo(40, 0);
  });
});

describe('looking for a tree in the camera again', () => {
  it('waits after a search that found nothing, and tries sooner once the player walked', async () => {
    const { trees } = setup();
    let clock = 0;
    trees.now = () => clock;
    trees.seeker = { canSeek: () => true, grabFrame: async () => null };
    const searching = () => (trees as unknown as { finder: { id: string } | null }).finder?.id ?? null;
    const seek = (fix: GeoSample) => (trees as unknown as { seek(f: GeoSample): void }).seek(fix);
    const settle = () => new Promise((r) => setTimeout(r, 20));

    trees.place(pose, at(20));
    expect(searching()).toBe('t1');
    await settle(); // no prints on this test server: the search ends at once

    clock = 10_000;
    seek(at(20));
    expect(searching()).toBe(null);

    clock = 40_000; // walked 10 m: a new view, worth another look
    seek(at(30));
    expect(searching()).toBe('t1');
    await settle();

    clock = 60_000; // standing still: wait the full pause
    seek(at(30));
    expect(searching()).toBe(null);
    clock = 60_000 + 3 * 60_000 + 1; // the pause counts from when the last search ended
    seek(at(30));
    expect(searching()).toBe('t1');
  });
});
