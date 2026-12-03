/**
 * A short video of the decorated tree for sharing: a few seconds of exactly
 * what the player sees (the camera picture, the scene, the watermark).
 * The frames are composed on a 2D canvas, so it works the same whether the
 * camera picture is drawn into the 3D canvas (world tracking) or sits in a
 * <video> behind it (camera + gyro).
 */
import { watermark } from './photo';

/** The best format this browser records: MP4 plays everywhere, WebM is the fallback. */
function pickType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const t of ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return null;
}

export function canRecordVideo(): boolean {
  return pickType() !== null && typeof HTMLCanvasElement.prototype.captureStream === 'function';
}

export interface ClipOptions {
  canvas: HTMLCanvasElement;
  /** The camera picture behind the canvas (camera + gyro mode). */
  video?: HTMLVideoElement | null;
  seconds: number;
  /** Called every second with the seconds left. */
  onTick?: (left: number) => void;
}

export async function recordClip(o: ClipOptions): Promise<Blob> {
  const type = pickType();
  if (!type) throw new Error('recording not supported');
  // Up to 720 pixels wide keeps files small enough for messengers.
  const scale = Math.min(1, 720 / Math.min(o.canvas.width, o.canvas.height));
  const w = Math.round((o.canvas.width * scale) / 2) * 2;
  const h = Math.round((o.canvas.height * scale) / 2) * 2;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d')!;
  const stream = out.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 3_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise<void>((r) => (rec.onstop = () => r()));

  let running = true;
  const draw = (): void => {
    if (!running) return;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    const v = o.video;
    if (v && v.readyState >= 2 && v.videoWidth) {
      // Cover, like the page shows it.
      const k = Math.max(w / v.videoWidth, h / v.videoHeight);
      const vw = v.videoWidth * k;
      const vh = v.videoHeight * k;
      ctx.drawImage(v, (w - vw) / 2, (h - vh) / 2, vw, vh);
    }
    ctx.drawImage(o.canvas, 0, 0, w, h);
    watermark(ctx, w, h);
    requestAnimationFrame(draw);
  };
  draw();
  rec.start(500);
  for (let left = o.seconds; left > 0; left--) {
    o.onTick?.(left);
    await new Promise((r) => setTimeout(r, 1000));
  }
  rec.stop();
  await done;
  running = false;
  stream.getTracks().forEach((t) => t.stop());
  return new Blob(chunks, { type: type.split(';')[0] });
}
