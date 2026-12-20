import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Observable } from '@babylonjs/core/Misc/observable';
import { WorldTrackingMonitor, eighthWallWorldTracking, type WorldTrackingState } from '@ar-map/sdk-web/world-tracking';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents';
import type { Ray } from '@babylonjs/core/Culling/ray';
import '@babylonjs/core/Culling/ray';
import type { Scene } from '@babylonjs/core/scene';
import { EYE_HEIGHT } from './cameraGyro';
import { cameraDeadline, PICTURE_MS } from './cameraOpen';
import { metrics } from '../metrics';
import { WallBook } from '../room/wallBook';
import { WallFinder, type EnginePoint } from '../room/wallFinder';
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
  XrController?: { recenter: () => void; configure: (o: object) => void };
  loadChunk?: (name: string) => Promise<unknown>;
  version?: () => string;
  addCameraPipelineModule: (m: object) => void;
  /** Small copies of the camera picture, read on the GPU each frame. */
  CameraPixelArray?: { pipelineModule: (o: { maxDimension?: number }) => object };
  removeCameraPipelineModule: (name: string) => void;
  stop: () => void;
  pause: () => void;
  resume: () => void;
}

declare global {
  interface Window {
    XR8?: XR8Like;
    BABYLON?: object;
  }
}

const ENGINE_URL = '/xr/xr.js';
let loading: Promise<XR8Like> | null = null;
/**
 * One tracking session per page. Leaving the mode pauses it instead of
 * stopping it: the engine keeps its map of the room, so the tree is where it
 * was when the player comes back (and restarting the engine is unreliable).
 */
let shared: SlamMode | null = null;
/** The engine had video but processed no frames this visit (Galaxy A51): skip it. */
let slamBroken = false;
/** How long after the video starts the engine must have processed a frame. */
const NO_FRAMES_MS = 3500;

/** Loads the engine script once; it announces itself with the `xrloaded` event. */
async function loadEngine(): Promise<XR8Like> {
  const xr = await loadScript();
  // World tracking lives in a separate chunk; make sure it is in before starting.
  if (!xr.XrController) await xr.loadChunk?.('slam');
  if (!xr.XrController) throw new Error('world tracking chunk missing');
  return xr;
}

function loadScript(): Promise<XR8Like> {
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

/** Reads the engine while the player is still in the menu, so "Play" opens the camera at once. */
export function preloadSlam(): void {
  if (!slamBroken && !shared) void loadEngine().catch(() => undefined);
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

/** The engine's room points are asked for this long after the player last aimed something at the room. */
const POINTS_HOLD_MS = 5000;

/** Farthest floor point (metres) the crosshair can pick. */
const MAX_FLOOR_M = 8;

export class SlamMode implements ViewMode {
  readonly kind = 'slam' as const;
  readonly aimsWithCentre = true;
  readonly needsAnchor = true;
  readonly camera: FreeCamera;
  onTap: (() => void) | null = null;
  private readonly obs;
  private tracking = false;
  /** Tracking state of the SLAM, debounced (ar-map SDK). */
  private readonly world = new WorldTrackingMonitor(performance.now());
  /** What the engine reports, for the on-screen diagnostics (?debug). */
  private status = { camera: '-', tracking: '-', reason: '-', frames: 0, poses: 0 };
  /** The camera frame the scene was last drawn on, and when the engine last gave one. */
  private drawnFrame = -1;
  private frameSeenAt = 0;
  private lastFrames = 0;
  private exposure: number | null = null;
  private disposed = false;
  private paused = false;
  /** True when create() returned a paused session rather than a new one. */
  resumed = false;
  /** The latest small camera picture (RGBA, rows top-down), for the hand network. */
  private pixels: { rows: number; cols: number; rowBytes: number; pixels: Uint8Array } | null = null;
  private pixelModule = false;
  private readonly walls = new WallBook();
  private readonly finder = new WallFinder((g) => {
    this.walls.setFound(g);
    metrics?.walls(this.walls.foundCount, this.walls.markedCount);
  });
  private pointsOn = false;
  private pointsWantedAt = -Infinity;
  private hand: import('./handOccluder').HandOccluder | null = null;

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
      if (!this.paused && info.type === PointerEventTypes.POINTERTAP) this.onTap?.();
    });
  }

  /** Starts the camera and tracking; rejects (e.g. camera blocked) if they don't start. */
  static async create(scene: Scene): Promise<SlamMode> {
    // It already failed on this phone in this visit: don't make the player wait again.
    if (slamBroken) throw Object.assign(new Error('tracker gives no frames'), { name: 'NoFramesError' });
    if (shared && !shared.disposed) {
      shared.resume();
      return shared;
    }
    const xr = await loadEngine();
    const mode = new SlamMode(scene, xr);
    try {
      await mode.start();
    } catch (e) {
      mode.destroy();
      throw e;
    }
    shared = mode;
    window.setTimeout(() => void mode.startHand(), 1500);
    return mode;
  }

  private resume(): void {
    this.paused = false;
    this.resumed = true;
    this.onTap = null;
    this.xr.resume();
    this.scene.autoClear = false;
    this.scene.activeCamera = this.camera;
    window.setTimeout(() => void this.startHand(), 1500);
  }

  private start(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      // Two waits with an end: the browser's answer, then the first picture.
      let opened = false;
      let timer = 0;
      const answer = cameraDeadline(() => opened);
      answer.failed.catch(reject);
      const settled = (): void => {
        opened = true;
        answer.cancel();
        window.clearInterval(timer);
      };
      const waitPicture = (): void => {
        const since = performance.now();
        timer = window.setInterval(() => {
          // The engine leaves starting its video to the browser, which may not do it for a hidden one with sound on.
          const v = engineVideo(this.scene);
          if (v?.paused) {
            v.muted = true;
            void v.play().catch(() => undefined);
          }
          if (performance.now() - since < PICTURE_MS) return;
          settled();
          reject(new Error(`camera gives no picture (${v ? `paused ${v.paused} ready ${v.readyState} track ${trackState(v)}` : 'no video'})`));
        }, 300);
      };
      this.xr.addCameraPipelineModule({
        name: 'vw-status',
        onCameraStatusChange: ({ status }: { status: string }) => {
          this.status.camera = status;
          if (status === 'hasStream') {
            settled();
            waitPicture();
          } else if (status === 'hasVideo') {
            settled();
            // Video alone isn't enough: on some phones (Galaxy A51) the engine
            // gets the video but never processes a frame, so there is no
            // camera picture and no tracking. Give up so the plain camera
            // mode takes over.
            const started = performance.now();
            const wait = () => {
              if (this.status.frames > 0) return resolve();
              if (performance.now() - started > NO_FRAMES_MS) {
                slamBroken = true;
                return reject(Object.assign(new Error('tracker gives no frames'), { name: 'NoFramesError' }));
              }
              window.setTimeout(wait, 100);
            };
            wait();
          } else if (status === 'failed') {
            settled();
            // The engine reports a denied camera and a busy one alike: only the
            // browser's permission tells them apart. A busy camera is worth
            // another try; a denied one needs the player's settings.
            void cameraDenied().then((denied) =>
              reject(Object.assign(new Error('camera failed'), { name: denied ? 'NotAllowedError' : 'NotReadableError' })),
            );
          }
        },
        onException: (e: unknown) => {
          settled();
          console.warn('[slam] engine error', e instanceof Error ? e : JSON.stringify(e));
          reject(e instanceof Error ? e : Object.assign(new Error('engine error'), { detail: e }));
        },
        onUpdate: ({
          processCpuResult,
          processGpuResult,
        }: {
          processCpuResult?: { reality?: { position?: { x: number; y: number; z: number }; worldPoints?: EnginePoint[]; lighting?: { exposure?: number } } };
          processGpuResult?: { camerapixelarray?: { rows: number; cols: number; rowBytes: number; pixels?: Uint8Array } };
        }) => {
          this.status.frames++;
          const px = processGpuResult?.camerapixelarray;
          if (px?.pixels && px.rows && px.cols) this.pixels = { rows: px.rows, cols: px.cols, rowBytes: px.rowBytes, pixels: px.pixels };
          const at = processCpuResult?.reality?.position;
          if (at) {
            this.status.poses++;
            metrics?.cameraAt(at.x, at.y, at.z);
          }
          const pts = processCpuResult?.reality?.worldPoints;
          if (this.pointsOn && this.tracking && pts?.length) this.finder.add(pts);
          const ex = processCpuResult?.reality?.lighting?.exposure;
          if (typeof ex === 'number') this.exposure = ex;
        },
        listeners: [
          {
            event: 'reality.trackingstatus',
            process: ({ detail }: { detail: { status: string; reason?: string } }) => {
              this.status.tracking = detail.status;
              this.status.reason = detail.reason ?? '-';
              this.tracking = detail.status === 'NORMAL';
              this.world.update(performance.now(), eighthWallWorldTracking(detail.status));
            },
          },
        ],
      });
      // Scale: the engine takes the phone to be EYE_HEIGHT above the floor, so
      // it tracks from the first second and the floor is where it draws it.
      // Its other setting ('absolute', measuring metres from the movement)
      // works on a made-up scale until it has measured, and then rescales the
      // room under whatever the player has put down: the tree slid away. Held
      // unusually low or high, the phone makes items look larger or smaller by
      // that share; they stay where they are.
      this.camera.addBehavior(this.xr.Babylonjs.xrCameraBehavior({ allowedDevices: this.xr.XrConfig.device().ANY }) as never, true);
    });
  }

  /**
   * True when the engine has a camera frame the scene hasn't been drawn on.
   * The canvas isn't cleared in this mode (the camera picture is under the
   * scene), so drawing twice on one picture leaves a copy of every item
   * behind when the phone moves: on phones whose camera gives fewer frames
   * than the game draws (Galaxy A51 indoors), trees were "smeared".
   */
  takeFrame(): boolean {
    if (this.paused) return false;
    const now = performance.now();
    if (this.pointsOn && now - this.pointsWantedAt > POINTS_HOLD_MS) this.setPoints(false);
    if (this.status.frames !== this.lastFrames) {
      this.lastFrames = this.status.frames;
      this.frameSeenAt = now;
    }
    // The engine isn't drawing the camera (it gives no frames: seen on Galaxy
    // A51, "frames:0"): nothing paints under the scene, so the canvas must be
    // cleared, or every movement leaves a copy of the trees.
    if (now - this.frameSeenAt > 400) {
      this.scene.autoClear = true;
      return true;
    }
    this.scene.autoClear = false;
    if (this.status.frames === this.drawnFrame) return false;
    this.drawnFrame = this.status.frames;
    return true;
  }

  /**
   * The hand hides the decorations here too (iPhone and Android without
   * ARCore). The engine hands over a small camera picture each frame; the
   * network runs a few times a second on the part the screen shows.
   */
  private async startHand(): Promise<void> {
    try {
      const { HandOccluder, handOcclusionWanted } = await import('./handOccluder');
      if (this.paused || this.disposed || this.hand || !handOcclusionWanted() || !this.xr.CameraPixelArray) return;
      if (!this.pixelModule) {
        this.xr.addCameraPipelineModule(this.xr.CameraPixelArray.pipelineModule({ maxDimension: 256 }));
        this.pixelModule = true;
      }
      this.hand = new HandOccluder(this.scene, this, 140);
    } catch {
      this.hand = null;
    }
  }

  /**
   * The part of the latest camera picture the screen shows: the engine fills
   * the screen with the picture (cover), cutting its sides or top.
   */
  async grabSmall(maxWidth: number): Promise<ImageData | null> {
    const px = this.pixels;
    if (!px || this.paused) return null;
    const canvas = this.scene.getEngine().getRenderingCanvas();
    const sw = canvas?.clientWidth || innerWidth;
    const sh = canvas?.clientHeight || innerHeight;
    const scale = Math.max(sw / px.cols, sh / px.rows);
    const cw = Math.min(px.cols, Math.round(sw / scale));
    const ch = Math.min(px.rows, Math.round(sh / scale));
    const x0 = Math.floor((px.cols - cw) / 2);
    const y0 = Math.floor((px.rows - ch) / 2);
    const step = Math.max(1, Math.ceil(cw / maxWidth));
    const w = Math.floor(cw / step);
    const h = Math.floor(ch / step);
    if (w < 8 || h < 8) return null;
    const img = new ImageData(w, h);
    for (let y = 0; y < h; y++) {
      const src = (y0 + y * step) * px.rowBytes;
      for (let x = 0; x < w; x++) {
        const s = src + (x0 + x * step) * 4;
        const d = (y * w + x) * 4;
        img.data[d] = px.pixels[s]!;
        img.data[d + 1] = px.pixels[s + 1]!;
        img.data[d + 2] = px.pixels[s + 2]!;
        img.data[d + 3] = 255;
      }
    }
    return img;
  }

  /** One line for the on-screen diagnostics. */
  debugInfo(): string {
    const p = this.camera.position;
    const s = this.status;
    return [
      `8w ${this.xr.version?.() ?? '?'} ctrl:${this.xr.XrController ? 'yes' : 'NO'}`,
      `camera:${s.camera} tracking:${s.tracking}/${s.reason}`,
      `frames:${s.frames} poses:${s.poses} hand:${this.hand ? this.hand.state : 'off'} px:${this.pixels ? this.pixels.cols + 'x' + this.pixels.rows : '-'}`,
      `cam ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} walls:${this.walls.foundCount}+${this.walls.markedCount} pts:${this.finder.size}`,
    ].join('\n');
  }

  aimRay(): Ray {
    return this.camera.getForwardRay(60);
  }

  /** A wall, else the floor. Asked every frame while the player is putting something down. */
  surfaceHit(): { point: Vector3; normal: Vector3 } | null {
    this.pointsWantedAt = performance.now();
    this.setPoints(true);
    const wall = this.walls.hit(this.aimRay());
    if (wall) return wall;
    const p = this.floorPoint();
    return p ? { point: p, normal: Vector3.Up() } : null;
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

  /** The engine lists the points of the room it sees: not free, so only while they are used. */
  private setPoints(on: boolean): void {
    if (on === this.pointsOn) return;
    this.pointsOn = on;
    this.xr.XrController?.configure({ enableWorldPoints: on });
  }

  floorPoint(): Vector3 | null {
    // Past a few metres the "floor" is really the horizon: ask to aim lower.
    const p = rayFloorIntersection(this.aimRay(), 0);
    return p && Vector3.DistanceSquared(p, this.camera.globalPosition) < MAX_FLOOR_M * MAX_FLOOR_M ? p : null;
  }

  floorY(): number {
    return 0;
  }

  /** True once the engine tracks the surroundings; until then the player looks around. */
  worldTracking(): WorldTrackingState {
    return this.world.state(performance.now());
  }

  floorFound(): boolean {
    return this.tracking;
  }

  /** The engine's exposure estimate (−1 dark … 1 bright) as a brightness reading. */
  light(): LightReading | null {
    if (this.exposure === null) return null;
    return { color: Color3.White(), brightness: Math.max(0, Math.min(1, 0.5 + this.exposure / 2)) };
  }

  /** Leaving the mode: the session is paused and kept for the next time. */
  dispose(): void {
    if (this.disposed || this.paused) return;
    this.paused = true;
    this.onTap = null;
    this.hand?.dispose();
    this.hand = null;
    this.pixels = null;
    try {
      this.xr.pause();
    } catch {
      /* engine already stopped */
    }
    this.scene.autoClear = true;
  }

  /** Stops the engine for good (it failed to start). */
  private destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.hand?.dispose();
    this.hand = null;
    if (shared === this) shared = null;
    this.finder.dispose();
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

/** The engine puts its camera video next to the canvas. */
function engineVideo(scene: Scene): HTMLVideoElement | null {
  const box = scene.getEngine().getRenderingCanvas()?.parentNode;
  return [...(box?.querySelectorAll('video') ?? [])].find((v) => v.srcObject && !v.id) ?? null;
}

function trackState(v: HTMLVideoElement): string {
  const t = (v.srcObject as MediaStream | null)?.getVideoTracks()[0];
  return t ? `${t.readyState}${t.muted ? ' muted' : ''}` : '-';
}

/** True when the browser says the camera is blocked for this site (unknown counts as not blocked). */
async function cameraDenied(): Promise<boolean> {
  try {
    const st = await navigator.permissions?.query({ name: 'camera' as PermissionName });
    return st?.state === 'denied';
  } catch {
    return false;
  }
}
