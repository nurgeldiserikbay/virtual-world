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
  /** How many of the tracker's points lie on it (found walls). */
  points?: number;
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
/** Few points on a short stretch: a curtain or a cupboard door, or a wall whose direction is still a guess (tens of degrees off). */
const FOUND_MIN_SPAN = 1.2;
const FOUND_MIN_POINTS = 80;
/** How far a marked wall reaches to both sides of its marks. */
const MARKED_HALF = 4;
/** Planes facing the same way this close together are one wall. */
const TWIN_M = 0.45;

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
    const planes = g.walls.flatMap((w): Plane[] => {
      const half = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) / 2;
      if (half * 2 < FOUND_MIN_SPAN || w.points < FOUND_MIN_POINTS) return [];
      return [{ nx: w.normal[0], nz: -w.normal[1], d: w.d, x: (w.from[0] + w.to[0]) / 2, z: -(w.from[1] + w.to[1]) / 2, half: half + FOUND_MARGIN, points: w.points }];
    });
    // Rough points give one wall several times, a hand apart: the aim would
    // jump between them. The best-supported one stands for all.
    const kept: Plane[] = [];
    for (const p of planes.sort((a, b) => b.points! - a.points!)) {
      const twin = kept.find((k) => sameWall(k, p));
      if (twin) widen(twin, p);
      else kept.push(p);
    }
    // And a wall known from before stays where it was unless clearly more supports the new place.
    this.found = kept.map((p) => {
      const old = this.found.find((o) => sameWall(o, p));
      if (!old || p.points! > old.points! * 1.2) return p;
      widen(old, p);
      return old;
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
    // A found wall passing close by knows the direction better than "facing the player".
    const near = this.found.find((w) => Math.abs(w.nx * p.x + w.nz * p.z - w.d) < TWIN_M && (w.nx * dx + w.nz * dz) / len > 0.6);
    const plane: Plane = { ...facing(near ?? { nx: dx / len, nz: dz / len }, p, from), x: p.x, z: p.z, half: MARKED_HALF };
    this.marked.push(plane);
    this.lastMark = { x: p.x, z: p.z, plane, straight: false };
    return 'placed';
  }

  /** The nearest wall under the aim. Where the player marked a wall, that mark wins over a found one close to it. */
  hit(ray: AimRay, floorY = 0): { point: Vector3; normal: Vector3; marked: boolean } | null {
    const marked = nearest(this.marked, ray, floorY);
    const found = nearest(this.found, ray, floorY);
    const best = marked && found ? (found.t < marked.t - 0.6 ? found : marked) : (marked ?? found);
    if (!best) return null;
    return { point: ray.origin.add(ray.direction.scale(best.t)), normal: new Vector3(best.plane.nx, 0, best.plane.nz), marked: best === marked };
  }

  /**
   * The player moves the wall that goes through `point`: `by` metres towards
   * the room (or away from it, below zero). From now on it is a marked one.
   */
  nudge(point: Vector3, normal: Vector3, by: number): void {
    const len = Math.hypot(normal.x, normal.z) || 1;
    const nx = normal.x / len;
    const nz = normal.z / len;
    const x = point.x + nx * by;
    const z = point.z + nz * by;
    const moved: Plane = { nx, nz, d: nx * x + nz * z, x, z, half: MARKED_HALF };
    this.marked = this.marked.filter((m) => !sameWall(m, moved));
    this.marked.push(moved);
    this.lastMark = null;
  }
}

function sameWall(a: Plane, b: Plane): boolean {
  return a.nx * b.nx + a.nz * b.nz > 0.9 && Math.abs(a.nx * b.x + a.nz * b.z - a.d) < TWIN_M;
}

/** Makes `a` reach as far as `b` does. */
function widen(a: Plane, b: Plane): void {
  const along = (b.x - a.x) * -a.nz + (b.z - a.z) * a.nx;
  a.half = Math.max(a.half, Math.abs(along) + b.half);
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
