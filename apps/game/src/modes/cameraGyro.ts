import { openCamera, playPicture } from './cameraOpen';
import { DeviceOrientationCamera } from '@babylonjs/core/Cameras/deviceOrientationCamera';
import '@babylonjs/core/Cameras/Inputs/freeCameraDeviceOrientationInput';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents';
import type { Ray } from '@babylonjs/core/Culling/ray';
import '@babylonjs/core/Culling/ray';
import type { Scene } from '@babylonjs/core/scene';
import { rayFloorIntersection, type LightReading, type ViewMode } from './types';
import { VideoLight } from './videoLight';

/** Height of the phone above the floor when the player stands. */
export const EYE_HEIGHT = 1.4;

/**
 * Fallback for devices without WebXR AR (e.g. iPhone Safari): the back camera
 * video is shown behind a transparent canvas, and the virtual camera follows
 * the gyroscope. Only rotation is tracked (3 DoF): the player stands still.
 */
/** Farthest floor point (metres) the crosshair can pick. */
const MAX_FLOOR_M = 8;

export class CameraGyroMode implements ViewMode {
  readonly kind = 'camera' as const;
  readonly aimsWithCentre = true;
  readonly needsAnchor = true;
  readonly camera: DeviceOrientationCamera;
  onTap: (() => void) | null = null;
  onCameraLost: (() => void) | null = null;
  private stream: MediaStream | null = null;
  private readonly obs;
  /** A tiny copy of the camera picture, read a few times a second for its light. */
  private readonly lightProbe: VideoLight;
  /** The player's hand hides the decorations (same network as in full AR). */
  private hand: import('./handOccluder').HandOccluder | null = null;
  private grabCtx: CanvasRenderingContext2D | null = null;
  private disposed = false;

  private constructor(
    private readonly scene: Scene,
    private readonly video: HTMLVideoElement,
  ) {
    const cam = new DeviceOrientationCamera('camGyro', new Vector3(0, EYE_HEIGHT, 0), scene);
    // Only the gyroscope drives the camera: no dragging, no keys.
    cam.inputs.clear();
    cam.inputs.addDeviceOrientation();
    cam.minZ = 0.05;
    cam.fov = 1.05; // roughly a phone's back camera in portrait
    cam.attachControl(true);
    scene.activeCamera = cam;
    this.camera = cam;
    this.lightProbe = new VideoLight(video);
    this.obs = scene.onPointerObservable.add((info) => {
      if (info.type === PointerEventTypes.POINTERTAP) this.onTap?.();
    });
  }

  static async create(scene: Scene, video: HTMLVideoElement): Promise<CameraGyroMode> {
    const mode = new CameraGyroMode(scene, video);
    try {
      mode.stream = await openCamera({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      mode.stream.getVideoTracks()[0]?.addEventListener('ended', () => !mode.disposed && mode.onCameraLost?.());
      video.srcObject = mode.stream;
      video.hidden = false;
      await playPicture(video);
    } catch (e) {
      mode.dispose();
      throw new Error('camera unavailable', { cause: e });
    }
    // The hand network loads a moment later: the camera picture comes first.
    window.setTimeout(() => void mode.startHand(), 1500);
    return mode;
  }

  private async startHand(): Promise<void> {
    try {
      const { HandOccluder, handOcclusionWanted } = await import('./handOccluder');
      if (this.disposed || !handOcclusionWanted()) return;
      // No depth here: blobs coming in from the screen edge are taken as hands.
      this.hand = new HandOccluder(this.scene, this, 140);
    } catch {
      this.hand = null;
    }
  }

  /**
   * A small copy of exactly the part of the camera picture the screen shows
   * (the video is shown with object-fit: cover, so its sides or top are cut).
   */
  async grabSmall(maxWidth: number): Promise<ImageData | null> {
    const v = this.video;
    if (this.disposed || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return null;
    const sw = v.clientWidth || innerWidth;
    const sh = v.clientHeight || innerHeight;
    const scale = Math.max(sw / v.videoWidth, sh / v.videoHeight);
    const cw = sw / scale;
    const ch = sh / scale;
    const w = Math.max(1, Math.min(maxWidth, Math.round(cw)));
    const h = Math.max(1, Math.round((w * ch) / cw));
    if (!this.grabCtx) this.grabCtx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const ctx = this.grabCtx;
    if (!ctx) return null;
    if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
      ctx.canvas.width = w;
      ctx.canvas.height = h;
    }
    ctx.drawImage(v, (v.videoWidth - cw) / 2, (v.videoHeight - ch) / 2, cw, ch, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  }

  /** One line for the on-screen diagnostics (?debug=1). */
  debugInfo(): string {
    return `camera ${this.video.videoWidth}x${this.video.videoHeight} hand:${this.hand ? this.hand.state : 'off'}`;
  }

  aimRay(): Ray {
    return this.camera.getForwardRay(60);
  }

  floorPoint(): Vector3 | null {
    // Past a few metres the "floor" is really the horizon: ask to aim lower.
    const p = rayFloorIntersection(this.aimRay(), 0);
    return p && Vector3.DistanceSquared(p, this.camera.globalPosition) < MAX_FLOOR_M * MAX_FLOOR_M ? p : null;
  }

  floorY(): number {
    return 0;
  }

  /** Average colour and brightness of the camera picture. */
  light(): LightReading | null {
    return this.lightProbe.read();
  }

  dispose(): void {
    this.disposed = true;
    this.hand?.dispose();
    this.hand = null;
    this.scene.onPointerObservable.remove(this.obs);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.video.srcObject = null;
    this.video.hidden = true;
    this.camera.dispose();
  }
}
