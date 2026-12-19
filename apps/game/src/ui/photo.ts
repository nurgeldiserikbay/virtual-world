import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import { CreateScreenshotUsingRenderTargetAsync } from '@babylonjs/core/Misc/screenshotTools';
import '@babylonjs/core/Shaders/postprocess.vertex';
import '@babylonjs/core/Shaders/pass.fragment';
import type { ModeKind } from '../modes/types';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Draws `src` to fill the target like CSS `object-fit: cover`. */
function drawCover(ctx: CanvasRenderingContext2D, src: CanvasImageSource, sw: number, sh: number, w: number, h: number): void {
  const s = Math.max(w / sw, h / sh);
  const dw = sw * s;
  const dh = sh * s;
  ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

export function watermark(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const size = Math.round(Math.max(14, w * 0.032));
  ctx.font = `700 ${size}px Manrope, system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = size / 3;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  // The address, so whoever sees the picture can find the game.
  ctx.fillText(`✦ ${location.host || 'virtual-world'}`, w - size * 0.8, h - size * 0.7);
  ctx.shadowBlur = 0;
}

/**
 * Takes a photo of what the player sees.
 * Camera mode: the camera video with the scene on top. World tracking in the
 * page: the engine draws the camera picture into the same canvas, so the frame
 * is copied as is. Native WebXR: browsers keep the camera image away from the
 * page, so the scene is drawn over a winter gradient instead.
 */
export async function capturePhoto(opts: {
  engine: AbstractEngine;
  canvas: HTMLCanvasElement;
  camera: Camera;
  mode: ModeKind;
  video: HTMLVideoElement | null;
}): Promise<HTMLCanvasElement> {
  const { engine, canvas, camera, mode, video } = opts;
  const w = canvas.width;
  const h = canvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d')!;

  if (mode === 'ar') {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#2a3a7a');
    g.addColorStop(0.6, '#e7b2c8');
    g.addColorStop(1, '#f4f1fb');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const shot = await CreateScreenshotUsingRenderTargetAsync(engine, camera, { width: w, height: h }, 'image/png', 4, false);
    ctx.drawImage(await loadImage(shot), 0, 0, w, h);
  } else {
    if (mode === 'camera' && video && video.videoWidth) drawCover(ctx, video, video.videoWidth, video.videoHeight, w, h);
    // The engine keeps the drawing buffer, so the last frame can be copied.
    ctx.drawImage(canvas, 0, 0, w, h);
  }
  watermark(ctx, w, h);
  return out;
}

export function toBlob(canvas: HTMLCanvasElement, type = 'image/jpeg', quality = 0.9): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), type, quality));
}

/** Smaller JPEG data URL used as a snapshot preview. */
export function previewDataUrl(canvas: HTMLCanvasElement, maxWidth = 480): string {
  const s = Math.min(1, maxWidth / canvas.width);
  const c = document.createElement('canvas');
  c.width = Math.round(canvas.width * s);
  c.height = Math.round(canvas.height * s);
  c.getContext('2d')!.drawImage(canvas, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

/** Opens the system share sheet with the file, or downloads it. Returns how it went. */
export async function shareOrDownload(blob: Blob, filename: string, title: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], filename, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch {
      return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
