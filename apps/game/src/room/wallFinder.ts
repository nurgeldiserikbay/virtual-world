/**
 * Gathers the room's points (from the 8th Wall engine, or from the depth map
 * of an ARCore phone) and turns them into walls
 * (wallWorker.ts) while the player is choosing where to put something.
 */
import type { MapPoint, RoomGeometry } from '@ar-map/sdk-web';

export interface EnginePoint {
  id: number;
  confidence: number;
  position: { x: number; y: number; z: number };
}

export interface ToWallWorker {
  points: MapPoint[];
  tolM: number;
  minSeen: number;
}

const MAX_POINTS = 1500;
/** Fewer points than this say nothing about walls. */
const MIN_POINTS = 80;
const EVERY_MS = 2000;
const MIN_CONFIDENCE = 0.15;

export class WallFinder {
  private readonly points = new Map<number, MapPoint & { seen: number }>();
  private worker: Worker | null = null;
  private busy = false;
  private sentAt = 0;
  private fresh = 0;

  /** `tolM`: how far off a wall its points may be; a depth map is rougher than tracked points. */
  constructor(
    private readonly onWalls: (g: RoomGeometry) => void,
    private readonly tolM = 0.06,
    /** Points seen fewer times than this are noise. */
    private readonly minSeen = 3,
  ) {}

  /** The tracker lost the room: points from before may no longer line up with new ones. */
  clear(): void {
    this.points.clear();
    this.fresh = 0;
  }

  get size(): number {
    return this.points.size;
  }

  add(points: readonly EnginePoint[], now = performance.now()): void {
    for (const p of points) {
      // The engine pads its list with an empty point.
      if (!p.id || p.confidence < MIN_CONFIDENCE) continue;
      const { x, y, z } = p.position;
      const old = this.points.get(p.id);
      // The map is right-handed, the game's world is not: z is flipped.
      if (old) {
        old.X = [x, y, -z];
        if (++old.seen === this.minSeen) this.fresh++;
      } else {
        this.points.set(p.id, { X: [x, y, -z], seen: 1 });
      }
    }
    // The oldest go first: they are from where the player was before.
    for (const id of this.points.keys()) {
      if (this.points.size <= MAX_POINTS) break;
      this.points.delete(id);
    }
    if (!this.busy && this.points.size >= MIN_POINTS && this.fresh >= 20 && now - this.sentAt > EVERY_MS) this.send(now);
  }

  private send(now: number): void {
    this.sentAt = now;
    this.fresh = 0;
    try {
      if (!this.worker) {
        // The dev server can only serve workers as modules; the build makes a classic one.
        this.worker = import.meta.env.DEV
          ? new Worker(new URL('./wallWorker.ts', import.meta.url), { type: 'module' })
          : new Worker(new URL('./wallWorker.ts', import.meta.url));
        this.worker.onmessage = (e: MessageEvent<RoomGeometry | null>) => {
          this.busy = false;
          if (e.data) this.onWalls(e.data);
        };
        // Without the worker the player can still mark the wall by hand.
        this.worker.onerror = () => (this.busy = true);
      }
      this.busy = true;
      this.worker.postMessage({ points: [...this.points.values()], tolM: this.tolM, minSeen: this.minSeen } satisfies ToWallWorker);
    } catch {
      this.busy = true;
    }
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.busy = true;
  }
}
