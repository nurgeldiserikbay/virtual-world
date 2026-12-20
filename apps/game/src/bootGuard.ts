/**
 * Notices when the previous start froze or crashed the page. Such a start
 * can't report itself, so every start leaves a note of how far it got; a note
 * still there next time means that start never finished. It is then reported,
 * and the game starts without its heaviest extras until the next release.
 */
const NOTE = 'vw-boot';
const SAFE = 'vw-safe';
/** The first seconds after the menu is ready draw everything for the first time. */
const SETTLED_MS = 10_000;

export interface BootReport {
  stage: string;
  version: string;
}

let safe = false;
let open = false;

/** Start without the heaviest graphics: the previous start of this version didn't survive. */
export function safeStart(): boolean {
  return safe;
}

/** Call first thing. Returns where the previous start stopped, if it did. */
export function beginBoot(version: string, store: Storage | null = storage()): BootReport | null {
  open = true;
  if (!store) return null;
  try {
    const left = JSON.parse(store.getItem(NOTE) ?? 'null') as BootReport | null;
    // A note from an older version says nothing about this one.
    if (left && left.version === version) store.setItem(SAFE, version);
    safe = store.getItem(SAFE) === version;
    store.setItem(NOTE, JSON.stringify({ stage: 'start', version }));
    return left;
  } catch {
    return null;
  }
}

export function bootStage(stage: string, version: string, store: Storage | null = storage()): void {
  if (!open) return;
  try {
    store?.setItem(NOTE, JSON.stringify({ stage, version }));
  } catch {
    /* storage full or blocked */
  }
}

/** The start went well, or the player left by themselves. */
export function endBoot(store: Storage | null = storage()): void {
  open = false;
  try {
    store?.removeItem(NOTE);
  } catch {
    /* blocked */
  }
}

export function settleBoot(): void {
  window.setTimeout(() => endBoot(), SETTLED_MS);
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
