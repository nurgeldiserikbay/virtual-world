import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera';
import { Viewport } from '@babylonjs/core/Maths/math.viewport';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Layer } from '@babylonjs/core/Layers/layer';
import '@babylonjs/core/Layers/layerSceneComponent';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents';
import type { Ray } from '@babylonjs/core/Culling/ray';
import '@babylonjs/core/Culling/ray';
import type { Scene } from '@babylonjs/core/scene';
import type { Observer } from '@babylonjs/core/Misc/observable';
import type { RoomPhoto } from '@vw/shared';
import { rayFloorIntersection, type LightReading, type ViewMode } from './types';

/**
 * The owner's real room: the space is drawn from where the owner's phone
 * stood during the room setup, over the photo it took there. Visitors see
 * the decorations as they look in the real room.
 */
export class RoomView implements ViewMode {
  readonly kind = 'room' as const;
  readonly aimsWithCentre = false;
  readonly needsAnchor = false;
  readonly camera: UniversalCamera;
  onTap: (() => void) | null = null;
  /** Fired when the shown photo changes (index, total). */
  onPhoto: ((i: number, total: number) => void) | null = null;
  private readonly layer: Layer;
  private index = 0;
  private readonly urls = new Map<number, string>();
  private readonly tapObs: Observer<unknown> | null;
  private readonly resizeObs: Observer<unknown>;
  private disposed = false;

  private constructor(
    private readonly scene: Scene,
    private readonly photos: RoomPhoto[],
    private readonly load: (n: number) => Promise<string>,
  ) {
    const cam = new UniversalCamera('room-cam', Vector3.Zero(), scene);
    cam.inputs.clear();
    cam.minZ = 0.03;
    cam.maxZ = 200;
    cam.rotationQuaternion = Quaternion.Identity();
    this.camera = cam;
    scene.activeCamera = cam;
    this.layer = new Layer('room-photo', null, scene, true);
    this.tapObs = scene.onPointerObservable.add((info) => {
      if (info.type === PointerEventTypes.POINTERTAP && info.event.button === 0) this.onTap?.();
    }) as unknown as Observer<unknown>;
    this.resizeObs = scene.getEngine().onResizeObservable.add(() => this.fit()) as unknown as Observer<unknown>;
  }

  static async create(scene: Scene, photos: RoomPhoto[], load: (n: number) => Promise<string>): Promise<RoomView> {
    if (!photos.length) throw new Error('no room photos');
    const v = new RoomView(scene, photos, load);
    await v.show(0);
    return v;
  }

  get count(): number {
    return this.photos.length;
  }

  async show(i: number): Promise<void> {
    const n = ((i % this.photos.length) + this.photos.length) % this.photos.length;
    this.index = n;
    const photo = this.photos[n]!;
    let url = this.urls.get(photo.n);
    if (!url) {
      url = await this.load(photo.n);
      if (this.disposed) {
        URL.revokeObjectURL(url);
        return;
      }
      this.urls.set(photo.n, url);
    }
    if (this.index !== n) return;
    const tex = new Texture(url, this.scene, true, true);
    await new Promise<void>((resolve) => tex.onLoadObservable.addOnce(() => resolve()));
    if (this.disposed || this.index !== n) {
      tex.dispose();
      return;
    }
    this.layer.texture?.dispose();
    this.layer.texture = tex;
    const p = photo.pose;
    this.camera.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.camera.rotationQuaternion!.set(p.rot[0], p.rot[1], p.rot[2], p.rot[3]);
    this.camera.fov = photo.fovY;
    this.fit();
    this.onPhoto?.(n, this.photos.length);
  }

  next(step: number): void {
    void this.show(this.index + step);
  }

  /** The whole photo stays visible: the view is letterboxed to the photo's shape. */
  private fit(): void {
    const photo = this.photos[this.index];
    if (!photo) return;
    const engine = this.scene.getEngine();
    const canvasAspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
    if (canvasAspect > photo.aspect) {
      const w = photo.aspect / canvasAspect;
      this.camera.viewport = new Viewport((1 - w) / 2, 0, w, 1);
    } else {
      const h = canvasAspect / photo.aspect;
      this.camera.viewport = new Viewport(0, (1 - h) / 2, 1, h);
    }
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

  /** The room's light as measured when the photo was taken. */
  light(): LightReading | null {
    const l = this.photos[this.index]?.light;
    return l === undefined ? null : { color: new Color3(1, 1, 1), brightness: l };
  }

  dispose(): void {
    this.disposed = true;
    if (this.tapObs) this.scene.onPointerObservable.remove(this.tapObs as never);
    this.scene.getEngine().onResizeObservable.remove(this.resizeObs as never);
    this.layer.texture?.dispose();
    this.layer.dispose();
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
    this.camera.dispose();
  }
}
