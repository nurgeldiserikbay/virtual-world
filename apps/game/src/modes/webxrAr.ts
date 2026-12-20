import { WebXRDefaultExperience } from '@babylonjs/core/XR/webXRDefaultExperience';
import { WebXRFeatureName } from '@babylonjs/core/XR/webXRFeaturesManager';
import type { WebXRHitTest } from '@babylonjs/core/XR/features/WebXRHitTest';
import '@babylonjs/core/XR/features/WebXRHitTest';
import '@babylonjs/core/XR/features/WebXRDOMOverlay';
import type { WebXRLightEstimation } from '@babylonjs/core/XR/features/WebXRLightEstimation';
import '@babylonjs/core/XR/features/WebXRLightEstimation';
import type { WebXRAnchorSystem, IWebXRAnchor } from '@babylonjs/core/XR/features/WebXRAnchorSystem';
import '@babylonjs/core/XR/features/WebXRAnchorSystem';
import type { WebXRRawCameraAccess } from '@babylonjs/core/XR/features/WebXRRawCameraAccess';
import '@babylonjs/core/XR/features/WebXRRawCameraAccess';
import type { WebXRDepthSensing } from '@babylonjs/core/XR/features/WebXRDepthSensing';
import '@babylonjs/core/XR/features/WebXRDepthSensing';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Ray } from '@babylonjs/core/Culling/ray';
import '@babylonjs/core/Culling/ray';
import type { Scene } from '@babylonjs/core/scene';
import { metrics } from '../metrics';
import { WallBook } from '../room/wallBook';
import { WallFinder } from '../room/wallFinder';
import { depthPoints } from './depthGrid';
import { rayFloorIntersection, type CameraFrame, type LightReading, type ViewMode } from './types';
import { DepthAim, pickSurface, type DepthFn } from './arDepth';
import { track } from '../telemetry';
import { WorldTrackingMonitor, xrWorldTracking, type WorldTrackingState } from '@ar-map/sdk-web/world-tracking';
import type { HandOccluder } from './handOccluder';

export { isArSupported } from './arSupport';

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
  private lastHitAt = 0;
  private lastNormal: Vector3 | null = null;
  private floor: number | null = null;
  private startedAt = performance.now();
  /** Tracking state of the phone's AR, debounced (ar-map SDK). */
  private readonly world = new WorldTrackingMonitor(performance.now());
  /** Recent heights of surfaces hit, to find the floor among tables and noise. */
  private heights: number[] = [];
  private ended = false;
  private lightFeature: WebXRLightEstimation | null = null;
  private anchors: WebXRAnchorSystem | null = null;
  private camAccess: WebXRRawCameraAccess | null = null;
  /** The ARCore anchor the scene root follows, and the root's pose relative to it. */
  private pin: { anchor: IWebXRAnchor | null; node: TransformNode; rel: Matrix; token: number } | null = null;
  private pinToken = 0;
  private grabs = 0;
  /** True when real objects hide the items behind them (depth sensing works on this phone). */
  occlusion = false;
  /** The phone's depth map, when it has one: aiming at sofas and plain walls, and occlusion. */
  private depth: WebXRDepthSensing | null = null;
  private readonly depthAim = new DepthAim();
  /** Walls ARCore builds no plane on: found in the depth map, or marked by the player. */
  private readonly walls = new WallBook();
  private readonly finder = new WallFinder((g) => {
    this.walls.setFound(g);
    metrics?.walls(this.walls.foundCount, this.walls.markedCount);
  }, 0.08, 2);
  private wallsWantedAt = -Infinity;
  private gridAt = 0;
  /** The player's hand hides the decorations behind it (camera frames + a small network). */
  private hand: HandOccluder | null = null;

  private constructor(
    private readonly scene: Scene,
    private readonly xr: WebXRDefaultExperience,
  ) {}

  get camera(): Camera {
    return this.xr.baseExperience.camera;
  }

  /**
   * Starts AR with the richest set of features this phone takes: anchors,
   * camera frames and depth; then camera frames alone; then the basic set
   * that every ARCore phone runs. The set that worked is remembered for a
   * few days, so the next start is a single request (browsers and ARCore get
   * updates, so it is tried again later).
   */
  static async create(scene: Scene, overlay: HTMLElement, onExtrasFailed?: (e: unknown) => void): Promise<WebXrArMode> {
    const tiers = TIERS.slice(rememberedTier());
    let first: unknown = null;
    for (let i = 0; i < tiers.length; i++) {
      const tier = tiers[i]!;
      try {
        const mode = await WebXrArMode.createWith(scene, overlay, tier);
        rememberTier(TIERS.indexOf(tier));
        return mode;
      } catch (e) {
        const name = (e as { name?: string })?.name;
        // Only "this set isn't supported" is a reason to try a smaller set.
        // Too late after the tap, a session already running, ARCore missing:
        // a smaller set would be refused just the same.
        if (name !== 'NotSupportedError' || i === tiers.length - 1) {
          // Every set refused as unsupported: AR itself is off on this phone
          // (ARCore missing or out of date), not one of the extras.
          if (name === 'NotSupportedError') throw Object.assign(e as object, { arcore: true });
          throw e;
        }
        if (!first) {
          first = e;
          onExtrasFailed?.(e);
        }
      }
    }
    throw new Error('no AR');
  }

  private static async createWith(scene: Scene, overlay: HTMLElement, tier: Tier): Promise<WebXrArMode> {
    const xr = await WebXRDefaultExperience.CreateAsync(scene, {
      // Fewer pixels than the screen: indistinguishable on a phone, much lighter for the GPU.
      outputCanvasOptions: { canvasOptions: { framebufferScaleFactor: weakPhone() ? 0.6 : 0.75 } },
      disableDefaultUI: true,
      disableTeleportation: true,
      disablePointerSelection: true,
      disableNearInteraction: true,
      disableHandTracking: true,
      inputOptions: { doNotLoadControllerMeshes: true },
    });
    try {
      return await WebXrArMode.setUp(scene, overlay, xr, tier);
    } catch (e) {
      try {
        await xr.baseExperience.exitXRAsync();
      } catch {
        /* never started */
      }
      xr.dispose();
      throw e;
    }
  }

  private static async setUp(scene: Scene, overlay: HTMLElement, xr: WebXRDefaultExperience, tier: Tier): Promise<WebXrArMode> {
    const mode = new WebXrArMode(scene, xr);
    const fm = xr.baseExperience.featuresManager;
    // Planes alone miss plain walls and small ledges; feature points catch
    // textured spots (wallpaper, frames, curtains) before a plane is built.
    const hitTest = fm.enableFeature(WebXRFeatureName.HIT_TEST, 'latest', { entityTypes: ['plane', 'point'] }, true, false) as WebXRHitTest;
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

    // ARCore anchors: the phone keeps correcting where they are as it learns
    // the room, so a scene attached to one doesn't drift.
    if (tier.anchors) try {
      mode.anchors = fm.enableFeature(WebXRFeatureName.ANCHOR_SYSTEM, 'latest', { doNotRemoveAnchorsOnSessionEnded: false }, true, false) as WebXRAnchorSystem;
      mode.anchors.onAnchorUpdatedObservable.add((a) => mode.followAnchor(a));
    } catch {
      mode.anchors = null;
    }
    // Camera frames: room photos for visitors and finding the QR marker.
    if (tier.camera) try {
      mode.camAccess = fm.enableFeature(WebXRFeatureName.RAW_CAMERA_ACCESS, 'latest', {}, true, false) as WebXRRawCameraAccess;
    } catch {
      mode.camAccess = null;
    }
    // Depth: what is under the aim (a sofa, a plain wall) and real furniture
    // hiding the items behind it. Read on the CPU: a few lookups per frame for
    // the aim, and a small (~160×90) texture for occlusion, light even on weak phones.
    if (tier.depth) {
      const occlude = occlusionWanted();
      try {
        mode.depth = fm.enableFeature(
          WebXRFeatureName.DEPTH_SENSING,
          'latest',
          {
            usagePreference: ['cpu', 'gpu'],
            dataFormatPreference: ['luminance-alpha', 'float', 'ushort'],
            useToleranceFactorForDepthSensing: true,
            disableDepthSensingOnMaterials: !occlude,
          },
          true,
          false,
        ) as WebXRDepthSensing;
        mode.occlusion = occlude;
        mode.depth.onGetDepthInMetersAvailable.add((depthAt) => {
          mode.depthAim.sample(mode.camera, depthAt);
          mode.hand?.depthSample(depthAt);
          mode.gatherWalls(depthAt);
        });
      } catch {
        mode.depth = null;
        mode.occlusion = false;
      }
    }

    const pos = new Vector3();
    const rot = new Quaternion();
    const scale = new Vector3();
    hitTest.onHitTestResultObservable.add((results) => {
      const first = results[0];
      if (!first) {
        // A missed frame or two is noise: keep the last surface briefly so the aim doesn't flicker.
        if (performance.now() - mode.lastHitAt > HIT_HOLD_MS) mode.lastHit = null;
        return;
      }
      mode.lastHitAt = performance.now();
      first.transformationMatrix.decompose(scale, rot, pos);
      mode.lastHit = pos.clone();
      // The hit's y axis is the surface normal: up on floors and tables, sideways on walls.
      mode.lastNormal = Vector3.Up().rotateByQuaternionToRef(rot, new Vector3()).normalize();
      // Only level surfaces tell where the floor is.
      if (mode.lastNormal.y > 0.85) mode.noteHeight(pos.y);
    });

    // Taps on buttons and panels must not place items.
    overlay.addEventListener('beforexrselect', (e) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('[data-ui-block]')) e.preventDefault();
    });

    await xr.baseExperience.enterXRAsync('immersive-ar', 'local-floor', xr.renderTarget, {
      optionalFeatures: ['hit-test', 'dom-overlay', 'local-floor', 'light-estimation', ...(tier.anchors ? ['anchors'] : []), ...(tier.camera ? ['camera-access'] : []), ...(mode.depth ? ['depth-sensing'] : [])],
      domOverlay: { root: overlay },
    } as XRSessionInit);
    // Reading the camera image every frame costs time: only while a picture is wanted.
    mode.camAccess?.detach();
    // The hand network loads a few seconds in: the camera and tracking come first.
    if (mode.camAccess) window.setTimeout(() => void mode.startHand(scene), HAND_DELAY_MS);
    mode.startedAt = performance.now();
    mode.world.reset(mode.startedAt);
    {
      const sm = xr.baseExperience.sessionManager;
      sm.onXRFrameObservable.add((frame) => mode.world.update(performance.now(), xrWorldTracking(frame.getViewerPose(sm.referenceSpace))));
    }
    const session = xr.baseExperience.sessionManager.session;
    // AR glasses (Quest's browser) start AR but can't show the page's buttons
    // over it: without the shop and menu the game can't be played there.
    if (!(session as XRSession & { domOverlayState?: unknown }).domOverlayState) {
      mode.ended = true;
      try {
        await xr.baseExperience.exitXRAsync();
      } catch {
        /* already ended */
      }
      mode.dispose();
      throw Object.assign(new Error('AR without the page overlay (headset browser)'), { name: 'NoOverlayError' });
    }
    session.addEventListener('select', () => mode.onTap?.());
    {
      const tier = TIERS[rememberedTier()]!;
      track('ar_start', {
        tier: `${tier.anchors ? 'a' : ''}${tier.camera ? 'c' : ''}${tier.depth ? 'd' : ''}` || '-',
        anchors: !!mode.anchors,
        camera: !!mode.camAccess,
        depth: !!mode.depth,
        occlusion: mode.occlusion,
      });
    }
    xr.baseExperience.sessionManager.onXRSessionEnded.add(() => {
      mode.hand?.stop();
      if (!mode.ended) {
        mode.ended = true;
        mode.onEnded?.();
      }
    });
    return mode;
  }

  /**
   * The floor is the low, frequent surface: among recent hits, the height
   * below which only a few lie (single readings under the floor are noise,
   * tables and sofas are above it). The lowest value alone drifts down.
   */
  private noteHeight(y: number): void {
    this.heights.push(y);
    if (this.heights.length > 240) this.heights.splice(0, this.heights.length - 240);
    if (this.heights.length < 8) {
      this.floor = this.floor ?? y;
      return;
    }
    const sorted = [...this.heights].sort((a, b) => a - b);
    this.floor = sorted[Math.floor(sorted.length * 0.1)]!;
  }

  aimRay(): Ray {
    return this.camera.getForwardRay(60);
  }

  floorPoint(): Vector3 | null {
    // A wall under the aim is not a place on the floor.
    if (this.lastHit && (this.lastNormal?.y ?? 1) > 0.85) return this.lastHit.clone();
    return rayFloorIntersection(this.aimRay(), this.floorY());
  }

  floorY(): number {
    if (this.floor !== null) return this.floor;
    // Not measured yet: the session's floor (local-floor puts it at 0). If the
    // phone is oddly low in that space, the usual hand height instead.
    const y = this.camera.position.y;
    return y > 0.6 ? 0 : y - 1.3;
  }

  surfaceHit(): { point: Vector3; normal: Vector3 } | null {
    this.wallsWantedAt = performance.now();
    const hit = this.lastHit && this.lastNormal ? { point: this.lastHit, normal: this.lastNormal } : null;
    const hitDistance = hit ? Vector3.Distance(this.camera.globalPosition, hit.point) : Infinity;
    // The hit test knows planes exactly; the depth map also sees sofas, armchairs and plain walls.
    const s = pickSurface(hit, hitDistance, this.depthAim.fresh(DEPTH_HOLD_MS));
    // A known wall stands in front of whatever the phone sees through it (the
    // floor it thinks goes on), and where both see the wall, the known one is steadier.
    const wall = this.walls.hit(this.aimRay(), this.floorY());
    // On a plain wall the depth map is off by tens of centimetres: where the player
    // marked the wall, only something clearly in front of it counts.
    const slack = wall?.marked && s && Math.abs(s.normal.y) < 0.85 ? MARKED_WALL_M : SAME_WALL_M;
    if (wall && (!s || Vector3.Distance(this.camera.globalPosition, wall.point) < Vector3.Distance(this.camera.globalPosition, s.point) + slack)) return wall;
    return s ? { point: s.point.clone(), normal: s.normal.clone() } : null;
  }

  wallPoints(): number {
    return this.finder.size;
  }

  nudgeWall(point: Vector3, normal: Vector3, by: number): void {
    this.walls.nudge(point, normal, by);
  }

  markWall(p: Vector3): 'placed' | 'straightened' {
    const r = this.walls.mark(p, this.camera.globalPosition);
    metrics?.walls(this.walls.foundCount, this.walls.markedCount);
    return r;
  }

  /** While the player is putting something up: collects the depth map's points for the wall search. */
  private gatherWalls(depthAt: DepthFn): void {
    const now = performance.now();
    if (now - this.wallsWantedAt > WALLS_HOLD_MS || now - this.gridAt < GRID_EVERY_MS) return;
    this.gridAt = now;
    if (this.world.state(now) === 'lost') {
      this.finder.clear();
      return;
    }
    this.finder.add(depthPoints(this.camera, depthAt, this.floorY()), now);
  }

  /** True when the phone gives a depth map (aiming at furniture works, items hide behind it). */
  get hasDepth(): boolean {
    return !!this.depth;
  }

  /** One line for the on-screen diagnostics (?debug=1). */
  debugInfo(): string {
    const tier = TIERS[rememberedTier()]!;
    return `xr anchors:${!!this.anchors} cam:${!!this.camAccess} depth:${!!this.depth} occl:${this.occlusion} hand:${this.hand ? this.hand.state : 'off'} tier:${tier.anchors ? 'a' : ''}${tier.camera ? 'c' : ''}${tier.depth ? 'd' : ''} hit:${this.lastHit ? 'y' : 'n'} walls:${this.walls.foundCount}+${this.walls.markedCount} pts:${this.finder.size} dAim:${this.depthAim.fresh(DEPTH_HOLD_MS) ? 'y' : 'n'}`;
  }

  private async startHand(scene: Scene): Promise<void> {
    try {
      const { HandOccluder, handOcclusionWanted } = await import('./handOccluder');
      if (!handOcclusionWanted() || this.ended) return;
      // Weak phones look for the hand less often: the network shares their few cores.
      this.hand = new HandOccluder(scene, this, weakPhone() ? 160 : 100);
    } catch {
      this.hand = null;
    }
  }

  /**
   * True once the phone has found a surface, or after a few seconds without
   * one (plain or dark floors): then the estimated floor is used so the player
   * isn't stuck, and a real surface still corrects it as soon as one is seen.
   */
  floorFound(): boolean {
    return this.floor !== null || performance.now() - this.startedAt > FLOOR_WAIT_MS;
  }

  worldTracking(): WorldTrackingState {
    return this.world.state(performance.now());
  }

  /** True only when the floor was actually measured, not estimated. */
  floorMeasured(): boolean {
    return this.floor !== null;
  }

  /** Seconds spent looking for the floor without finding it (0 once found). */
  floorSearchSeconds(): number {
    return this.floor !== null ? 0 : (performance.now() - this.startedAt) / 1000;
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

  // ---------- staying put ----------

  /**
   * Attaches `node` (the scene root) to an ARCore anchor at its current pose.
   * Call again whenever the root is moved on purpose.
   */
  pinNode(node: TransformNode): void {
    const old = this.pin;
    const token = ++this.pinToken;
    this.pin = { anchor: null, node, rel: Matrix.Identity(), token };
    if (!this.anchors) return;
    node.computeWorldMatrix(true);
    const p = node.position.clone();
    const q = Quaternion.FromEulerAngles(0, node.rotation.y, 0);
    this.anchors
      .addAnchorAtPositionAndRotationAsync(p, q)
      .then((a) => {
        if (this.pin?.token !== token || this.ended) {
          a.remove();
          return;
        }
        old?.anchor?.remove();
        // The node's pose relative to the anchor AS THE PHONE REPORTS IT, not as
        // it was asked for: ARCore may put it a little elsewhere (a frame later,
        // another reference space). Measured this way the node doesn't move at
        // the moment it is pinned, and later follows only the anchor's corrections.
        // (Before, the first anchor update made the whole tree jump.)
        const actual = a.transformationMatrix;
        const anchorInv = (actual && !isZero(actual) ? actual : Matrix.Compose(Vector3.One(), q, p)).clone().invert();
        const nodeM = Matrix.Compose(Vector3.One(), Quaternion.FromEulerAngles(0, node.rotation.y, 0), node.position);
        this.pin = { anchor: a, node, rel: nodeM.multiply(anchorInv), token };
      })
      .catch(() => undefined);
  }

  unpin(): void {
    this.pin?.anchor?.remove();
    this.pin = null;
    this.pinToken++;
  }

  private followAnchor(a: IWebXRAnchor): void {
    const pin = this.pin;
    if (!pin || pin.anchor !== a) return;
    const m = pin.rel.multiply(a.transformationMatrix);
    const s = new Vector3();
    const q = new Quaternion();
    const t = new Vector3();
    m.decompose(s, q, t);
    // The root only turns about the vertical axis.
    const e = q.toEulerAngles();
    pin.node.position.copyFrom(t);
    pin.node.rotation.y = e.y;
  }

  // ---------- camera frames ----------

  /** Whether this phone gives the page its camera frames. */
  get canSeeCamera(): boolean {
    return !!this.camAccess;
  }

  /**
   * Grabs the next camera frame as pixels, with the camera's pose at that
   * moment. The image is read during the XR frame (it is only valid then).
   */
  grabFrame(maxWidth = 1280, timeoutMs = 1500): Promise<CameraFrame | null> {
    return this.grabWith((tex, intr) => this.readFrame(tex, intr, maxWidth), timeoutMs);
  }

  /**
   * A small camera frame (RGBA, rows top-down), scaled down on the GPU so only
   * a few hundred KB are read back: cheap enough to do several times a second.
   */
  grabSmall(maxWidth: number, timeoutMs = 500): Promise<ImageData | null> {
    return this.grabWith((tex, intr) => this.readSmall(tex, intr, maxWidth), timeoutMs);
  }

  private grabWith<T>(
    reader: (tex: BaseTexture | undefined, intr: { u0: number; v0: number; ax: number; ay: number; width: number; height: number } | undefined) => T | null,
    timeoutMs: number,
  ): Promise<T | null> {
    const feat = this.camAccess;
    if (!feat || this.ended) return Promise.resolve(null);
    if (!feat.attached) feat.attach();
    this.grabs++;
    return new Promise((resolve) => {
      const done = (frame: T | null) => {
        window.clearTimeout(timer);
        feat.onTexturesUpdatedObservable.remove(obs);
        if (--this.grabs === 0 && !this.ended) feat.detach();
        resolve(frame);
      };
      const timer = window.setTimeout(() => done(null), timeoutMs);
      const obs = feat.onTexturesUpdatedObservable.add((textures) => {
        const frame = reader(textures[0], feat.cameraIntrinsics[0]);
        if (frame) done(frame);
      });
    });
  }

  private readFrame(
    tex: BaseTexture | undefined,
    intr: { u0: number; v0: number; ax: number; ay: number; width: number; height: number } | undefined,
    maxWidth: number,
  ): CameraFrame | null {
    const internal = tex?.getInternalTexture();
    const glTex = (internal as unknown as { _hardwareTexture?: { underlyingResource?: WebGLTexture } } | null)?._hardwareTexture?.underlyingResource;
    if (!glTex || !intr || !intr.width || !intr.height) return null;
    const engine = this.scene.getEngine() as unknown as { _gl: WebGL2RenderingContext };
    const gl = engine._gl;
    const w = intr.width;
    const h = intr.height;
    const prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const fb = gl.createFramebuffer();
    const px = new Uint8Array(w * h * 4);
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, glTex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    } catch {
      return null;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb);
      gl.deleteFramebuffer(fb);
    }
    // WebGL rows go bottom-up; the picture is drawn top-down, scaled down.
    const scale = Math.min(1, maxWidth / w);
    const full = document.createElement('canvas');
    full.width = w;
    full.height = h;
    const fctx = full.getContext('2d')!;
    const img = fctx.createImageData(w, h);
    const row = w * 4;
    for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    fctx.putImageData(img, 0, 0);
    let canvas = full;
    if (scale < 1) {
      canvas = document.createElement('canvas');
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      canvas.getContext('2d')!.drawImage(full, 0, 0, canvas.width, canvas.height);
    }
    const cam = this.xr.baseExperience.camera;
    cam.computeWorldMatrix();
    const rot = cam.absoluteRotation.clone();
    return {
      canvas,
      position: cam.globalPosition.clone(),
      rotation: rot,
      // Intrinsics in the scaled picture's pixels.
      fx: intr.ax * scale,
      fy: intr.ay * scale,
      cx: intr.u0 * scale,
      cy: intr.v0 * scale,
      fovY: 2 * Math.atan(h / 2 / intr.ay),
      light: this.light()?.brightness,
    };
  }

  private smallFb: { fb: WebGLFramebuffer; rb: WebGLRenderbuffer; w: number; h: number } | null = null;

  private readSmall(
    tex: BaseTexture | undefined,
    intr: { width: number; height: number } | undefined,
    maxWidth: number,
  ): ImageData | null {
    const internal = tex?.getInternalTexture();
    const glTex = (internal as unknown as { _hardwareTexture?: { underlyingResource?: WebGLTexture } } | null)?._hardwareTexture?.underlyingResource;
    if (!glTex || !intr || !intr.width || !intr.height) return null;
    const gl = (this.scene.getEngine() as unknown as { _gl: WebGL2RenderingContext })._gl;
    if (typeof gl.blitFramebuffer !== 'function') return null;
    const w = intr.width;
    const h = intr.height;
    const sw = Math.min(maxWidth, w);
    const sh = Math.max(1, Math.round((h * sw) / w));
    if (!this.smallFb || this.smallFb.w !== sw || this.smallFb.h !== sh) {
      if (this.smallFb) {
        gl.deleteFramebuffer(this.smallFb.fb);
        gl.deleteRenderbuffer(this.smallFb.rb);
      }
      const rb = gl.createRenderbuffer()!;
      const prevRb = gl.getParameter(gl.RENDERBUFFER_BINDING) as WebGLRenderbuffer | null;
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, sw, sh);
      gl.bindRenderbuffer(gl.RENDERBUFFER, prevRb);
      this.smallFb = { fb: gl.createFramebuffer()!, rb, w: sw, h: sh };
    }
    const small = this.smallFb;
    const prevRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const prevDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const scissor = gl.isEnabled(gl.SCISSOR_TEST);
    const src = gl.createFramebuffer();
    const px = new Uint8Array(sw * sh * 4);
    try {
      if (scissor) gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src);
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, glTex, 0);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, small.fb);
      gl.framebufferRenderbuffer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, small.rb);
      if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
      gl.blitFramebuffer(0, 0, w, h, 0, 0, sw, sh, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, small.fb);
      gl.readPixels(0, 0, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, px);
    } catch {
      return null;
    } finally {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevRead);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDraw);
      if (scissor) gl.enable(gl.SCISSOR_TEST);
      gl.deleteFramebuffer(src);
    }
    // WebGL rows go bottom-up; the picture is top-down.
    const img = new ImageData(sw, sh);
    const row = sw * 4;
    for (let y = 0; y < sh; y++) img.data.set(px.subarray((sh - 1 - y) * row, (sh - y) * row), y * row);
    return img;
  }

  /**
   * Finds the real surface along a ray (world space). Used to put the QR
   * marker's corners on the wall or floor it is stuck to.
   */
  async surfaceAlong(origin: Vector3, dir: Vector3): Promise<{ point: Vector3; normal: Vector3 } | null> {
    const sm = this.xr.baseExperience.sessionManager;
    const session = sm.session as XRSession & { requestHitTestSource?: XRSession['requestHitTestSource'] };
    if (!session.requestHitTestSource || typeof XRRay === 'undefined') return null;
    const space = sm.referenceSpace;
    // Babylon's world is left-handed: WebXR's z is flipped.
    const ray = new XRRay({ x: origin.x, y: origin.y, z: -origin.z, w: 1 }, { x: dir.x, y: dir.y, z: -dir.z, w: 0 });
    let source: XRHitTestSource | undefined;
    try {
      source = await session.requestHitTestSource!({ space, offsetRay: ray });
    } catch {
      return null;
    }
    return new Promise((resolve) => {
      let frames = 0;
      const obs = sm.onXRFrameObservable.add((frame) => {
        const hits = frame.getHitTestResults(source!);
        const pose = hits[0]?.getPose(space);
        if (pose || ++frames > 10) {
          sm.onXRFrameObservable.remove(obs);
          source!.cancel();
          if (!pose) return resolve(null);
          const p = pose.transform.position;
          const o = pose.transform.orientation;
          // The hit's y axis is the surface normal.
          const q = new Quaternion(-o.x, -o.y, o.z, o.w);
          const n = Vector3.Up().rotateByQuaternionToRef(q, new Vector3());
          resolve({ point: new Vector3(p.x, p.y, -p.z), normal: n.normalize() });
        }
      });
    });
  }

  dispose(): void {
    this.hand?.dispose();
    this.hand = null;
    this.unpin();
    this.finder.dispose();
    this.ended = true;
    void this.xr.baseExperience.exitXRAsync().catch(() => undefined);
    this.xr.dispose();
  }
}

/** Mid-range phones (≤ 4 GB, e.g. Galaxy A51): fewer pixels and no depth. */
function weakPhone(): boolean {
  const n = navigator as Navigator & { deviceMemory?: number };
  return (n.deviceMemory ?? 8) <= 4 || (n.hardwareConcurrency ?? 8) <= 4;
}

/**
 * Real furniture hides the items behind it, unless switched off. With the
 * depth read on the CPU at ~160×90 this is a texture lookup per pixel, so weak
 * phones get it too (switch: localStorage vw-occlusion = 0).
 */
function occlusionWanted(): boolean {
  try {
    if (localStorage.getItem('vw-occlusion') === '0') return false;
  } catch {
    /* private mode */
  }
  return true;
}

/** How long the player looks for the floor before the estimate is used. */
const FLOOR_WAIT_MS = 7000;
/** How long a surface stays under the aim after the hit test briefly loses it. */
const HIT_HOLD_MS = 250;
/** How long a depth reading under the aim stays valid. */
const DEPTH_HOLD_MS = 250;
/** Seconds into the session before the hand network loads. */
const HAND_DELAY_MS = 3000;
/** The wall search goes on this long after the player last aimed something at the room. */
const WALLS_HOLD_MS = 5000;
const GRID_EVERY_MS = 250;
/** The depth map wobbles this much on a wall: nearer than that is still the wall, not something in front of it. */
const SAME_WALL_M = 0.2;
const MARKED_WALL_M = 0.7;

type Tier = { anchors: boolean; camera: boolean; depth: boolean };

/** Richest first. Camera frames come before anchors: room photos and finding the tree's spot need them. */
const TIERS: Tier[] = [
  { anchors: true, camera: true, depth: true },
  // Depth matters more than anchors now: aiming at furniture and hiding behind it.
  { anchors: false, camera: true, depth: true },
  { anchors: false, camera: true, depth: false },
  { anchors: false, camera: false, depth: false },
];

const TIER_KEY = 'vw-ar-tier-v4';
const TIER_DAYS = 3;

function rememberedTier(): number {
  try {
    const v = JSON.parse(localStorage.getItem(TIER_KEY) ?? 'null') as { i: number; at: number } | null;
    if (!v || Date.now() - v.at > TIER_DAYS * 864e5) return 0;
    return Math.max(0, Math.min(TIERS.length - 1, v.i | 0));
  } catch {
    return 0;
  }
}

function rememberTier(i: number): void {
  try {
    // The richest set needs no note: it is tried first anyway.
    if (i === 0) localStorage.removeItem(TIER_KEY);
    else if (rememberedTier() !== i) localStorage.setItem(TIER_KEY, JSON.stringify({ i, at: Date.now() }));
    localStorage.removeItem('vw-ar-basic-v2');
  } catch {
    /* private mode */
  }
}

/** A matrix that was never filled in (all zeros). */
function isZero(m: Matrix): boolean {
  return m.m.every((v) => v === 0);
}
