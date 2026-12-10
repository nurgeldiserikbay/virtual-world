import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import newyear from '@vw/module-newyear';
import type { Placement } from '@vw/shared';
import { ItemRenderer, loadedModelCount } from '../src/render/itemRenderer';

// Real recipes paint textures on canvases, which Node has not: a plain box per item will do.
const built: string[] = [];
vi.mock('../src/render/recipes', async () => {
  const { CreateBox } = await import('@babylonjs/core/Meshes/Builders/boxBuilder');
  return {
    makeMaterialFactory: () => () => null,
    buildRecipe: (def: { id: string }, scene: Scene) => {
      built.push(def.id);
      return CreateBox(def.id, { size: 0.2 }, scene);
    },
  };
});

(globalThis as { window?: unknown }).window ??= globalThis;

const defs = (id: string) => newyear.catalog.find((d) => d.id === id);
const gift = (id: string, x: number): Placement => ({
  id,
  spaceId: 's',
  itemDefId: 'ny-gift',
  parentId: null,
  slotIndex: null,
  pos: { x, y: 0, z: 0 },
  rot: [0, 0, 0, 1],
  scale: 1,
  status: 'placed',
  placedBy: 'u',
  version: 1,
  updatedAt: '2026-12-01T00:00:00Z',
});

describe('models shared between trees', () => {
  it('the player’s tree and other players’ trees load each model once', () => {
    const scene = new Scene(new NullEngine());
    const own = new ItemRenderer(scene, new TransformNode('own', scene), defs);
    const nearby = new ItemRenderer(scene, new TransformNode('nearby', scene), defs);
    own.sync([gift('a', 0), gift('b', 1)]);
    nearby.sync([gift('c', 0)]);
    expect(loadedModelCount(scene)).toBe(1);
    expect(built).toEqual(['ny-gift']);
    // Each renderer still draws its own copies.
    expect(scene.meshes.filter((m) => m.isVisible && m.metadata?.placementId).length).toBe(3);
  });
});
