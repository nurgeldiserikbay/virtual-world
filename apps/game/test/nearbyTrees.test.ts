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

describe('asking for trees by map cell', async () => {
  const { vi } = await import('vitest');
  const { RemoteRepo } = await import('../src/data/remoteRepo');
  const { cellOf } = await import('@vw/shared');

  it('asks the nine cells around once, again in another cell or after a minute', async () => {
    const { trees } = setup();
    let clock = 0;
    trees.now = () => clock;
    const asked: string[] = [];
    const spy = vi.spyOn(RemoteRepo, 'cellTrees').mockImplementation(async (c: string) => {
      asked.push(c);
      return [];
    });
    await trees.refresh(at(0), null);
    expect(asked).toHaveLength(9);
    expect(asked[0]).toBe(cellOf(at(0).lat, at(0).lng));
    clock = 30_000;
    await trees.refresh(at(5), null);
    expect(asked).toHaveLength(9);
    clock = 61_000;
    await trees.refresh(at(5), null);
    expect(asked).toHaveLength(18);
    clock = 62_000;
    await trees.refresh(at(400), null); // another cell
    expect(asked).toHaveLength(27);
    spy.mockRestore();
  });

  it('asks only the cells its region says hold trees; a region that fails keeps all its cells', async () => {
    const { trees } = setup();
    const own = cellOf(at(0).lat, at(0).lng);
    const asked: string[] = [];
    const cells = vi.spyOn(RemoteRepo, 'cellTrees').mockImplementation(async (c: string) => {
      asked.push(c);
      return [];
    });
    const regions = vi.spyOn(RemoteRepo, 'regionCells').mockImplementation(async () => [own]);
    await trees.refresh(at(0), null);
    expect(asked).toEqual([own]);
    regions.mockImplementation(async () => []);
    trees.now = () => 120_000;
    await trees.refresh(at(0), null);
    expect(asked).toEqual([own]);
    regions.mockRejectedValue(new Error('offline'));
    trees.now = () => 240_000;
    await trees.refresh(at(0), null);
    expect(asked).toHaveLength(10);
    cells.mockRestore();
    regions.mockRestore();
  });

  it('draws the nearest trees only, and keeps them when a cell fails to answer', async () => {
    const { trees } = setup();
    const space = (id: string, north: number) => ({
      id, title: id, ownerName: id, anchor: { ...at(north, 0, 5), headingDeg: 0, createdAt: '' },
      placements: [{ id: `${id}-p`, itemDefId: 'x', parentId: null, slotIndex: null, pos: { x: 0, y: 0, z: 0 }, rot: [0, 0, 0, 1], status: 'placed' }],
    });
    const many = Array.from({ length: 12 }, (_, i) => space(`s${i}`, 10 + i * 5));
    let first = true;
    const spy = vi.spyOn(RemoteRepo, 'cellTrees').mockImplementation(async () => {
      if (first) {
        first = false;
        return many as never;
      }
      return [];
    });
    await trees.refresh(at(0), 't1');
    expect(trees.count).toBe(8); // the 8 nearest
    // Next look: one cell fails, the others are empty: nothing on screen is dropped.
    trees.now = () => 1e9;
    let n = 0;
    spy.mockImplementation(async () => {
      if (n++ === 0) throw new Error('offline');
      return [];
    });
    await trees.refresh(at(0), 't1');
    expect(trees.count).toBe(8);
    spy.mockRestore();
  });
});

describe('islands: scenes stitched together', async () => {
  const { vi } = await import('vitest');
  const { RemoteRepo } = await import('../src/data/remoteRepo');
  const { compose, invert, relative, cellOf } = await import('@vw/shared');
  type P = { x: number; y: number; z: number; yaw: number };
  const ownPose: P = { x: 1, y: 0, z: -2, yaw: 0.4 };
  const place = (island: string, islandPose: P) => ({ cell: cellOf(at(0).lat, at(0).lng), pose: islandPose, island, islandPose, source: 'stitched' as const });
  const space = (id: string, north: number, extra: Record<string, unknown> = {}) => ({
    id, title: id, ownerName: id, anchor: { ...at(north, 0, 5), headingDeg: 0, createdAt: '' }, room: null,
    placements: [{ id: `${id}-p`, itemDefId: 'x', parentId: null, slotIndex: null, pos: { x: 0, y: 0, z: 0 }, rot: [0, 0, 0, 1], status: 'placed' }],
    ...extra,
  });

  it('when the own scene stands exactly, every scene of its island does too, and none is reported as seen', async () => {
    const { trees } = setup();
    const sent: string[] = [];
    let exact = false;
    const ownIn: P = { x: 5, y: 0, z: 2, yaw: -0.2 };
    const bIn: P = { x: 8, y: 0, z: 2.5, yaw: 0.9 };
    trees.own = () => ({ id: 'mine', pose: exact ? ownPose : null, place: place('I', ownIn), anchor: null, storey: null });
    trees.linker = (a, b) => sent.push(`${a}>${b}`);
    const spy = vi.spyOn(RemoteRepo, 'cellTrees').mockImplementation(async (c: string) =>
      c === cellOf(at(0).lat, at(0).lng) ? ([space('mine', 0, { place: place('I', ownIn) }), space('B', 3, { place: place('I', bIn) })] as never) : [],
    );
    await trees.refresh(at(0), 'mine');
    const b = (trees as unknown as { trees: Map<string, { fix: unknown }> }).trees.get('B')!;
    expect(b.fix).toBe(null);
    exact = true;
    trees.ownExact();
    // The island's frame from the own scene, then B where the island has it.
    const want = compose(compose(ownPose, invert(ownIn)), bIn);
    const got = b.fix as { pos: number[]; yaw: number };
    expect(got.pos[0]).toBeCloseTo(want.x, 9);
    expect(got.pos[2]).toBeCloseTo(want.z, 9);
    expect(got.yaw).toBeCloseTo(want.yaw, 9);
    // B is where B is relative to the own scene, exactly as stitched.
    const rel = relative(ownPose, { x: got.pos[0]!, y: got.pos[1]!, z: got.pos[2]!, yaw: got.yaw });
    const stitched = relative(ownIn, bIn);
    expect(rel.x).toBeCloseTo(stitched.x, 9);
    expect(rel.yaw).toBeCloseTo(stitched.yaw, 9);
    expect(sent).toEqual([]);
    spy.mockRestore();
  });

  it('a scene of another island seen directly is reported once, from the own scene', () => {
    const { trees } = setup();
    const sent: { a: string; b: string; pose: P }[] = [];
    trees.own = () => ({ id: 'mine', pose: ownPose, place: null, anchor: null, storey: null });
    trees.linker = (a, b, pose) => sent.push({ a, b, pose });
    trees.ownExact();
    const seen: P = { x: 4, y: 0, z: 1, yaw: -0.3 };
    const priv = trees as unknown as { direct: Map<string, P>; report(id: string): void };
    priv.direct.set('t1', seen);
    priv.report('t1');
    priv.report('t1');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ a: 'mine', b: 't1' });
    const r = relative(ownPose, seen);
    expect(sent[0]!.pose.x).toBeCloseTo(r.x, 9);
    expect(sent[0]!.pose.yaw).toBeCloseTo(r.yaw, 9);
  });

  it('in the player’s own building, trees set up on another floor are not drawn', async () => {
    const { trees } = setup();
    trees.own = () => ({ id: 'mine', pose: null, place: null, anchor: { ...at(0), headingDeg: 0, createdAt: '' }, storey: 5 });
    const spy = vi.spyOn(RemoteRepo, 'cellTrees').mockImplementation(async () => [
      space('upstairs', 5, { room: { storey: 6 } }),
      space('samefloor', 6, { room: { storey: 5 } }),
      space('unknown', 7),
    ] as never);
    await trees.refresh(at(0), 'mine');
    const ids = [...(trees as unknown as { trees: Map<string, unknown> }).trees.keys()].sort();
    expect(ids).toEqual(['samefloor', 'unknown']);
    spy.mockRestore();
  });
});
