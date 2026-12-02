import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Observable } from '@babylonjs/core/Misc/observable';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents';
import type { Ray } from '@babylonjs/core/Culling/ray';
import '@babylonjs/core/Culling/ray';
import type { Scene } from '@babylonjs/core/scene';
import { EYE_HEIGHT } from './cameraGyro';
import { rayFloorIntersection, type LightReading, type ViewMode } from './types';

/**
 * World tracking for phones without native WebXR AR (iPhone, Android phones
 * that ARCore doesn't certify, such as many Redmi models): the 8th Wall engine
 * runs visual SLAM on the camera picture in the page, so the phone's movement
 * is tracked, not only its rotation. The engine is a separate download
 * (~3 MB compressed) fetched only when this mode starts.
 *
 * The 8th Wall Engine binary is © Niantic Spatial, Inc., used under its
 * binary licence (see /xr/LICENSE).
 */

interface XR8Like {
  Babylonjs: { xrCameraBehavior: (opts?: object, cfg?: object) => object };
  XrConfig: { device: () => { ANY: string; MOBILE: string } };
  XrController: { recenter: () => void };
  addCameraPipelineModule: (m: object) => void;
  removeCameraPipelineModule: (name: string) => void;
  stop: () => void;
}

declare global {
  interface Window {
    XR8?: XR8Like;
    BABYLON?: object;
  }
}

const ENGINE_URL = '/xr/xr.js';
let loading: Promise<XR8Like> | null = null;

/** Loads the engine script once; it announces itself with the `xrloaded` event. */
function loadEngine(): Promise<XR8Like> {
  if (window.XR8) return Promise.resolve(window.XR8);
  if (loading) return loading;
  // The engine's Babylon bridge looks these up on a global BABYLON object.
  window.BABYLON = { ...(window.BABYLON ?? {}), Matrix, Quaternion, Vector3, Observable, VertexData };
  loading = new Promise<XR8Like>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = ENGINE_URL;
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.dataset.preloadChunks = 'slam';
    window.addEventListener('xrloaded', () => (window.XR8 ? resolve(window.XR8) : reject(new Error('engine missing'))), { once: true });
    s.onerror = () => reject(new Error('engine download failed'));
    document.head.append(s);
  }).catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

/** iOS asks for motion and orientation access; it must be requested from a tap. */
export async function requestMotionPermission(): Promise<boolean> {
  const DME = (globalThis as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent;
  if (!DME?.requestPermission) return true;
  try {
    return (await DME.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

export class SlamMode implements ViewMode {
  readonly kind = 'slam' as const;
  readonly aimsWithCentre = true;
  readonly needsAnchor = true;
  readonly camera: FreeCamera;
  onTap: (() => void) | null = null;
  private readonly obs;
  private tracking = false;
  private exposure: number | null = null;
  private disposed = false;

  private constructor(
    private readonly scene: Scene,
    private readonly xr: XR8Like,
  ) {
    // The engine moves this camera; it starts at eye height, so its ground
    // plane (y = 0) lands roughly on the real floor and units stay metres.
    const cam = new FreeCamera('slam-cam', new Vector3(0, EYE_HEIGHT, 0), scene);
    cam.minZ = 0.05;
    cam.maxZ = 200;
    scene.activeCamera = cam;
    this.camera = cam;
    this.obs = scene.onPointerObservable.add((info) => {
      if (info.type === PointerEventTypes.POINTERTAP) this.onTap?.();
    });
  }

  /** Starts the camera and tracking; rejects (e.g. camera blocked) if they don't start. */
  static async create(scene: Scene): Promise<SlamMode> {
    const xr = await loadEngine();
    const mode = new SlamMode(scene, xr);
    try {
      await mode.start();
    } catch (e) {
      mode.dispose();
      throw e;
    }
    return mode;
  }

  private start(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('camera did not start')), 20000);
      this.xr.addCameraPipelineModule({
        name: 'vw-status',
        onCameraStatusChange: ({ status }: { status: string }) => {
          if (status === 'hasVideo') {
            window.clearTimeout(timer);
            resolve();
          } else if (status === 'failed') {
            window.clearTimeout(timer);
            // The engine reports a denied camera as a plain failure.
            reject(Object.assign(new Error('camera failed'), { name: 'NotAllowedError' }));
          }
        },
        onException: (e: unknown) => {
          window.clearTimeout(timer);
          console.warn('[slam] engine error', e instanceof Error ? e : JSON.stringify(e));
          reject(e instanceof Error ? e : Object.assign(new Error('engine error'), { detail: e }));
        },
        onUpdate: ({ processCpuResult }: { processCpuResult?: { reality?: { lighting?: { exposure?: number } } } }) => {
          const ex = processCpuResult?.reality?.lighting?.exposure;
          if (typeof ex === 'number') this.exposure = ex;
        },
        listeners: [
          {
            event: 'reality.trackingstatus',
            process: ({ detail }: { detail: { status: string } }) => {
              this.tracking = detail.status === 'NORMAL';
            },
          },
        ],
      });
      this.camera.addBehavior(
        this.xr.Babylonjs.xrCameraBehavior({ allowedDevices: this.xr.XrConfig.device().ANY }) as never,
        true,
      );
    });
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

  /** True once the engine tracks the surroundings; until then the player looks around. */
  floorFound(): boolean {
    return this.tracking;
  }

  /** The engine's exposure estimate (−1 dark … 1 bright) as a brightness reading. */
  light(): LightReading | null {
    if (this.exposure === null) return null;
    return { color: Color3.White(), brightness: Math.max(0, Math.min(1, 0.5 + this.exposure / 2)) };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.onPointerObservable.remove(this.obs);
    try {
      this.xr.removeCameraPipelineModule('vw-status');
      // Detaching the behaviour stops the engine and its camera.
      for (const b of [...this.camera.behaviors]) this.camera.removeBehavior(b);
      this.xr.stop();
    } catch {
      /* already stopped */
    }
    this.scene.autoClear = true;
    this.camera.dispose();
  }
}
