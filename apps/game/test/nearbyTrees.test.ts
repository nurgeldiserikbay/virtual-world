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
