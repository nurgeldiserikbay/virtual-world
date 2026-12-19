/**
 * What this phone and browser can do, asked at run time and never guessed from
 * the phone's model, and the order in which the game tries its views.
 * The WebXR code and the ar-map SDK are not loaded for this.
 */
import type { ModeKind } from './types';

export interface DeviceCapabilities {
  /** Native AR in the browser (WebXR immersive-ar: Android with ARCore). */
  webxr: boolean;
  /** The page can ask for a camera (https, API present). */
  camera: boolean;
  orientation: boolean;
  /** A phone or a tablet, not a computer. */
  touch: boolean;
  /** Workers and WebAssembly: what ar-map tracking needs besides the camera. */
  compute: boolean;
}

/** Whether the browser offers native AR (WebXR). */
export async function isArSupported(): Promise<boolean> {
  const xr = (navigator as Navigator & { xr?: { isSessionSupported(mode: string): Promise<boolean> } }).xr;
  if (!xr) return false;
  try {
    return await xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

const REFUSED_KEY = 'vw-ar-refused';
/** ARCore and Chrome get updates, so a phone that refused is asked again after this. */
const REFUSED_MS = 3 * 86_400_000;

/**
 * Some phones (Redmi Note 13 Pro 4G) say they support AR and then refuse every
 * session. Asking each time costs the player seconds before the camera opens.
 */
export function arRefused(now = Date.now()): boolean {
  try {
    const at = Number(localStorage.getItem(REFUSED_KEY));
    return at > 0 && now - at < REFUSED_MS;
  } catch {
    return false;
  }
}

export function noteArRefused(now = Date.now()): void {
  try {
    localStorage.setItem(REFUSED_KEY, String(now));
  } catch {
    /* private mode: asked again next time */
  }
}

export function deviceCapabilities(webxr: boolean): DeviceCapabilities {
  return {
    webxr,
    camera: !!navigator.mediaDevices?.getUserMedia,
    orientation: 'DeviceOrientationEvent' in window,
    touch: matchMedia('(pointer: coarse)').matches,
    compute: typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined',
  };
}

/**
 * The views to try, best first. Real AR needs something to aim with and a
 * camera; without them the game is the 3D view, which every device can show.
 *  ar      6DoF, ARCore through WebXR
 *  slam    6DoF in the page (iPhone, Android without ARCore)
 *  camera  the camera with the gyroscope: turning only
 *  armap   ar-map tracking from the printed marker; only when switched on
 */
export function viewLadder(c: DeviceCapabilities, armapOn: boolean): ModeKind[] {
  const inPage = c.touch && c.camera && c.orientation;
  if (!c.webxr && !inPage) return ['3d'];
  const ladder: ModeKind[] = [];
  if (armapOn && c.camera && c.compute) ladder.push('armap');
  if (c.webxr) ladder.push('ar');
  if (c.camera) ladder.push('slam', 'camera');
  return ladder;
}

/** The view in the platform's words (sdk-v1, capability negotiation). Depth is not claimed, so never FULL. */
export function sdkModeOf(kind: ModeKind): 'STANDARD' | 'LIGHT' | 'VIRTUAL' {
  if (kind === 'ar' || kind === 'slam' || kind === 'armap') return 'STANDARD';
  return kind === 'camera' ? 'LIGHT' : 'VIRTUAL';
}
