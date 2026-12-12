import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { LightReading } from './types';

/**
 * Light of the real world from the camera picture: a 16×12 copy of the video,
 * read a few times a second. Shared by the camera modes (gyroscope, AR Map).
 */
export class VideoLight {
  private probe: CanvasRenderingContext2D | null = null;
  private lastProbe = 0;
  private reading: LightReading | null = null;

  constructor(private readonly video: HTMLVideoElement) {}

  /** Average colour and brightness of the camera picture (at most every 400 ms). */
  read(): LightReading | null {
    const now = performance.now();
    if (now - this.lastProbe < 400 || this.video.readyState < 2) return this.reading;
    this.lastProbe = now;
    try {
      if (!this.probe) {
        const c = document.createElement('canvas');
        c.width = 16;
        c.height = 12;
        this.probe = c.getContext('2d', { willReadFrequently: true });
      }
      const ctx = this.probe;
      if (!ctx) return null;
      ctx.drawImage(this.video, 0, 0, 16, 12);
      const px = ctx.getImageData(0, 0, 16, 12).data;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let i = 0; i < px.length; i += 4) {
        r += px[i]!;
        g += px[i + 1]!;
        b += px[i + 2]!;
      }
      const n = px.length / 4;
      r /= n * 255;
      g /= n * 255;
      b /= n * 255;
      const max = Math.max(r, g, b, 1e-3);
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      // Average colours are greyish: keep only part of the tint.
      const tint = (c: number): number => 0.55 + 0.45 * (c / max);
      this.reading = { color: new Color3(tint(r), tint(g), tint(b)), brightness: Math.min(1, luma * 1.8) };
    } catch {
      this.reading = null;
    }
    return this.reading;
  }
}
