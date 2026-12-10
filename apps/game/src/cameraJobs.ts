/**
 * One gate for everything that reads the camera picture on the main thread:
 * finding the tree's place by room photos, other players' trees, QR markers,
 * room photos, the hand mask. Reading a frame back from the GPU and working
 * on it stalls the frame; two at once on a weak phone is a visible stutter.
 *
 * Rules:
 * - one job at a time; a periodic job that finds the gate taken skips its turn
 *   (it runs again a moment later), a one-off job waits for it;
 * - while the player is placing an item, periodic background work pauses:
 *   aiming and the item following the crosshair come first;
 * - when the game is already slow (under 20 frames a second), periodic
 *   background work pauses too, so it doesn't make things worse.
 * The hand mask is small and the player sees it, so only the first rule
 * applies to it.
 */

export type CameraJob = 'reloc' | 'nearby' | 'qr' | 'room-photo' | 'hand';

/** Jobs the player sees right away: never held back for placing or low FPS. */
const FOREGROUND = new Set<CameraJob>(['hand', 'room-photo']);
/** Below this frame rate background work waits. */
const MIN_FPS = 20;

let running: CameraJob | null = null;
let interacting = false;
let fps: (() => number) | null = null;
const waiters: (() => void)[] = [];
/** How often each job ran or was held back (for diagnostics and tests). */
export const cameraJobStats: Record<string, { ran: number; skipped: number }> = {};

function stat(kind: CameraJob, ran: boolean): void {
  const s = (cameraJobStats[kind] ??= { ran: 0, skipped: 0 });
  if (ran) s.ran++;
  else s.skipped++;
}

/** The player is placing or moving an item right now. */
export function setInteracting(on: boolean): void {
  interacting = on;
}

/** Where to read the current frame rate (the 3D engine's). */
export function setFpsSource(fn: (() => number) | null): void {
  fps = fn;
}

/** The job holding the gate, if any. */
export function cameraBusy(): CameraJob | null {
  return running;
}

/** True when background work should wait (placing, or the game is slow). */
export function backgroundHeld(): boolean {
  if (interacting) return true;
  const f = fps?.();
  return f !== undefined && f > 0 && f < MIN_FPS;
}

/**
 * Runs `fn` when the gate allows; null when a periodic job skipped its turn.
 * `wait: true` for one-off jobs that must happen (a room photo).
 */
export async function cameraJob<T>(kind: CameraJob, fn: () => Promise<T>, opts: { wait?: boolean } = {}): Promise<T | null> {
  // The game is in the background (another app, screen off): no camera work at all.
  if (typeof document !== 'undefined' && document.hidden) {
    stat(kind, false);
    return null;
  }
  if (!FOREGROUND.has(kind) && backgroundHeld()) {
    stat(kind, false);
    return null;
  }
  while (running) {
    if (!opts.wait) {
      stat(kind, false);
      return null;
    }
    await new Promise<void>((r) => waiters.push(r));
  }
  running = kind;
  stat(kind, true);
  try {
    return await fn();
  } finally {
    running = null;
    waiters.shift()?.();
  }
}

/** Forgets the state (tests). */
export function resetCameraJobs(): void {
  running = null;
  interacting = false;
  fps = null;
  waiters.length = 0;
  for (const k of Object.keys(cameraJobStats)) delete cameraJobStats[k];
}
