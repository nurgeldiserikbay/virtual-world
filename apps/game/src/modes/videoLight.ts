import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { LightEstimator, shadowSettings } from '@ar-map/sdk-web/light';
import type { LightReading } from './types';

/** Camera pose in the ar-map map frame, graphics axes (x right, y up, looking along −z): mapFromCamera. */
export interface MapCameraPose {
  t: [number, number, number];
  q: [number, number, number, number];
}

const W = 64;
const H = 48;
/** Horizontal field of view assumed for the phone camera when the mode does not know it. */
const HFOV_DEG = 65;

/**
 * Light of the real world from the camera picture, by the ar-map platform's
 * LightEstimator (shared by the camera modes: gyroscope, AR Map). A small
 * copy of the video is read a few times a second. With the camera pose (AR
 * Map mode) the estimator also learns where the main light (window, lamp)
 * is once the player has looked around, and the sun of the scene follows it.
 */
export class VideoLight {
  private probe: CanvasRenderingContext2D | null = null;
  private lastProbe = 0;
  private reading: LightReading | null = null;
  private readonly est = new LightEstimator();

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly pose: (() => MapCameraPose | null) | null = null,
  ) {}

  /** Colour, brightness and (when known) direction of the room's light (at most every 250 ms). */
  read(): LightReading | null {
    const now = performance.now();
    if (now - this.lastProbe < 250 || this.video.readyState < 2) return this.reading;
    this.lastProbe = now;
    try {
      if (!this.probe) {
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        this.probe = c.getContext('2d', { willReadFrequently: true });
      }
      const ctx = this.probe;
      if (!ctx) return null;
      ctx.drawImage(this.video, 0, 0, W, H);
      const px = ctx.getImageData(0, 0, W, H).data;
      const p = this.pose?.() ?? null;
      this.est.push(px, W, H, now, p ? camFromMap(p) : null, HFOV_DEG);
      const e = this.est.estimate();
      const s = shadowSettings(e);
      this.reading = {
        color: new Color3(e.color[0], e.color[1], e.color[2]),
        // intensity ≈ 0.5 for an average room picture → brightness ≈ 0.8, as the game's lights expect.
        brightness: Math.min(1, e.intensity * 1.6),
        // Map frame (right-handed) → the game's left-handed world: z flips.
        direction: s.directional ? new Vector3(s.shineDir[0], s.shineDir[1], -s.shineDir[2]) : undefined,
      };
    } catch {
      this.reading = null;
    }
    return this.reading;
  }
}

/** cam_from_map in computer-vision camera axes (x right, y down, z forward) from a graphics-axes mapFromCamera pose. */
export function camFromMap(p: MapCameraPose): { R: number[]; t: [number, number, number] } {
  const [x, y, z, w] = p.q;
  // Rotation map ← camera (graphics axes), row-major.
  const m = [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
  // CV axes: y and z of the graphics camera flipped; R = (m · diag(1, −1, −1))ᵀ.
  const R = [m[0]!, m[3]!, m[6]!, -m[1]!, -m[4]!, -m[7]!, -m[2]!, -m[5]!, -m[8]!];
  const [tx, ty, tz] = p.t;
  return { R, t: [-(R[0]! * tx + R[1]! * ty + R[2]! * tz), -(R[3]! * tx + R[4]! * ty + R[5]! * tz), -(R[6]! * tx + R[7]! * ty + R[8]! * tz)] };
}
