import { WebXRDefaultExperience } from '@babylonjs/core/XR/webXRDefaultExperience';
import { WebXRFeatureName } from '@babylonjs/core/XR/webXRFeaturesManager';
import type { WebXRHitTest } from '@babylonjs/core/XR/features/WebXRHitTest';
import '@babylonjs/core/XR/features/WebXRHitTest';
import '@babylonjs/core/XR/features/WebXRDOMOverlay';
import type { WebXRLightEstimation } from '@babylonjs/core/XR/features/WebXRLightEstimation';
import '@babylonjs/core/XR/features/WebXRLightEstimation';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Ray } from '@babylonjs/core/Culling/ray';
import '@babylonjs/core/Culling/ray';
import type { Scene } from '@babylonjs/core/scene';
import { rayFloorIntersection, type LightReading, type ViewMode } from './types';

export async function isArSupported(): Promise<boolean> {
  const xr = (navigator as Navigator & { xr?: { isSessionSupported(mode: string): Promise<boolean> } }).xr;
  if (!xr) return false;
  try {
    return await xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

/**
 * Real AR through WebXR (Android Chrome): the floor is found with hit-test,
 * the camera is tracked in 6 DoF, the UI stays on screen via DOM overlay.
 */
export class WebXrArMode implements ViewMode {
  readonly kind = 'ar' as const;
  readonly aimsWithCentre = true;
  readonly needsAnchor = true;
  onTap: (() => void) | null = null;
  /** Fired when the AR session ends (the user pressed back, etc.). */
  onEnded: (() => void) | null = null;
  private lastHit: Vector3 | null = null;
  private floor: number | null = null;
  private ended = false;
  private lightFeature: WebXRLightEstimation | null = null;

  private constructor(
    private readonly scene: Scene,
    private readonly xr: WebXRDefaultExperience,
  ) {}

  get camera(): Camera {
    return this.xr.baseExperience.camera;
  }

  static async create(scene: Scene, overlay: HTMLElement): Promise<WebXrArMode> {
    const xr = await WebXRDefaultExperience.CreateAsync(scene, {
      disableDefaultUI: true,
      disableTeleportation: true,
      disablePointerSelection: true,
      disableNearInteraction: true,
      disableHandTracking: true,
      inputOptions: { doNotLoadControllerMeshes: true },
    });
    const mode = new WebXrArMode(scene, xr);
    const fm = xr.baseExperience.featuresManager;
    const hitTest = fm.enableFeature(WebXRFeatureName.HIT_TEST, 'latest', {}, true, false) as WebXRHitTest;
    // Our own filter below decides which taps reach the scene.
    fm.enableFeature(WebXRFeatureName.DOM_OVERLAY, 'latest', { element: overlay, supressXRSelectEvents: false }, true, false);
    // The phone estimates the room's light; items are lit the same way.
    try {
      mode.lightFeature = fm.enableFeature(
        WebXRFeatureName.LIGHT_ESTIMATION,
        'latest',
        { disableCubeMapReflection: true, setSceneEnvironmentTexture: false, createDirectionalLightSource: true },
        true,
        false,
      ) as WebXRLightEstimation;
    } catch {
      mode.lightFeature = null;
    }

    const pos = new Vector3();
    const rot = new Quaternion();
    const scale = new Vector3();
    hitTest.onHitTestResultObservable.add((results) => {
      const first = results[0];
      if (!first) {
        mode.lastHit = null;
        return;
      }
      first.transformationMatrix.decompose(scale, rot, pos);
      mode.lastHit = pos.clone();
      // The lowest horizontal surface seen so far is taken as the floor.
      mode.floor = mode.floor === null ? pos.y : Math.min(mode.floor, pos.y);
    });

    // Taps on buttons and panels must not place items.
    overlay.addEventListener('beforexrselect', (e) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('[data-ui-block]')) e.preventDefault();
    });

    await xr.baseExperience.enterXRAsync('immersive-ar', 'local-floor', xr.renderTarget, {
      optionalFeatures: ['hit-test', 'dom-overlay', 'local-floor', 'light-estimation'],
      domOverlay: { root: overlay },
    } as XRSessionInit);
    const session = xr.baseExperience.sessionManager.session;
    session.addEventListener('select', () => mode.onTap?.());
    xr.baseExperience.sessionManager.onXRSessionEnded.add(() => {
      if (!mode.ended) {
        mode.ended = true;
        mode.onEnded?.();
      }
    });
    return mode;
  }

  aimRay(): Ray {
    return this.camera.getForwardRay(60);
  }

  floorPoint(): Vector3 | null {
    if (this.lastHit) return this.lastHit.clone();
    return rayFloorIntersection(this.aimRay(), this.floorY());
  }

  floorY(): number {
    return this.floor ?? 0;
  }

  /** True once the phone has found a surface: until then the player is asked to look around. */
  floorFound(): boolean {
    return this.floor !== null;
  }

  light(): LightReading | null {
    const l = this.lightFeature?.directionalLight;
    if (!l || l.intensity <= 0) return null;
    const c = l.diffuse;
    const max = Math.max(c.r, c.g, c.b, 1e-4);
    return {
      color: new Color3(c.r / max, c.g / max, c.b / max),
      // ARCore's main light is ~1 outdoors and ~0.2–0.5 indoors.
      brightness: Math.min(1, l.intensity * max),
      direction: l.direction.clone(),
    };
  }

  dispose(): void {
    this.ended = true;
    void this.xr.baseExperience.exitXRAsync().catch(() => undefined);
    this.xr.dispose();
  }
}
