import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Ray } from '@babylonjs/core/Culling/ray';
import type { ItemDef } from '@vw/shared';
import type { RoomGeometry } from '@ar-map/sdk-web';
import { RopePlacer, type RopeContext } from '../src/interaction/ropePlacer';
import type { ViewMode } from '../src/modes/types';
import { SteadyAim } from '../src/interaction/steadyAim';
import { WallBook } from '../src/room/wallBook';

type Hit = { point: Vector3; normal: Vector3 } | null;

function setUp() {
  const scene = new Scene(new NullEngine());
  const root = new TransformNode('root', scene);
  // The space is turned and moved, as after placing the tree.
  root.position.set(0.5, 0, 1);
  root.rotation.y = 0.7;
  const now = { dir: new Vector3(0, 0, 1), hit: null as Hit };
  const eye = new Vector3(0, 1.4, 0);
  const mode = {
    aimRay: () => new Ray(eye, now.dir.normalizeToNew(), 60),
    surfaceHit: () => now.hit,
    floorPoint: () => null,
    floorY: () => 0,
    markWall: () => 'placed',
    worldTracking: () => 'tracking',
  } as unknown as ViewMode;
  const renderer = { colliders: () => [], hideRope: () => undefined } as unknown as RopeContext['renderer'];
  const ropes = new RopePlacer({ scene, root, renderer, defs: () => undefined, mode: () => mode, placements: () => [] });
  ropes.start({ id: 'r' } as ItemDef, { kind: 'lights', colors: ['#fff'], lengths: [5] } as never, 5, null);
  const aim = (x: number, y: number, hit: Hit): void => {
    now.dir = new Vector3(x, y - 1.4, 2.5);
    now.hit = hit;
    ropes.update(0.016);
  };
  const world = (i: number): Vector3 => {
    const p = ropes.state!.points[i]!;
    return Vector3.TransformCoordinates(new Vector3(p.x, p.y, p.z), root.computeWorldMatrix(true));
  };
  return { ropes, aim, world };
}
const wall = (x: number, y: number, z = 2.5): Hit => ({ point: new Vector3(x, y, z), normal: new Vector3(0, 0, -1) });

describe('hanging a garland on a real wall', () => {
  it('the first end does not go on the floor: the wall is asked for', () => {
    const { ropes, aim } = setUp();
    aim(0, 0.2, { point: new Vector3(0, 0, 3), normal: Vector3.Up() });
    expect(ropes.state).toMatchObject({ needWall: true, valid: false });
  });

  it('once pinned to a wall the next ends stay on it, whatever the phone sees there', () => {
    const { ropes, aim, world } = setUp();
    aim(-1, 1.9, wall(-1, 1.9));
    expect(ropes.attach()).toBe(true);
    // Nothing seen; the floor seen through the wall; the same wall seen half a metre off.
    for (const hit of [null, { point: new Vector3(1.5, 0, 6), normal: Vector3.Up() }, wall(1.2, 1.9, 3)]) {
      aim(1, 1.9, hit);
      expect(ropes.state!.valid).toBe(true);
      expect(ropes.attach()).toBe(true);
      expect(world(1).z).toBeCloseTo(2.48);
      expect(world(1).x).toBeCloseTo(1, 1);
      ropes.undo();
    }
  });

  it('a wall round the corner is another wall', () => {
    const { ropes, aim, world } = setUp();
    aim(0, 1.9, wall(0, 1.9));
    ropes.attach();
    aim(2, 1.9, { point: new Vector3(1.2, 1.7, 1.5), normal: new Vector3(-1, 0, 0) });
    ropes.attach();
    expect(world(1).x).toBeCloseTo(1.18);
  });

  it('one wall seen as several is one, and it does not jump', () => {
    const b = new WallBook();
    const g = (ds: [number, number][]): RoomGeometry => ({ walls: ds.map(([z, points]) => ({ normal: [0, 1], d: -z, from: [-1, -z], to: [1, -z], points })) }) as unknown as RoomGeometry;
    const at = (): number => b.hit({ origin: new Vector3(0, 1.4, 0), direction: new Vector3(0, 0, 1) })!.point.z;
    b.setFound(g([[2.3, 90], [2.5, 200], [2.7, 100]]));
    expect(b.foundCount).toBe(1);
    expect(at()).toBeCloseTo(2.5);
    b.setFound(g([[2.6, 220]]));
    expect(at()).toBeCloseTo(2.5);
    b.setFound(g([[2.6, 400]]));
    expect(at()).toBeCloseTo(2.6);
  });

  it('moving the wall takes the pinned ends along', () => {
    const { ropes, aim, world } = setUp();
    aim(-1, 1.9, wall(-1, 1.9));
    ropes.attach();
    const at = ropes.nudgeWall(-0.3)!;
    expect(at.normal.z).toBeCloseTo(-1);
    expect(world(0).z).toBeCloseTo(2.78);
    expect(world(0).x).toBeCloseTo(-1, 1);
    aim(1, 1.9, null);
    ropes.attach();
    expect(world(1).z).toBeCloseTo(2.78);
    // And the mode knows it too.
    const b = new WallBook();
    b.mark(new Vector3(0, 0, 2.5), new Vector3(0, 1.4, 0));
    b.nudge(new Vector3(0, 0, 2.5), new Vector3(0, 0, -1), -0.3);
    expect(b.markedCount).toBe(1);
    expect(b.hit({ origin: new Vector3(0, 1.4, 0), direction: new Vector3(0, 0, 1) })!.point.z).toBeCloseTo(2.8);
  });

  it('the mark is where the aim was before the tap jerked the phone', () => {
    const a = new SteadyAim();
    for (let t = 0; t <= 600; t += 30) a.add(new Vector3(0.01 * Math.sin(t), 0, t > 510 ? 2.9 : 2.5), t);
    expect(a.take(600)!.z).toBeCloseTo(2.5);
    const moving = new SteadyAim();
    for (let t = 0; t <= 600; t += 30) moving.add(new Vector3(t / 200, 0, 2.5), t);
    expect(moving.take(600)).toBeNull();
  });
});
