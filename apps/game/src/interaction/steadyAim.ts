/**
 * Where the player was aiming just before the tap. Pressing a button jerks the
 * phone, and at the foot of a wall 2–3 m away one degree is already ten
 * centimetres: the mark is taken from the moment before.
 */
import { Vector3 } from '@babylonjs/core/Maths/math.vector';

const FROM_MS = 700;
const JERK_MS = 120;
const MIN_SAMPLES = 4;
/** Moving the aim rather than holding it: the latest place is what is meant. */
const HELD_M = 0.5;

export class SteadyAim {
  private readonly seen: { p: Vector3; at: number }[] = [];

  add(p: Vector3 | null, now: number): void {
    if (p) this.seen.push({ p: p.clone(), at: now });
    while (this.seen.length && now - this.seen[0]!.at > FROM_MS) this.seen.shift();
  }

  /** The middle of the places aimed at before the tap; null when the aim wasn't held. */
  take(now: number): Vector3 | null {
    const s = this.seen.filter((x) => now - x.at >= JERK_MS && now - x.at <= FROM_MS).map((x) => x.p);
    if (s.length < MIN_SAMPLES) return null;
    const mid = (f: (p: Vector3) => number): number => {
      const v = s.map(f).sort((a, b) => a - b);
      return v[v.length >> 1]!;
    };
    const m = new Vector3(mid((p) => p.x), mid((p) => p.y), mid((p) => p.z));
    return s.every((p) => Vector3.Distance(p, m) < HELD_M) ? m : null;
  }
}
