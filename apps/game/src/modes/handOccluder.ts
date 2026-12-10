/**
 * The player's hand hides the decorations behind it.
 *
 * A few times a second a small camera frame goes to a worker that marks
 * people and pets (MediaPipe, the same network that keeps them out of place
 * prints). Blobs close to the camera (by the depth map, or coming in from the
 * screen edge when the phone has no depth) become an invisible screen-sized
 * card at the hand's distance that writes only depth: decorations behind it
 * are not drawn, so the camera image of the hand shows through, with the
 * mask's sharp edges instead of the depth map's blur.
 */
import type { Scene } from '@babylonjs/core/scene';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Observer } from '@babylonjs/core/Misc/observable';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { SubMesh } from '@babylonjs/core/Meshes/subMesh';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Constants } from '@babylonjs/core/Engines/constants';
import { RenderingGroup } from '@babylonjs/core/Rendering/renderingGroup';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { SEG_VERSION, segModelUrls, segmentationAllowed } from '../room/movers';
import type { DepthFn } from './arDepth';
import { blobsOf, median, occluders, paint, type Blob } from './handMask';
import type { FromOccluder, ToOccluder } from './occluderWorker';
import { track } from '../telemetry';
import { cameraJob } from '../cameraJobs';

/** Width of the frames sent to the network; it works at ~256 px anyway. */
const SEG_WIDTH = 256;
/** A mask older than this is gone: the hand has likely moved. Stretched on slow phones (see maskTtl). */
const MASK_TTL_MS = 450;
/** Without depth readings for this long the phone is taken to have no depth. */
const DEPTH_TTL_MS = 600;

const VERTEX = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec2 vScreen;
void main(void) {
  gl_Position = worldViewProjection * vec4(position, 1.0);
  vScreen = gl_Position.xy / gl_Position.w;
}`;

// The card faces the camera, so its screen position is linear across it.
const FRAGMENT = `
precision highp float;
varying vec2 vScreen;
uniform sampler2D mask;
void main(void) {
  vec2 uv = vec2(vScreen.x * 0.5 + 0.5, 0.5 - vScreen.y * 0.5);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
  if (texture2D(mask, uv).r < 0.5) discard;
  gl_FragColor = vec4(0.0);
}`;

export interface OccluderSource {
  /** A small camera frame (RGBA, rows top-down, matching the AR view), or null. */
  grabSmall(maxWidth: number): Promise<ImageData | null>;
  readonly camera: Camera;
}

/** Hand occlusion is on unless switched off, and the network may be downloaded now. */
export function handOcclusionWanted(): boolean {
  try {
    if (localStorage.getItem('vw-hand-occlusion') === '0') return false;
  } catch {
    /* private mode */
  }
  return segmentationAllowed();
}

export class HandOccluder {
  private worker: Worker | null = null;
  private ready = false;
  private busy = false;
  private stopped = false;
  private timer = 0;
  private blobs: Blob[] = [];
  private maskW = 0;
  private maskH = 0;
  private maskAt = 0;
  /** When the last frame went to the network, and how long the answer took. */
  private sentAt = 0;
  private latency = 0;
  private answers = 0;
  private readonly startedAt = performance.now();
  private get modeKind(): string {
    return (this.src as { kind?: string }).kind ?? '?';
  }
  /** Blob depths measured for the current mask (null until the depth map has been read). */
  private depths: number[] | null = null;
  /** When the depth map was last read (never, until the first XR frame with depth). */
  private depthAt = -Infinity;
  private distance = 0.45;
  private tex: RawTexture | null = null;
  private readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;
  private readonly obs: Observer<Scene>;

  constructor(
    private readonly scene: Scene,
    private readonly src: OccluderSource,
    private readonly intervalMs: number,
  ) {
    this.mat = new ShaderMaterial('handOccluder', scene, { vertexSource: VERTEX, fragmentSource: FRAGMENT }, {
      attributes: ['position'],
      uniforms: ['worldViewProjection'],
      samplers: ['mask'],
    });
    // Depth only: the camera image of the hand stays visible where nothing is drawn.
    this.mat.disableColorWrite = true;
    this.mat.backFaceCulling = false;
    this.mesh = CreatePlane('handOccluder', { size: 1 }, scene);
    this.mesh.material = this.mat;
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.setEnabled(false);
    // The card must be drawn before the decorations so they fail the depth test behind it.
    const occ = this.mesh;
    scene.setRenderingOrder(
      0,
      (a: SubMesh, b: SubMesh) => (a.getMesh() === occ ? -1 : b.getMesh() === occ ? 1 : RenderingGroup.PainterSortCompare(a, b)),
      null,
      null,
    );
    this.obs = scene.onBeforeRenderObservable.add(() => this.place());
    this.start();
  }

  private start(): void {
    try {
      // The dev server can only serve workers as modules; the build makes a classic one.
      this.worker = import.meta.env.DEV
        ? new Worker(new URL('./occluderWorker.ts', import.meta.url), { type: 'module' })
        : new Worker(new URL('./occluderWorker.ts', import.meta.url));
    } catch {
      return;
    }
    this.worker.onmessage = (e: MessageEvent<FromOccluder>) => this.onMessage(e.data);
    this.worker.onerror = () => this.stop();
    const base = new URL(`/seg/${SEG_VERSION}/`, location.href).href;
    this.post({ type: 'init', base, models: segModelUrls() });
    this.timer = window.setTimeout(() => void this.tick(), this.intervalMs);
  }

  private post(m: ToOccluder, t: Transferable[] = []): void {
    this.worker?.postMessage(m, t);
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    if (this.ready && !this.busy) {
      this.busy = true;
      const img = await cameraJob('hand', () => this.src.grabSmall(SEG_WIDTH));
      if (this.stopped) return;
      if (img) {
        const buf = img.data.buffer as ArrayBuffer;
        this.sentAt = performance.now();
        this.post({ type: 'frame', w: img.width, h: img.height, data: buf }, [buf]);
      } else {
        this.busy = false;
      }
    }
    this.timer = window.setTimeout(() => void this.tick(), this.intervalMs);
  }

  private onMessage(m: FromOccluder): void {
    if (m.type === 'ready') {
      track('hand_state', { state: m.ok ? 'ready' : 'failed', mode: this.modeKind, ms: Math.round(performance.now() - this.startedAt) });
      if (m.ok) this.ready = true;
      else this.stop();
      return;
    }
    // Once, after a few answers: how fast the network runs on this phone.
    if (++this.answers === 10) track('hand_state', { state: 'running', mode: this.modeKind, ms: Math.round(this.latency) });
    this.busy = false;
    if (this.sentAt) this.latency = performance.now() - this.sentAt;
    if (m.type !== 'mask') {
      this.blobs = [];
      return;
    }
    this.maskW = m.w;
    this.maskH = m.h;
    this.blobs = blobsOf(new Uint8Array(m.data), m.w, m.h);
    this.maskAt = performance.now();
    this.depths = null;
    // With depth on this phone, wait for the next frame's readings; without, draw now.
    if (performance.now() - this.depthAt > DEPTH_TTL_MS) this.upload(null);
  }

  /** Called every XR frame that has depth: measures how far the blobs are. */
  depthSample(depthAt: DepthFn): void {
    this.depthAt = performance.now();
    if (this.depths || !this.blobs.length) return;
    const w = this.maskW;
    const h = this.maskH;
    const depths = this.blobs.map((b) => {
      const v: number[] = [];
      for (const i of b.probes) {
        const x = i % w;
        const y = (i - x) / w;
        let d = 0;
        try {
          d = depthAt((x + 0.5) / w, (y + 0.5) / h);
        } catch {
          d = 0;
        }
        if (d > 0.05 && Number.isFinite(d)) v.push(d);
      }
      return v.length >= 3 ? median(v) : NaN;
    });
    this.depths = depths;
    this.upload(depths);
  }

  private upload(depths: number[] | null): void {
    const { keep, distance } = occluders(this.blobs, depths);
    if (!keep.length) {
      this.mesh.setEnabled(false);
      return;
    }
    const data = paint(keep, this.maskW, this.maskH);
    if (!this.tex || this.tex.getSize().width !== this.maskW || this.tex.getSize().height !== this.maskH) {
      this.tex?.dispose();
      this.tex = new RawTexture(data, this.maskW, this.maskH, Constants.TEXTUREFORMAT_R, this.scene, false, false, Texture.BILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_UNSIGNED_BYTE);
      this.tex.wrapU = Texture.CLAMP_ADDRESSMODE;
      this.tex.wrapV = Texture.CLAMP_ADDRESSMODE;
      this.mat.setTexture('mask', this.tex);
    } else {
      this.tex.update(data);
    }
    this.distance = distance;
    this.mesh.setEnabled(true);
  }

  /** Keeps the card in front of the camera, at the hand's distance, covering the whole view. */
  private place(): void {
    if (!this.mesh.isEnabled()) return;
    // A phone whose network answers slowly (the CPU fallback on a weak phone)
    // would otherwise see every mask expire before the next one arrives.
    const ttl = Math.max(MASK_TTL_MS, this.intervalMs + 2 * this.latency);
    if (performance.now() - this.maskAt > ttl) {
      this.mesh.setEnabled(false);
      return;
    }
    const cam = (this.src.camera as Camera & { rigCameras?: Camera[] }).rigCameras?.[0] ?? this.src.camera;
    const p = cam.getProjectionMatrix().m;
    const tanX = 1 / Math.abs(p[0]!);
    const tanY = 1 / Math.abs(p[5]!);
    // Never in front of the near plane, where it would be clipped away.
    const d = Math.max(this.distance, cam.minZ * 1.5);
    const fwd = cam.getDirection(Vector3.Forward(this.scene.useRightHandedSystem));
    this.mesh.position.copyFrom(cam.globalPosition.add(fwd.scale(d)));
    this.mesh.rotationQuaternion = cam.absoluteRotation.clone();
    // Oversized: off-centre lenses and the frame's own lag.
    this.mesh.scaling.set(2 * d * tanX * 1.4, 2 * d * tanY * 1.4, 1);
  }

  /** For diagnostics: loading, running, or stopped. */
  get state(): string {
    return this.stopped ? 'stopped' : this.ready ? (this.mesh.isEnabled() ? 'on' : 'idle') : 'loading';
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    window.clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker = null;
    this.mesh.setEnabled(false);
  }

  dispose(): void {
    this.stop();
    this.scene.onBeforeRenderObservable.remove(this.obs);
    this.scene.setRenderingOrder(0, null, null, null);
    this.mesh.dispose();
    this.mat.dispose();
    this.tex?.dispose();
  }
}
