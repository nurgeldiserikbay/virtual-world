import { describe, expect, it } from 'vitest';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import {
  averageMarker,
  localToWorld,
  markerPose,
  matrixPose,
  pixelRay,
  pointToLocal,
  poseMatrix,
  rayPlane,
  rootFromMarker,
  rootFromTwoPoints,
  worldToLocal,
  type RootPose,
} from '../src/room/geometry';

const close = (a: Vector3, b: Vector3, d = 1e-4) => expect(Vector3.Distance(a, b)).toBeLessThan(d);
const angle = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

describe('room geometry', () => {
  // The tree was set up in one session, the phone comes back in another with a new world frame.
  const first: RootPose = { pos: new Vector3(0.4, -1.3, 2.1), yaw: 0.6 };
  const again: RootPose = { pos: new Vector3(-3, -1.25, -0.7), yaw: -2.2 };

  it('two floor points bring the root back', () => {
    const a = pointToLocal(new Vector3(1, -1.3, 2.5), first);
    const b = pointToLocal(new Vector3(3.2, -1.3, 1.1), first);
    const A = Vector3.TransformCoordinates(new Vector3(a.x, a.y, a.z), Matrix.Compose(Vector3.One(), Quaternion.FromEulerAngles(0, again.yaw, 0), again.pos));
    const B = Vector3.TransformCoordinates(new Vector3(b.x, b.y, b.z), Matrix.Compose(Vector3.One(), Quaternion.FromEulerAngles(0, again.yaw, 0), again.pos));
    const r = rootFromTwoPoints(a, b, A, B);
    close(r.pos, again.pos);
    expect(angle(r.yaw, again.yaw)).toBeLessThan(1e-6);
    expect(r.stretch).toBeCloseTo(1, 6);
  });

  it('a marker on the wall brings the root back', () => {
    const wall = Matrix.Compose(Vector3.One(), Quaternion.FromEulerAngles(-Math.PI / 2, 1.1, 0), new Vector3(2, -0.2, 3));
    const local = worldToLocal(wall, first);
    // Saved and loaded as JSON.
    const saved = poseMatrix(JSON.parse(JSON.stringify(matrixPose(local))));
    const seen = localToWorld(saved, again);
    const r = rootFromMarker(saved, seen);
    close(r.pos, again.pos);
    expect(angle(r.yaw, again.yaw)).toBeLessThan(1e-5);
  });

  it('finds the marker pose from its corners', () => {
    // A 20 cm marker on a wall facing -z, top edge along +x.
    const c = new Vector3(1, 1.5, 4);
    const h = 0.1;
    const corners = [c.add(new Vector3(-h, h, 0)), c.add(new Vector3(h, h, 0)), c.add(new Vector3(h, -h, 0)), c.add(new Vector3(-h, -h, 0))];
    const { matrix, size } = markerPose(corners, new Vector3(0, 0, -1));
    expect(size).toBeCloseTo(0.2, 6);
    close(matrix.getTranslation(), c);
    close(Vector3.TransformNormal(Vector3.Right(), matrix), new Vector3(1, 0, 0));
    close(Vector3.TransformNormal(Vector3.Up(), matrix), new Vector3(0, 0, -1));
    // The same marker seen twice averages to itself.
    const avg = averageMarker([matrix, matrix]);
    close(avg.getTranslation(), c);
  });

  it('turns pixels into rays and hits the wall', () => {
    const cam = { position: new Vector3(0, 1.5, 0), rotation: Quaternion.Identity(), fx: 500, fy: 500, cx: 320, cy: 240 };
    const mid = pixelRay(cam, 320, 240);
    close(mid.dir, new Vector3(0, 0, 1));
    // Upper-right pixel goes right and up.
    const ur = pixelRay(cam, 820, -260);
    expect(ur.dir.x).toBeGreaterThan(0);
    expect(ur.dir.y).toBeGreaterThan(0);
    const hit = rayPlane(ur.origin, ur.dir, new Vector3(0, 0, 4), new Vector3(0, 0, -1))!;
    close(hit, new Vector3(4, 5.5, 4));
  });
});
