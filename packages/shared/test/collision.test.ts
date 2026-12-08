import { describe, expect, it } from 'vitest';
import {
  canPlace,
  findNearestFreePosition,
  nearestFreeSlot,
  quatFromYaw,
  shapesOverlap,
  worldShape,
  type CandidatePlacement,
  type ItemDef,
  type Placement,
} from '../src/index.js';

const defs: Record<string, ItemDef> = {
  box: {
    id: 'box', slug: 'box', module: 't', category: 'c', name: 'Box', price: 1, currency: 'coins',
    placement: 'floor', visual: { kind: 'procedural', recipe: 'gift' },
    collider: { shape: 'box', size: { x: 1, y: 1, z: 1 } },
  },
  pole: {
    id: 'pole', slug: 'pole', module: 't', category: 'c', name: 'Pole', price: 1, currency: 'coins',
    placement: 'floor', visual: { kind: 'procedural', recipe: 'tree' },
    collider: { shape: 'cylinder', radius: 0.5, height: 2 },
    hangSlots: [{ x: 0, y: 2, z: 0 }, { x: 0.5, y: 1, z: 0 }, { x: -0.5, y: 1, z: 0 }],
    maxPerSpace: 2,
  },
  table: {
    id: 'table', slug: 'table', module: 't', category: 'c', name: 'Table', price: 1, currency: 'coins',
    placement: 'floor', visual: { kind: 'procedural', recipe: 'table' },
    collider: { shape: 'box', size: { x: 1, y: 0.75, z: 0.5 } },
    surface: { height: 0.75, size: { x: 1, z: 0.5 } },
  },
  cup: {
    id: 'cup', slug: 'cup', module: 't', category: 'c', name: 'Cup', price: 1, currency: 'coins',
    placement: 'surface', visual: { kind: 'procedural', recipe: 'lantern' },
    collider: { shape: 'box', size: { x: 0.2, y: 0.2, z: 0.2 } },
  },
  ball: {
    id: 'ball', slug: 'ball', module: 't', category: 'c', name: 'Ball', price: 1, currency: 'coins',
    placement: 'hang', visual: { kind: 'procedural', recipe: 'ball' },
    collider: { shape: 'cylinder', radius: 0.05, height: 0.1 },
  },
};
const lookup = (id: string) => defs[id];
const limits = { radiusM: 20, maxItems: 100 };

let seq = 0;
function placed(itemDefId: string, x: number, z: number, extra: Partial<Placement> = {}): Placement {
  return {
    id: `p${++seq}`, spaceId: 's', itemDefId, parentId: null, slotIndex: null,
    pos: { x, y: 0, z }, rot: quatFromYaw(0), scale: 1, status: 'placed',
    placedBy: 'u', version: 1, updatedAt: '', ...extra,
  };
}
function cand(itemDefId: string, x: number, z: number, extra: Partial<CandidatePlacement> = {}): CandidatePlacement {
  return { itemDefId, parentId: null, slotIndex: null, pos: { x, y: 0, z }, rot: quatFromYaw(0), ...extra };
}

describe('shapesOverlap', () => {
  it('allows touching boxes, rejects overlapping ones', () => {
    const a = worldShape(defs.box!, { pos: { x: 0, y: 0, z: 0 }, yaw: 0 });
    const touching = worldShape(defs.box!, { pos: { x: 1, y: 0, z: 0 }, yaw: 0 });
    const overlapping = worldShape(defs.box!, { pos: { x: 0.8, y: 0, z: 0 }, yaw: 0 });
    expect(shapesOverlap(a, touching)).toBe(false);
    expect(shapesOverlap(a, overlapping)).toBe(true);
  });

  it('accounts for rotation (a box turned 45° reaches further)', () => {
    const a = worldShape(defs.box!, { pos: { x: 0, y: 0, z: 0 }, yaw: Math.PI / 4 });
    const b = worldShape(defs.box!, { pos: { x: 1.1, y: 0, z: 0 }, yaw: 0 });
    expect(shapesOverlap(a, b)).toBe(true);
  });

  it('circle vs box', () => {
    const c = worldShape(defs.pole!, { pos: { x: 0, y: 0, z: 0 }, yaw: 0 });
    expect(shapesOverlap(c, worldShape(defs.box!, { pos: { x: 0.95, y: 0, z: 0 }, yaw: 0 }))).toBe(true);
    expect(shapesOverlap(c, worldShape(defs.box!, { pos: { x: 1.05, y: 0, z: 0 }, yaw: 0 }))).toBe(false);
  });

  it('separate heights do not collide', () => {
    const low = worldShape(defs.box!, { pos: { x: 0, y: 0, z: 0 }, yaw: 0 });
    const high = worldShape(defs.box!, { pos: { x: 0, y: 1, z: 0 }, yaw: 0 });
    expect(shapesOverlap(low, high)).toBe(false);
  });
});

describe('canPlace', () => {
  it('rejects two items in one spot and names the conflict', () => {
    const a = placed('box', 0, 0);
    const r = canPlace({ candidate: cand('box', 0.5, 0), placements: [a], defs: lookup, limits });
    expect(r).toEqual({ ok: false, reason: 'collision', conflictIds: [a.id] });
    expect(canPlace({ candidate: cand('box', 1.2, 0), placements: [a], defs: lookup, limits }).ok).toBe(true);
  });

  it('moving an item does not collide with itself', () => {
    const a = placed('box', 0, 0);
    expect(canPlace({ candidate: cand('box', 0.3, 0), movingId: a.id, placements: [a], defs: lookup, limits }).ok).toBe(true);
  });

  it('enforces radius, item limit and max per space', () => {
    expect(canPlace({ candidate: cand('box', 25, 0), placements: [], defs: lookup, limits })).toMatchObject({ reason: 'out_of_radius' });
    const many = [placed('box', 5, 5), placed('box', 7, 7)];
    expect(canPlace({ candidate: cand('box', -5, 0), placements: many, defs: lookup, limits: { radiusM: 20, maxItems: 2 } })).toMatchObject({ reason: 'limit_reached' });
    const poles = [placed('pole', 5, 0), placed('pole', -5, 0)];
    expect(canPlace({ candidate: cand('pole', 0, 5), placements: poles, defs: lookup, limits })).toMatchObject({ reason: 'max_per_space' });
  });

  it('stored items are not obstacles', () => {
    const a = placed('box', 0, 0, { status: 'stored' });
    expect(canPlace({ candidate: cand('box', 0, 0), placements: [a], defs: lookup, limits }).ok).toBe(true);
  });

  it('hang items: one per slot', () => {
    const tree = placed('pole', 0, 0);
    const b1 = placed('ball', 0, 0, { parentId: tree.id, slotIndex: 1 });
    const ps = [tree, b1];
    expect(canPlace({ candidate: cand('ball', 0, 0, { parentId: tree.id, slotIndex: 1 }), placements: ps, defs: lookup, limits }))
      .toEqual({ ok: false, reason: 'slot_taken', conflictIds: [b1.id] });
    expect(canPlace({ candidate: cand('ball', 0, 0, { parentId: tree.id, slotIndex: 2 }), placements: ps, defs: lookup, limits }).ok).toBe(true);
    expect(canPlace({ candidate: cand('ball', 0, 0, { parentId: tree.id, slotIndex: 9 }), placements: ps, defs: lookup, limits })).toMatchObject({ reason: 'bad_slot' });
    expect(canPlace({ candidate: cand('ball', 0, 0), placements: ps, defs: lookup, limits })).toMatchObject({ reason: 'no_parent' });
    expect(nearestFreeSlot(tree, defs.pole!, ps, { x: 0.5, y: 1, z: 0 })).toBe(2);
  });

  it('surface items must fit on the parent and do not collide with it', () => {
    const table = placed('table', 0, 0);
    const onTop = cand('cup', 0.3, 0, { parentId: table.id, pos: { x: 0.3, y: 0.75, z: 0 } });
    expect(canPlace({ candidate: onTop, placements: [table], defs: lookup, limits }).ok).toBe(true);
    const overEdge = cand('cup', 0.5, 0, { parentId: table.id, pos: { x: 0.5, y: 0.75, z: 0 } });
    expect(canPlace({ candidate: overEdge, placements: [table], defs: lookup, limits })).toMatchObject({ reason: 'not_on_surface' });
    const cup = placed('cup', 0, 0, { parentId: table.id, pos: { x: 0.3, y: 0.75, z: 0 } });
    const clash = cand('cup', 0, 0, { parentId: table.id, pos: { x: 0.35, y: 0.75, z: 0 } });
    expect(canPlace({ candidate: clash, placements: [table, cup], defs: lookup, limits })).toMatchObject({ reason: 'collision' });
  });

  it('surface children follow the rotated parent', () => {
    // Table turned 90°: its long side now runs along z.
    const table = placed('table', 0, 0, { rot: quatFromYaw(Math.PI / 2) });
    const along = cand('cup', 0, 0, { parentId: table.id, pos: { x: 0.35, y: 0.75, z: 0 } });
    expect(canPlace({ candidate: along, placements: [table], defs: lookup, limits }).ok).toBe(true);
    // A floor box at world z=0.35 sits under the cup's world position but below the table top: it hits the table.
    expect(canPlace({ candidate: cand('box', 0, 0.6), placements: [table], defs: lookup, limits })).toMatchObject({ reason: 'collision' });
  });

  it('an item cannot be placed on its own descendant', () => {
    const table = placed('table', 0, 0);
    const big = { ...placed('table', 0, 0, { parentId: table.id, pos: { x: 0, y: 0.75, z: 0 } }), itemDefId: 'table' };
    expect(
      canPlace({ candidate: cand('table', 0, 0, { parentId: big.id, pos: { x: 0, y: 0.75, z: 0 } }), movingId: table.id, placements: [table, big], defs: lookup, limits }),
    ).toMatchObject({ ok: false });
  });

  it('findNearestFreePosition snaps to the closest free spot', () => {
    const a = placed('box', 0, 0);
    const pos = findNearestFreePosition({ candidate: cand('box', 0.2, 0), placements: [a], defs: lookup, limits });
    expect(pos).not.toBeNull();
    expect(canPlace({ candidate: cand('box', pos!.x, pos!.z), placements: [a], defs: lookup, limits }).ok).toBe(true);
    expect(Math.hypot(pos!.x - 0.2, pos!.z)).toBeLessThanOrEqual(1.0 + 1e-9);
  });
});

describe('wrap slots', () => {
  const tree: ItemDef = { ...defs.pole!, id: 'tree', hangSlots: [{ x: 0.5, y: 1, z: 0 }, { x: 0, y: 0, z: 0.01 }] };
  const spiral: ItemDef = { ...defs.ball!, id: 'spiral', components: { wrap: true } };
  const all: Record<string, ItemDef> = { ...defs, tree, spiral };
  const look = (id: string) => all[id];
  const host = placed('tree', 0, 0);

  it('takes spiral garlands only, and ornaments only elsewhere', () => {
    const at = (item: string, slotIndex: number) =>
      canPlace({ placements: [host], defs: look, limits, candidate: cand(item, 0, 0, { parentId: host.id, slotIndex }) });
    expect(at('spiral', 1).ok).toBe(true);
    expect(at('spiral', 0).ok).toBe(false);
    expect(at('ball', 1).ok).toBe(false);
    expect(at('ball', 0).ok).toBe(true);
    expect(nearestFreeSlot(host, tree, [host], { x: 0, y: 0, z: 0 })).toBe(0);
  });
});

describe('garland points on items', () => {
  it('follow the item they hang on, and stay put otherwise', async () => {
    const { resolveRopePoints } = await import('../src/rope.js');
    const s = {
      length: 3,
      points: [
        { x: 1, y: 1, z: 0, on: 'tree', rel: { x: 0.5, y: 1, z: 0 } },
        { x: 3, y: 1, z: 0 },
      ],
      slack: [0.1],
    };
    // The tree moved to (2, 0, 0) and turned a quarter: the point goes along.
    const moved = resolveRopePoints(s, (id) => (id === 'tree' ? { pos: { x: 2, y: 0, z: 0 }, yaw: Math.PI / 2 } : null));
    expect(moved[0]!.x).toBeCloseTo(2);
    expect(moved[0]!.y).toBeCloseTo(1);
    expect(moved[0]!.z).toBeCloseTo(-0.5);
    expect(moved[1]).toEqual({ x: 3, y: 1, z: 0 });
    // The tree is gone: the point stays where it was hung.
    expect(resolveRopePoints(s, () => null)[0]).toEqual({ x: 1, y: 1, z: 0 });
  });
});

describe('hanging anywhere on the crown', async () => {
  const { coneRadius, onHangCone, rayHitsCone, snapToCone, hangCapacity, HANG_OUT } = await import('../src/index.js');
  const cone = { baseY: 0.42, apexY: 2.2, radius: 0.8, minY: 0.5, maxY: 1.9 };
  const fir: ItemDef = { ...defs.pole!, id: 'fir', hangCone: cone, hangSlots: [{ x: 0, y: 2.22, z: 0 }, { x: 0.6, y: 1, z: 0 }] };
  const look = (id: string) => (id === 'fir' ? fir : defs[id]);
  const spot = (y: number, angle: number) => {
    const r = coneRadius(cone, y) + HANG_OUT;
    return { x: Math.sin(angle) * r, y, z: Math.cos(angle) * r };
  };
  const hangAt = (pos: { x: number; y: number; z: number }, others: Placement[], tree: Placement) =>
    canPlace({ candidate: { itemDefId: 'ball', parentId: tree.id, slotIndex: null, pos, rot: quatFromYaw(0) }, placements: [tree, ...others], defs: look, limits });

  it('takes any spot on the crown', () => {
    const tree = placed('fir', 0, 0);
    expect(hangAt(spot(1.1, 0.3), [], tree)).toEqual({ ok: true });
    expect(hangAt(spot(0.6, 2.9), [], tree)).toEqual({ ok: true });
  });

  it('refuses spots off the tree: in the air, inside the trunk, above the star', () => {
    const tree = placed('fir', 0, 0);
    expect(hangAt({ x: 1.5, y: 1, z: 0 }, [], tree)).toMatchObject({ ok: false, reason: 'bad_slot' });
    expect(hangAt({ x: 0.05, y: 1, z: 0 }, [], tree)).toMatchObject({ ok: false, reason: 'bad_slot' });
    expect(hangAt(spot(2.05, 0), [], tree)).toMatchObject({ ok: false, reason: 'bad_slot' });
  });

  it('keeps ornaments from piling into one another, hung freely or in a slot', () => {
    const tree = placed('fir', 0, 0);
    const a = spot(1.2, 1);
    const ballA = placed('ball', 0, 0, { parentId: tree.id, pos: a });
    expect(hangAt({ ...a, y: a.y + 0.03 }, [ballA], tree)).toMatchObject({ ok: false, reason: 'slot_taken', conflictIds: [ballA.id] });
    expect(hangAt(spot(1.2, 1.5), [ballA], tree)).toEqual({ ok: true });
    // An old ornament in slot 1 (x 0.6, y 1) blocks a free one right next to it…
    const inSlot = placed('ball', 0, 0, { parentId: tree.id, slotIndex: 1 });
    expect(hangAt(snapToCone(cone, { x: 0.6, y: 1.02, z: 0 }), [inSlot], tree)).toMatchObject({ ok: false, reason: 'slot_taken' });
    // …and a free one blocks that slot.
    const free = placed('ball', 0, 0, { parentId: tree.id, pos: snapToCone(cone, { x: 0.6, y: 1, z: 0 }) });
    const r = canPlace({ candidate: { itemDefId: 'ball', parentId: tree.id, slotIndex: 1, pos: { x: 0, y: 0, z: 0 }, rot: quatFromYaw(0) }, placements: [tree, free], defs: look, limits });
    expect(r).toMatchObject({ ok: false, reason: 'slot_taken' });
  });

  it('a garland still needs its wrap slot, not a free spot', () => {
    const tree = placed('fir', 0, 0);
    const wrapDef: ItemDef = { ...defs.ball!, id: 'wrap', components: { wrap: true } };
    const r = canPlace({ candidate: { itemDefId: 'wrap', parentId: tree.id, slotIndex: null, pos: spot(1, 0), rot: quatFromYaw(0) }, placements: [tree], defs: (id) => (id === 'wrap' ? wrapDef : look(id)), limits });
    expect(r).toMatchObject({ ok: false, reason: 'bad_slot' });
  });

  it('finds where the aim meets the crown, and snaps nearby points onto it', () => {
    // From 3 m in front, aiming level at 1.2 m: hits the front of the crown.
    const hit = rayHitsCone(cone, { x: 0, y: 1.2, z: 3 }, { x: 0, y: 0, z: -1 })!;
    expect(hit.z).toBeCloseTo(coneRadius(cone, 1.2) + HANG_OUT, 6);
    expect(onHangCone(cone, hit)).toBe(true);
    // Aiming beside the tree misses; aiming above the hanging zone misses too.
    expect(rayHitsCone(cone, { x: 2, y: 1.2, z: 3 }, { x: 0, y: 0, z: -1 })).toBe(null);
    expect(rayHitsCone(cone, { x: 0, y: 2.1, z: 3 }, { x: 0, y: 0, z: -1 })).toBe(null);
    // Looking down at the tree from above: still lands on the near side.
    const d = { x: 0, y: -0.6, z: -0.8 };
    const down = rayHitsCone(cone, { x: 0, y: 3, z: 2.4 }, d);
    expect(down && down.z > 0 && onHangCone(cone, down)).toBe(true);
    expect(onHangCone(cone, snapToCone(cone, { x: 0.1, y: 1, z: 0.9 }))).toBe(true);
  });

  it('holds a few hundred ornaments on a 2.2 m tree', () => {
    const n = hangCapacity(cone);
    expect(n).toBeGreaterThan(150);
    expect(n).toBeLessThan(600);
  });
});
