/**
 * The real walls the player can decorate, for views whose tracker doesn't
 * report surfaces itself (8th Wall, ar-map):
 *  - found: vertical planes the ar-map SDK fitted to the tracker's points.
 *    They need texture (wallpaper, pictures, furniture), so a plain wall may
 *    never show up;
 *  - marked: the player aims at the foot of the wall and presses "Wall here".
 *    One mark gives a wall facing the player; a second mark further along the
 *    same wall gives its exact direction.
 * World axes of the game (Babylon: y up, left-handed).
 */
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { RoomGeometry } from '@ar-map/sdk-web';

interface Plane {
  /** Unit horizontal normal, towards the side the player is on. */
  nx: number;
  nz: number;
  /** nx·x + nz·z = d on the wall. */
  d: number;
  /** Middle of the known part and how far it reaches to both sides. */
  x: number;
  z: number;
  half: number;
}

/** The parts of a ray the wall test needs (a Babylon Ray has them). */
export interface AimRay {
  origin: Vector3;
  direction: Vector3;
}

/** Decorations go no higher than this, and a wall further than this isn't aimed at. */
const MAX_Y = 3.5;
const MAX_DIST = 8;
/** A found wall goes on a little past the points seen on it. */
const FOUND_MARGIN = 0.8;
/** Few points on a short stretch: more likely a curtain or a cupboard door than a wall. */
const FOUND_MIN_SPAN = 1.2;
const FOUND_MIN_POINTS = 25;
/** How far a marked wall reaches to both sides of its marks. */
const MARKED_HALF = 4;

export class WallBook {
  private found: Plane[] = [];
  private marked: Plane[] = [];
  private lastMark: { x: number; z: number; plane: Plane; straight: boolean } | null = null;

  get foundCount(): number {
    return this.found.length;
  }

  get markedCount(): number {
    return this.marked.length;
  }

  /** Walls from the SDK (map axes: right-handed, so z is flipped). */
  setFound(g: RoomGeometry): void {
    this.found = g.walls.flatMap((w) => {
      const half = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) / 2;
      if (half * 2 < FOUND_MIN_SPAN || w.points < FOUND_MIN_POINTS) return [];
      return [{ nx: w.normal[0], nz: -w.normal[1], d: w.d, x: (w.from[0] + w.to[0]) / 2, z: -(w.from[1] + w.to[1]) / 2, half: half + FOUND_MARGIN }];
    });
  }

  /** The player pressed "Wall here" aiming at `p`, where the wall meets the floor. */
  mark(p: Vector3, from: Vector3): 'placed' | 'straightened' {
    const last = this.lastMark;
    if (last) {
      const dx = p.x - last.x;
      const dz = p.z - last.z;
      const len = Math.hypot(dx, dz);
      // Along the wall marked before (within 45° of it): the two marks give its line.
      const across = len ? Math.abs(dx * last.plane.nx + dz * last.plane.nz) / len : 1;
      // Seen from the same side as that wall: around a corner it is another wall.
      const away = Math.hypot(from.x - p.x, from.z - p.z) || 1;
      const same = ((from.x - p.x) * last.plane.nx + (from.z - p.z) * last.plane.nz) / away > 0.5;
      if (len >= 0.4 && len <= 6 && same && across < (last.straight ? 0.35 : Math.SQRT1_2)) {
        last.straight = true;
        Object.assign(last.plane, facing({ nx: -dz / len, nz: dx / len }, p, from), { x: (p.x + last.x) / 2, z: (p.z + last.z) / 2, half: MARKED_HALF + len / 2 });
        return 'straightened';
      }
    }
    const dx = from.x - p.x;
    const dz = from.z - p.z;
    const len = Math.hypot(dx, dz) || 1;
    const plane: Plane = { ...facing({ nx: dx / len, nz: dz / len }, p, from), x: p.x, z: p.z, half: MARKED_HALF };
    this.marked.push(plane);
    this.lastMark = { x: p.x, z: p.z, plane, straight: false };
    return 'placed';
  }

  /** The nearest wall under the aim. Where the player marked a wall, that mark wins over a found one close to it. */
  hit(ray: AimRay, floorY = 0): { point: Vector3; normal: Vector3 } | null {
    const marked = nearest(this.marked, ray, floorY);
    const found = nearest(this.found, ray, floorY);
    const best = marked && found ? (found.t < marked.t - 0.6 ? found : marked) : (marked ?? found);
    if (!best) return null;
    return { point: ray.origin.add(ray.direction.scale(best.t)), normal: new Vector3(best.plane.nx, 0, best.plane.nz) };
  }
}

function facing(n: { nx: number; nz: number }, p: Vector3, from: Vector3): { nx: number; nz: number; d: number } {
  const s = n.nx * (from.x - p.x) + n.nz * (from.z - p.z) < 0 ? -1 : 1;
  const nx = n.nx * s;
  const nz = n.nz * s;
  return { nx, nz, d: nx * p.x + nz * p.z };
}

function nearest(planes: readonly Plane[], ray: AimRay, floorY: number): { plane: Plane; t: number } | null {
  const { origin: o, direction: v } = ray;
  let best: { plane: Plane; t: number } | null = null;
  for (const plane of planes) {
    const speed = plane.nx * v.x + plane.nz * v.z;
    // Only from the front, and not along the wall.
    if (speed > -0.05) continue;
    const t = (plane.d - plane.nx * o.x - plane.nz * o.z) / speed;
    if (t < 0.15 || t > MAX_DIST || (best && t >= best.t)) continue;
    const y = o.y + v.y * t - floorY;
    if (y < 0.03 || y > MAX_Y) continue;
    const along = (o.x + v.x * t - plane.x) * -plane.nz + (o.z + v.z * t - plane.z) * plane.nx;
    if (Math.abs(along) > plane.half) continue;
    best = { plane, t };
  }
  return best;
}
