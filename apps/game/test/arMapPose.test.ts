import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { buildRoomGeometry } from '@ar-map/sdk-web';
import { cameraInWorld, hintFor, realFloorAt, screenFovY } from '../src/modes/arMapPose';

describe('AR Map mode: camera pose in the game world', () => {
  it('a camera above the marker looking straight down sees the floor centre', () => {
    // ar-map: camera 1.2 m above the marker, graphics axes (−Z forward) turned to look down (−Y):
    // rotation of −90° about +X maps −Z to −Y.
    const s = Math.SQRT1_2;
    const cam = cameraInWorld({ t: [0.3, 1.2, -0.5], q: [-s, 0, 0, s] })!;
    expect(cam.position).toEqual([0.3, 1.2, 0.5]); // z flips into Babylon's left-handed world
    const fwd = Vector3.Forward().applyRotationQuaternion(new Quaternion(...cam.rotation)); // Babylon cameras look +Z
    expect(fwd.x).toBeCloseTo(0, 9);
    expect(fwd.y).toBeCloseTo(-1, 9);
    expect(fwd.z).toBeCloseTo(0, 9);
  });

  it('a level camera looking along ar-map −Z looks along Babylon +Z (into the screen)', () => {
    const cam = cameraInWorld({ t: [0, 1.4, 0], q: [0, 0, 0, 1] })!;
    const fwd = Vector3.Forward().applyRotationQuaternion(new Quaternion(...cam.rotation));
    expect(fwd.z).toBeCloseTo(1, 9);
    const up = Vector3.Up().applyRotationQuaternion(new Quaternion(...cam.rotation));
    expect(up.y).toBeCloseTo(1, 9);
  });

  it('a camera turned left in ar-map is turned left in the game too', () => {
    // +30° about +Y in a right-handed frame turns −Z towards −X (to the left).
    const a = Math.PI / 12;
    const cam = cameraInWorld({ t: [0, 1.4, 0], q: [0, Math.sin(a), 0, Math.cos(a)] })!;
    const fwd = Vector3.Forward().applyRotationQuaternion(new Quaternion(...cam.rotation));
    // Babylon: forward +Z, right +X; turning left means x < 0.
    expect(fwd.x).toBeLessThan(-0.4);
    expect(fwd.z).toBeGreaterThan(0.8);
  });

  it('no pose, no camera', () => {
    expect(cameraInWorld(null)).toBeNull();
  });

  it('rejects a broken pose instead of drawing it', () => {
    expect(() => cameraInWorld({ t: [0, 0, 0], q: [0, 0, 0, 2] })).toThrow();
  });
});

describe('AR Map mode: field of view on screen', () => {
  const fy = 480 / 2 / Math.tan((50 * Math.PI) / 180 / 2); // 50° vertical on a 640×480 picture

  it('a landscape 4:3 picture on a portrait phone keeps its full height', () => {
    // cover: scale by height, the sides are cut, the vertical FOV is the picture's.
    const f = screenFovY(fy, 480, { w: 1280, h: 960 }, { w: 412, h: 860 });
    expect((f * 180) / Math.PI).toBeCloseTo(50, 6);
  });

  it('a portrait picture on a wider screen loses its top and bottom', () => {
    const f = screenFovY(fy, 480, { w: 480, h: 640 }, { w: 800, h: 600 });
    // scale = max(800/480, 600/640) = 1.667: 600 / (640·1.667) = 56 % of the height is shown.
    expect((f * 180) / Math.PI).toBeLessThan(30);
    expect((f * 180) / Math.PI).toBeGreaterThan(25);
  });

  it('falls back to the gyroscope mode FOV on missing data', () => {
    expect(screenFovY(0, 480, { w: 1, h: 1 }, { w: 1, h: 1 })).toBe(1.05);
  });
});

describe('AR Map mode: hints', () => {
  it('asks for the marker, for a slow sweep while the lens is measured, and after a loss', () => {
    expect(hintFor('initializing', 'calibrating')).toBe('armap.calibrate');
    expect(hintFor('initializing', 'prior')).toBe('armap.find');
    expect(hintFor('lost', 'estimated')).toBe('armap.lost');
    expect(hintFor('tracking', 'estimated')).toBeNull();
    expect(hintFor('limited', 'estimated')).toBeNull();
  });
});

describe('realFloorAt', () => {
  // A floor seen all over (map frame), a box 0.4 × 0.5 × 0.4 m standing at map (1, ·, −1).
  const points: { X: [number, number, number]; seen: number }[] = [];
  for (let x = -2; x <= 2.001; x += 0.1) for (let z = -2; z <= 2.001; z += 0.1) points.push({ X: [x, 0, z], seen: 5 });
  for (let y = 0.05; y <= 0.5; y += 0.05)
    for (let a = -0.2; a <= 0.2001; a += 0.05) {
      points.push({ X: [1 + a, y, -1.2], seen: 5 }, { X: [1 + a, y, -0.8], seen: 5 });
      points.push({ X: [0.8, y, -1 + a], seen: 5 }, { X: [1.2, y, -1 + a], seen: 5 });
    }
  const g = buildRoomGeometry(points);

  it('is unknown without geometry', () => {
    expect(realFloorAt(null, 0, 0, 0.2)).toBe('unknown');
  });

  it('finds the real box at the world point with the z flip of poseToEngine', () => {
    expect(realFloorAt(g, 1, 1, 0.15)).toBe('blocked');
    expect(realFloorAt(g, 1, -1, 0.15)).toBe('free');
    expect(realFloorAt(g, -1, 0, 0.15)).toBe('free');
  });
});
