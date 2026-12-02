import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents';
import type { Ray } from '@babylonjs/core/Culling/ray';
import '@babylonjs/core/Culling/ray';
import type { Scene } from '@babylonjs/core/scene';
import { rayFloorIntersection, type ViewMode } from './types';

/** Plain 3D view: orbit camera, mouse / touch aiming. Works on any device. */
export class View3D implements ViewMode {
  readonly kind = '3d' as const;
  readonly aimsWithCentre = false;
  readonly needsAnchor = false;
  readonly camera: ArcRotateCamera;
  onTap: (() => void) | null = null;
  private readonly obs;

  constructor(private readonly scene: Scene, canvas: HTMLCanvasElement) {
    const cam = new ArcRotateCamera('cam3d', -Math.PI / 2.3, 1.22, 8.5, new Vector3(0, 1.1, 0), scene);
    cam.lowerRadiusLimit = 1.5;
    cam.upperRadiusLimit = 30;
    cam.upperBetaLimit = Math.PI / 2.05;
    cam.wheelDeltaPercentage = 0.01;
    cam.pinchDeltaPercentage = 0.004;
    cam.panningSensibility = 400;
    cam.minZ = 0.05;
    cam.attachControl(canvas, true);
    this.camera = cam;
    scene.activeCamera = cam;
    this.obs = scene.onPointerObservable.add((info) => {
      if (info.type === PointerEventTypes.POINTERTAP && info.event.button === 0) this.onTap?.();
    });
  }

  aimRay(): Ray {
    return this.scene.createPickingRay(this.scene.pointerX, this.scene.pointerY, null, this.camera);
  }

  floorPoint(): Vector3 | null {
    return rayFloorIntersection(this.aimRay(), 0);
  }

  floorY(): number {
    return 0;
  }

  dispose(): void {
    this.scene.onPointerObservable.remove(this.obs);
    this.camera.dispose();
  }
}
