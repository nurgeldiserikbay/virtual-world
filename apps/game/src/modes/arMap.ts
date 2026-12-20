import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PointerEventTypes } from '@babylonjs/core/Events/pointerEvents';
import type { Ray } from '@babylonjs/core/Culling/ray';
import '@babylonjs/core/Culling/ray';
import type { Scene } from '@babylonjs/core/scene';
import { MarkerSpatialSession, RenderPoseFilter, WorldTrackingMonitor, voWorldTracking, type WorldTrackingState, markerSvg, startVoTracking, voCameraPose, voFrameSample, type VoFrame, type VoTracking, type RoomGeometry } from '@ar-map/sdk-web';
import { EYE_HEIGHT } from './cameraGyro';
import { cameraInWorld, hintFor, realFloorAt, screenFovY, STALL_MS, trackingSettings, type ArMapHint } from './arMapPose';
import { MarkerAnchors } from './markerAnchors';
import { metrics } from '../metrics';
import { Quality } from '../render/quality';
import { rayFloorIntersection, type LightReading, type ViewMode } from './types';
import { VideoLight, type MapCameraPose } from './videoLight';
import { roomOcclusionWanted } from './roomOcclusion';
import { RoomOccluder } from './roomOccluder';
import { WallBook } from '../room/wallBook';

/**
 * World tracking from the ar-map platform (github.com/nurgeldiserikbay/ar-map)
 * for phones without native WebXR AR: the platform's visual odometry with the
 * IMU runs on the camera picture in a worker, started by a printed ArUco
 * marker that lies on the floor. 6 DoF: the player can walk around the tree.
 *
 * The game only consumes the public SDK (@ar-map/sdk-web, a pinned build):
 * startVoTracking for the camera pose, MarkerSpatialSession for the
 * platform's tracking state, poseToEngine for the axes. No tracking, marker
 * or axis code of its own here.
 *
 * The camera pose is drawn at the screen's frame rate from the platform's
 * RenderPoseFilter (prediction between tracking frames, the turn from the
 * gyroscope when the phone has one), not only when a
 * tracking frame arrives: tracking runs at 15–24 Hz, the game at 60.
 *
 * The marker is the floor: its centre is the world origin of this mode and
 * the floor is at y = 0, the same convention as the other modes.
 */

/** The printed marker of this game: ArUco 36h12 id 0, 15 cm side (A4 sheet from printArMapMarker). */
export const ARMAP_MARKER = { id: 0, sizeM: 0.15 } as const;

/** Another printed marker for tests and field checks: ?armapMarker=<id>:<side in cm>. */
function markerFromUrl(): { id: number; sizeM: number } | null {
  const m = /^(\d{1,3}):(\d+(?:\.\d+)?)$/.exec(new URLSearchParams(location.search).get('armapMarker') ?? '');
  return m ? { id: Number(m[1]), sizeM: Number(m[2]) / 100 } : null;
}

/** Farthest floor point (metres) the crosshair can pick. */
const MAX_FLOOR_M = 8;
/** How often the room geometry (floor, walls, real obstacles) is rebuilt from the tracking map. */
const GEOMETRY_EVERY_MS = 3000;

export class ArMapMode implements ViewMode {
  readonly kind = 'armap' as const;
  readonly aimsWithCentre = true;
  readonly needsAnchor = true;
  readonly camera: FreeCamera;
  onTap: (() => void) | null = null;
  onCameraLost: (() => void) | null = null;
  /** Called when the player should do something (find the marker, …) and when that is done (null). */
  onHint: ((hint: ArMapHint) => void) | null = null;
  private readonly obs;
  private readonly lightProbe: VideoLight;
  private tracking: VoTracking | null = null;
  private session: MarkerSpatialSession | null = null;
  private last: VoFrame | null = null;
  private hint: ArMapHint = null;
  private tracked = false;
  /** The marker was seen and the map started at least once. */
  private started = false;
  private lastFrameAt = 0;
  private stalled = false;
  private readonly marker = markerFromUrl() ?? ARMAP_MARKER;
  /** Where spaces stand relative to this marker, remembered on this phone. */
  readonly anchors = new MarkerAnchors(this.marker);
  private disposed = false;
  private readonly offs: (() => void)[] = [];
  private readonly smooth = new RenderPoseFilter();
  private readonly world = new WorldTrackingMonitor(performance.now(), { maxSampleAgeMs: STALL_MS });
  private readonly renderObs;
  private geometry: RoomGeometry | null = null;
  private geometryBusy = false;
  private readonly walls = new WallBook();
  private geometryTimer = 0;
  /** Invisible depth-only mesh of the real walls and furniture (see roomOcclusion.ts). */
  private occluder: RoomOccluder | null = null;
  private occluderInfo = '';

  private constructor(
    private readonly scene: Scene,
    private readonly video: HTMLVideoElement,
  ) {
    const cam = new FreeCamera('camArMap', new Vector3(0, EYE_HEIGHT, -1), scene);
    cam.inputs.clear();
    cam.minZ = 0.05;
    cam.fov = 1.05;
    cam.rotationQuaternion = Quaternion.Identity();
    scene.activeCamera = cam;
    this.camera = cam;
    // The camera pose lets the light estimate find where the window or lamp is.
    this.lightProbe = new VideoLight(video, () => this.smooth.at(performance.now()) as MapCameraPose | null);
    this.obs = scene.onPointerObservable.add((info) => {
      if (info.type === PointerEventTypes.POINTERTAP) this.onTap?.();
    });
    this.renderObs = scene.onBeforeRenderObservable.add(() => this.applyPose(performance.now()));
  }

  static async create(scene: Scene, video: HTMLVideoElement): Promise<ArMapMode> {
    const mode = new ArMapMode(scene, video);
    try {
      // This module (with the SDK) and the tracking worker are downloaded only when the mode starts.
      video.hidden = false;
      mode.tracking = await startVoTracking({ video, marker: mode.marker, ...trackingSettings(Quality.tier === 0, location.search) });
      mode.watchCamera();
      mode.session = new MarkerSpatialSession({ mapId: 'vw-armap', mapRevision: '1', worldTracking: true, source: 'ar-map-vo' });
      mode.offs.push(
        mode.session.subscribeState((s) => {
          mode.tracked = s === 'tracking' || s === 'limited';
          mode.started ||= mode.tracked;
        }),
      );
      mode.offs.push(mode.tracking.onFrame((f) => mode.onFrame(f)));
      mode.offs.push(mode.tracking.onGyro((t, w) => mode.smooth.pushGyro(t, w)));
      mode.offs.push(mode.tracking.onError((m) => console.warn('ar-map tracking:', m)));
    } catch (e) {
      mode.dispose();
      throw new Error('camera unavailable', { cause: e });
    }
    mode.setHint('armap.find');
    mode.geometryTimer = window.setInterval(() => void mode.refreshGeometry(), GEOMETRY_EVERY_MS);
    return mode;
  }

  private onFrame(f: VoFrame): void {
    if (this.disposed) return;
    this.last = f;
    const nowMs = performance.now();
    this.lastFrameAt = nowMs;
    this.stalled = false;
    metrics?.pose(nowMs - f.out.tMs, f.workerMs);
    this.session?.push(voFrameSample(f.out));
    this.world.update(nowMs, voWorldTracking(f.out.state));
    const pose = voCameraPose(f.out);
    this.smooth.push(f.out.tMs, pose, nowMs);
    if (pose) {
      const v = this.video;
      this.camera.fov = screenFovY(f.K.fy, f.K.height, { w: v.videoWidth, h: v.videoHeight }, { w: v.clientWidth || innerWidth, h: v.clientHeight || innerHeight });
    }
    this.setHint(hintFor(f.out.state, f.intrinsics));
  }

  /** Tells the game when the system takes the camera away for good. */
  private watchCamera(): void {
    const track = (this.video.srcObject as MediaStream | null)?.getVideoTracks()[0];
    const ended = (): void => {
      if (!this.disposed) this.onCameraLost?.();
    };
    track?.addEventListener('ended', ended);
    this.offs.push(() => track?.removeEventListener('ended', ended));
  }

  /** Frames stopped coming. The SDK's monitor turns to 'lost' by itself; here the old pose is dropped and the player told. */
  private checkStall(nowMs: number): void {
    if (this.stalled || !this.last || nowMs - this.lastFrameAt < STALL_MS) return;
    this.stalled = true;
    metrics?.stall();
    this.smooth.push(nowMs, null, nowMs);
    if (this.started) this.setHint('armap.lost');
  }

  /** Before each rendered frame: the camera pose for this moment. */
  private applyPose(nowMs: number): void {
    this.checkStall(nowMs);
    const cam = cameraInWorld(this.smooth.at(nowMs));
    if (!cam) return;
    this.camera.position.set(...cam.position);
    this.camera.rotationQuaternion!.set(...cam.rotation);
  }

  private setHint(h: ArMapHint): void {
    if (h === this.hint) return;
    this.hint = h;
    this.onHint?.(h);
  }

  /** Rebuilds the room geometry in the tracking worker (off the render thread). */
  private async refreshGeometry(): Promise<void> {
    if (this.disposed || this.geometryBusy || !this.tracked || !this.tracking) return;
    this.geometryBusy = true;
    try {
      const g = await this.tracking.roomGeometry();
      if (!this.disposed && g) {
        this.geometry = g;
        this.walls.setFound(g);
        if (roomOcclusionWanted()) this.updateOccluder(g);
      }
    } catch (e) {
      console.warn('ar-map room geometry:', e);
    } finally {
      this.geometryBusy = false;
    }
  }

  private updateOccluder(g: RoomGeometry): void {
    this.occluder ??= new RoomOccluder(this.scene);
    this.occluder.update(g);
    this.occluderInfo = ` occl w${this.occluder.walls} b${this.occluder.boxes}`;
  }

  realFloor(p: Vector3, radiusM: number): 'free' | 'blocked' | 'unknown' {
    return realFloorAt(this.geometry, p.x, p.z, radiusM);
  }

  worldTracking(): WorldTrackingState {
    return this.world.state(performance.now());
  }

  /** The marker started the map. Later losses are told by worldTracking(). */
  floorFound(): boolean {
    return this.started;
  }

  /** Items stand in the marker's frame: without a tracked pose their place on the screen means nothing. */
  contentVisible(): boolean {
    const s = this.worldTracking();
    return this.started && (s === 'tracking' || s === 'limited');
  }

  aimRay(): Ray {
    return this.camera.getForwardRay(60);
  }

  floorPoint(): Vector3 | null {
    if (!this.tracked || !this.contentVisible()) return null;
    const p = rayFloorIntersection(this.aimRay(), 0);
    return p && Vector3.DistanceSquared(p, this.camera.globalPosition) < MAX_FLOOR_M * MAX_FLOOR_M ? p : null;
  }

  floorY(): number {
    return 0;
  }

  surfaceHit(): { point: Vector3; normal: Vector3 } | null {
    const wall = this.contentVisible() ? this.walls.hit(this.aimRay()) : null;
    if (wall) return wall;
    const p = this.floorPoint();
    return p ? { point: p, normal: Vector3.Up() } : null;
  }

  nudgeWall(point: Vector3, normal: Vector3, by: number): void {
    this.walls.nudge(point, normal, by);
  }

  markWall(p: Vector3): 'placed' | 'straightened' {
    return this.walls.mark(p, this.camera.globalPosition);
  }

  light(): LightReading | null {
    return this.lightProbe.read();
  }

  /** One line for the on-screen diagnostics (?debug=1). */
  debugInfo(): string {
    const f = this.last;
    const s = this.tracking?.stats();
    if (!f || !s) return 'ar-map: starting';
    const o = f.out;
    return (
      `ar-map ${o.state}/${o.source ?? '-'} map ${o.stats.landmarks} inl ${o.stats.inliers} ` +
      `${s.fps.toFixed(0)}fps p95 ${s.workerMsP95.toFixed(0)}ms drop ${s.dropped}/${s.sent + s.dropped} ` +
      `K ${f.intrinsics} core ${f.core.vision}${f.perf ? ` lvl ${f.perf.level}` : ''}` +
      (this.geometry ? ` room w${this.geometry.walls.length} o${this.geometry.obstacles.length}${this.occluderInfo}` : '')
    );
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.clearInterval(this.geometryTimer);
    for (const off of this.offs.splice(0)) off();
    this.tracking?.stop();
    this.tracking = null;
    void this.session?.stop();
    this.session = null;
    this.scene.onPointerObservable.remove(this.obs);
    this.scene.onBeforeRenderObservable.remove(this.renderObs);
    this.occluder?.dispose();
    this.occluder = null;
    this.video.srcObject = null;
    this.video.hidden = true;
    this.camera.dispose();
  }
}

/** Opens a printable A4 sheet with the marker at its exact size (15 cm). */
export async function printArMapMarker(title: string, lines: string[]): Promise<void> {
  // The SVG has a one-module white margin around the black square; the square is the marker size.
  const raw = markerSvg(ARMAP_MARKER.id);
  const vb = Number(/viewBox="0 0 (\d+)/.exec(raw)?.[1] ?? 0);
  if (!(vb > 2)) throw new Error('unexpected marker SVG');
  const mm = (ARMAP_MARKER.sizeM * 1000 * vb) / (vb - 2);
  const svg = raw.replace(/<svg\b/, `<svg width="${mm.toFixed(2)}mm" height="${mm.toFixed(2)}mm"`);
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const html =
    `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title>` +
    `<style>@page{size:A4;margin:15mm}body{font-family:sans-serif;text-align:center}svg{display:block;margin:20mm auto 10mm}p{margin:4mm 0;font-size:13pt}</style>` +
    `<h1>${esc(title)}</h1>${svg}${lines.map((l) => `<p>${esc(l)}</p>`).join('')}`;
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  const w = window.open(url, '_blank');
  if (w) w.addEventListener('load', () => w.print(), { once: true });
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
