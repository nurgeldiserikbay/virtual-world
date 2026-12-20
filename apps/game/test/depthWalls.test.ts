import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import '@babylonjs/core/Culling/ray';
import { buildRoomGeometry, type MapPoint } from '@ar-map/sdk-web';
import { pointAt } from '../src/modes/arDepth';
import { depthPoints } from '../src/modes/depthGrid';
import { WallBook } from '../src/room/wallBook';

const FLOOR = -0.2;
/** A bare room: floor, a wall 2.5 m ahead, a wall 1.8 m to the right. Distance along `dir` from `o`. */
function cast(o: Vector3, dir: Vector3): number {
  const t: number[] = [];
  if (dir.y < 0) t.push((FLOOR - o.y) / dir.y);
  if (dir.z > 0) t.push((2.5 - o.z) / dir.z);
  if (dir.x > 0) t.push((1.8 - o.x) / dir.x);
  return t.length ? Math.min(...t) : 0;
}

/** Looks around the room with a depth map that is `noise` (share of the distance) wrong, in smooth blobs. */
function look(noise: number): MapPoint[] {
  const scene = new Scene(new NullEngine({ renderWidth: 360, renderHeight: 780, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 }));
  const cam = new FreeCamera('c', new Vector3(0, 1.2, 0), scene);
  cam.fov = 1.1;
  cam.minZ = 0.05;
  const all = new Map<number, MapPoint>();
  for (let i = 0; i < 44; i++) {
    cam.position.set(Math.sin(i / 4) * 0.2, 1.2, 0);
    cam.rotation.set(0.15 * Math.sin(i / 3), -0.4 + i * 0.05, 0);
    cam.computeWorldMatrix();
    cam.getViewMatrix(true);
    cam.getProjectionMatrix(true);
    const fwd = cam.getForwardRay(1).direction;
    const depthAt = (x: number, y: number): number => {
      const p = pointAt(cam, x, y, 1).subtract(cam.globalPosition);
      const dir = p.normalizeToNew();
      const d = cast(cam.globalPosition, dir) * Vector3.Dot(dir, fwd);
      return d * (1 + noise * Math.sin(x * 9 + i * 1.7) * Math.cos(y * 7 + i * 2.3));
    };
    for (const p of depthPoints(cam, depthAt, FLOOR)) all.set(p.id, { X: [p.position.x, p.position.y, -p.position.z], seen: (all.get(p.id)?.seen ?? 0) + 1 });
  }
  scene.dispose();
  return [...all.values()];
}

describe('walls from the depth map of an ARCore phone', () => {
  for (const noise of [0, 0.03]) {
    it(`finds a bare wall, depth ${noise * 100}% off`, () => {
      const book = new WallBook();
      book.setFound(buildRoomGeometry(look(noise), { floorY: 0, planeTolM: 0.08, minSeen: 2 }));
      const h = book.hit({ origin: new Vector3(0, 1.2, 0), direction: new Vector3(0, 0.1, 1).normalize() }, FLOOR)!;
      expect(h).not.toBeNull();
      expect(Math.abs(h.point.z - 2.5)).toBeLessThan(0.12);
      expect(h.normal.z).toBeLessThan(-0.98);
      const side = book.hit({ origin: new Vector3(0, 1.2, 1), direction: new Vector3(1, 0, 0) }, FLOOR);
      expect(side).not.toBeNull();
      expect(Math.abs(side!.point.x - 1.8)).toBeLessThan(0.15);
    });
  }
});
