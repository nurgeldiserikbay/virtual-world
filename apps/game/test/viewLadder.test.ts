import { describe, expect, it, vi } from 'vitest';
import { arRefused, noteArRefused, sdkModeOf, viewLadder, type DeviceCapabilities } from '../src/modes/arSupport';
import { trackingSettings } from '../src/modes/arMapPose';
import { canTrustPose } from '../src/modes/types';

const phone: DeviceCapabilities = { webxr: false, camera: true, orientation: true, touch: true, compute: true };

describe('which views a device is offered', () => {
  it('Android with ARCore: native AR first, the page\'s own tracking behind it', () => {
    expect(viewLadder({ ...phone, webxr: true }, false)).toEqual(['ar', 'slam', 'camera']);
  });
  it('Android without ARCore, iPhone, an ordinary mobile browser: still 6DoF, then the gyroscope', () => {
    expect(viewLadder(phone, false)).toEqual(['slam', 'camera']);
  });
  it('no camera, no https, no gyroscope or a computer: the 3D game', () => {
    for (const c of [{ ...phone, camera: false }, { ...phone, orientation: false }, { ...phone, touch: false }]) expect(viewLadder(c, true)).toEqual(['3d']);
  });
  it('AR Map goes first only when switched on and the browser can run it', () => {
    expect(viewLadder(phone, true)).toEqual(['armap', 'slam', 'camera']);
    expect(viewLadder({ ...phone, webxr: true }, true)).toEqual(['armap', 'ar', 'slam', 'camera']);
    expect(viewLadder({ ...phone, compute: false }, true)).toEqual(['slam', 'camera']);
  });
  it('names the platform mode without claiming depth', () => {
    expect(['ar', 'slam', 'armap', 'camera', '3d', 'room'].map((k) => sdkModeOf(k as never))).toEqual(['STANDARD', 'STANDARD', 'STANDARD', 'LIGHT', 'VIRTUAL', 'VIRTUAL']);
  });
  it('weak phones start tracking on the platform\'s lighter profile', () => {
    expect(trackingSettings(true)).toEqual({ width: 320, adaptive: { targetFps: 20, startLevel: 1 } });
    expect(trackingSettings(false)).toEqual({});
    expect(trackingSettings(true, '?armapWidth=480').width).toBe(480);
    expect(trackingSettings(false, '?armapWidth=9000')).toEqual({});
  });
});

describe('a phone that promised AR and refused it', () => {
  it('is not asked again for three days', () => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
    expect(arRefused(1000)).toBe(false);
    noteArRefused(1000);
    expect(arRefused(2 * 86_400_000)).toBe(true);
    expect(arRefused(4 * 86_400_000)).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('when items may be shown and placed', () => {
  it('a mode\'s own answer wins; otherwise only "lost" hides them', () => {
    expect(canTrustPose(null)).toBe(true);
    expect(canTrustPose({})).toBe(true);
    for (const s of ['initializing', 'tracking', 'limited'] as const) expect(canTrustPose({ worldTracking: () => s })).toBe(true);
    expect(canTrustPose({ worldTracking: () => 'lost' })).toBe(false);
    expect(canTrustPose({ worldTracking: () => 'tracking', contentVisible: () => false })).toBe(false);
  });
});
