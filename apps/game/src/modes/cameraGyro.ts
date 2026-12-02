import { DeviceOrientationCamera } from '@babylonjs/core/Cameras/deviceOrientationCamera';
import '@babylonjs/core/Cameras/Inputs/freeCameraDeviceOrientationInput';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents';
import type { Ray } from '@babylonjs/core/Culling/ray';
import '@babylonjs/core/Culling/ray';
import type { Scene } from '@babylonjs/core/scene';
import { rayFloorIntersection, type ViewMode } from './types';

/** Height of the phone above the floor when the player stands. */
export const EYE_HEIGHT = 1.4;

/**
 * Fallback for devices without WebXR AR (e.g. iPhone Safari): the back camera
 * video is shown behind a transparent canvas, and the virtual camera follows
 * the gyroscope. Only rotation is tracked (3 DoF): the player stands still.
 */
export class CameraGyroMode implements ViewMode {
  readonly kind = 'camera' as const;
  readonly aimsWithCentre = true;
  readonly needsAnchor = true;
  readonly camera: DeviceOrientationCamera;
  onTap: (() => void) | null = null;
  private stream: MediaStream | null = null;
  private readonly obs;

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
    this.obs = scene.onPointerObservable.add((info) => {
      if (info.type === PointerEventTypes.POINTERTAP) this.onTap?.();
    });
  }

  static async create(scene: Scene, video: HTMLVideoElement): Promise<CameraGyroMode> {
    const mode = new CameraGyroMode(scene, video);
    try {
      mode.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      video.srcObject = mode.stream;
      video.hidden = false;
      await video.play();
    } catch (e) {
      mode.dispose();
      throw new Error('Нет доступа к камере', { cause: e });
    }
    return mode;
  }

  aimRay(): Ray {
    return this.camera.getForwardRay(60);
  }

  floorPoint(): Vector3 | null {
    return rayFloorIntersection(this.aimRay(), 0);
  }

  floorY(): number {
    return 0;
  }

  dispose(): void {
    this.scene.onPointerObservable.remove(this.obs);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.video.srcObject = null;
    this.video.hidden = true;
    this.camera.dispose();
  }
}
