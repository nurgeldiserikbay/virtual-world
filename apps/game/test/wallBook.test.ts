import { describe, expect, it } from 'vitest';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { RoomGeometry } from '@ar-map/sdk-web';
import { WallBook } from '../src/room/wallBook';

const eye = new Vector3(0, 1.4, 0);
const ray = (x: number, y: number, z: number) => ({ origin: eye, direction: new Vector3(x, y, z).normalize() });
const geometry = (walls: Partial<RoomGeometry['walls'][number]>[]): RoomGeometry =>
  ({ walls: walls.map((w) => ({ normal: [0, 1], d: -3, from: [-1, -3], to: [1, -3], points: 160, ...w })) }) as unknown as RoomGeometry;

describe('walls for the in-page tracking', () => {
  it('a wall found by the SDK stands in front in game axes (z flipped)', () => {
    const b = new WallBook();
    b.setFound(geometry([{}]));
    const h = b.hit(ray(0, 0.1, 1))!;
    expect(h.point.z).toBeCloseTo(3);
    expect(h.normal.asArray().map((v) => Math.round(v) + 0)).toEqual([0, 0, -1]);
    // Behind the player, past its end, at the floor: no wall.
    expect(b.hit(ray(0, 0, -1))).toBeNull();
    expect(b.hit(ray(2, 0, 1))).toBeNull();
    expect(b.hit(ray(0, -1, 1))).toBeNull();
  });

  it('short or barely seen planes are not walls', () => {
    const b = new WallBook();
    b.setFound(geometry([{ from: [-0.3, -3], to: [0.3, -3] }, { points: 10 }]));
    expect(b.foundCount).toBe(0);
  });

  it('one mark gives a wall facing the player, a second one its direction', () => {
    const b = new WallBook();
    expect(b.mark(new Vector3(0.5, 0, 2), eye)).toBe('placed');
    expect(b.hit(ray(0.5, 0.2, 2))!.point.z).toBeCloseTo(2);
    expect(b.mark(new Vector3(-0.8, 0, 2), eye)).toBe('straightened');
    expect(b.markedCount).toBe(1);
    const h = b.hit(ray(0, 0.2, 2))!;
    expect(h.normal.x).toBeCloseTo(0);
    expect(h.normal.z).toBeCloseTo(-1);
    // Another wall, at a right angle.
    expect(b.mark(new Vector3(2.5, 0, 0), eye)).toBe('placed');
    expect(b.markedCount).toBe(2);
    expect(b.hit(ray(1, 0.1, 0))!.normal.x).toBeCloseTo(-1);
  });
});
