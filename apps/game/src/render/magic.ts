/**
 * Magic effects: snowfall over a spot, swirling star dust, glints twinkling
 * all over a tree, and fairies that fly loops and light the floor under them.
 *
 * Every particle is a quad whose motion is computed entirely in the vertex
 * shader from a clock and a few random numbers baked into the mesh: the CPU
 * does nothing per particle, and since the clock is the wall clock, everyone
 * looking at the same tree sees the same fairy in the same place.
 *
 * Effects are attached to a placement's node (see ItemRenderer): they move,
 * turn and scale with it, and go away with it.
 */
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3, Vector4 } from '@babylonjs/core/Maths/math.vector';
import { Effect } from '@babylonjs/core/Materials/effect';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { Constants } from '@babylonjs/core/Engines/constants';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import type { ParticleSystem } from '@babylonjs/core/Particles/particleSystem';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import type { Texture } from '@babylonjs/core/Materials/Textures/texture';
import type { Scene } from '@babylonjs/core/scene';
import { TREE } from '@vw/module-newyear';
import { Quality } from './quality';

export type MagicKind = 'snowfall' | 'stardust' | 'glints' | 'fairy';

export interface MagicSpec {
  kind: MagicKind;
  /** Main colour (hex). */
  color?: string;
  /** Size of the effect in metres (radius of the snowfall / dust column / fairy loop). */
  radius?: number;
  /** Height in metres (snowfall start, dust column, fairy flight height). */
  height?: number;
  /** Size step chosen by the player (1 = as sold): bigger sparks, more of them. */
  scale?: number;
  /** Particle count on the best tier, instead of the kind's default. */
  count?: number;
  /** Flake size multiplier (snowfall seen from afar needs bigger flakes). */
  flake?: number;
}

/** Reads `components.magic` of a catalogue item. */
export function magicSpecOf(def: { components?: Record<string, unknown> }): MagicSpec | null {
  const m = def.components?.magic as Partial<MagicSpec> | undefined;
  if (!m || typeof m.kind !== 'string') return null;
  if (!['snowfall', 'stardust', 'glints', 'fairy'].includes(m.kind)) return null;
  return m as MagicSpec;
}

const KIND_ID: Record<MagicKind, number> = { snowfall: 0, stardust: 1, glints: 2, fairy: 3 };

/** Base particle counts on the best tier; lower tiers scale them down. */
const COUNT: Record<MagicKind, number> = { snowfall: 900, stardust: 420, glints: 140, fairy: 160 };

// Shared clock. Wrapped every hour so 32-bit floats in the shader stay precise;
// the jump is one frame, once an hour.
const PERIOD = 3600;
export function magicTime(): number {
  return (Date.now() % (PERIOD * 1000)) / 1000;
}

const VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec4 rnd;
uniform mat4 world;
uniform mat4 view;
uniform mat4 projection;
uniform float time;
uniform float kind;
uniform vec4 p0;
uniform vec4 p1;
uniform float sizeK;
varying vec2 vUv;
varying float vA;
varying float vType;
varying vec4 vR;

const float TAU = 6.2831853;

vec3 fairyPath(float t) {
  float a = t * p0.z + p1.x;
  float r = p0.x * (0.78 + 0.22 * sin(t * 0.37 + p1.y));
  float y = p0.y + 0.22 * sin(t * 0.83 + p1.z) + 0.07 * sin(t * 2.9 + p1.x);
  return vec3(cos(a) * r, y, sin(a) * r * 0.86) + vec3(0.04 * sin(t * 5.1), 0.0, 0.04 * cos(t * 4.3));
}

void main() {
  vec2 corner = position.xy;
  float type = position.z;
  vUv = corner;
  vType = type;
  vR = rnd;
  float scaleW = length(world[0].xyz);
  vec3 local = vec3(0.0);
  float size = 0.02;
  float alpha = 1.0;

  if (kind < 0.5) {
    // Snowfall: flakes drift down inside a disc and melt at the floor.
    float R = p0.x;
    float H = p0.y;
    float speed = 0.22 + 0.2 * rnd.z;
    float fall = mod(time * speed + rnd.w * H, H);
    float y = H - fall;
    float ang = rnd.x * TAU;
    float rad = R * sqrt(rnd.y);
    float sway = 0.05 + 0.06 * rnd.z;
    local = vec3(cos(ang) * rad + sin(time * (0.7 + rnd.w) + rnd.x * 20.0) * sway, y, sin(ang) * rad + cos(time * (0.6 + rnd.y) + rnd.z * 20.0) * sway);
    size = mix(0.007, 0.02, rnd.z * rnd.z) ;
    // Rare big soft flakes close to the eye read as depth.
    if (rnd.w > 0.96) size *= 2.2;
    alpha = smoothstep(0.0, 0.12, y) * smoothstep(H, H - 0.4, y);
  } else if (kind < 1.5) {
    // Star dust: motes spiral up a soft column and twinkle.
    float R = p0.x;
    float H = p0.y;
    float rise = mod(time * (0.05 + 0.07 * rnd.y) + rnd.w * H, H);
    float k = rise / H;
    float ang = rnd.x * TAU + time * (0.25 + 0.35 * rnd.z) * (rnd.y > 0.5 ? 1.0 : -1.0);
    float rad = R * (0.25 + 0.75 * sqrt(rnd.z)) * (1.0 - 0.45 * k);
    local = vec3(cos(ang) * rad, rise + 0.02, sin(ang) * rad);
    float tw = 0.5 + 0.5 * sin(time * (2.0 + 5.0 * rnd.y) + rnd.x * 40.0);
    alpha = pow(tw, 3.0) * smoothstep(0.0, 0.15, k) * smoothstep(1.0, 0.7, k);
    size = mix(0.008, 0.022, rnd.y);
  } else if (kind < 2.5) {
    // Glints over the crown of a tree (tree coordinates; the node stretches them to its size).
    float y0 = p0.x;
    float y1 = p0.y;
    float y = y0 + (y1 - y0) * pow(rnd.x, 0.8);
    float coneR = p0.z * (1.0 - (y - y0) / (p0.w - y0));
    float ang = rnd.y * TAU;
    float rad = coneR * (0.86 + 0.16 * rnd.z);
    local = vec3(sin(ang) * rad, y, cos(ang) * rad);
    // Each glint flashes briefly now and then, like light catching tinsel.
    float ph = fract(time * (0.18 + 0.25 * rnd.w) + rnd.z);
    alpha = pow(max(0.0, 1.0 - abs(ph - 0.5) * 7.0), 1.6);
    size = mix(0.03, 0.06, rnd.w) * (0.4 + 0.6 * alpha);
  } else {
    // Fairy: body (type 1), a trail of sparks (type 0), a pool of light on the floor (type 2).
    if (type < 0.5) {
      float L = 1.7;
      float age = fract(time / L + rnd.w) * L;
      vec3 born = fairyPath(time - age);
      vec3 drift = (rnd.xyz - 0.5) * vec3(0.1, 0.06, 0.1) * age;
      local = born + drift + vec3(0.0, -0.06 * age * age, 0.0);
      float life = 1.0 - age / L;
      float tw = 0.55 + 0.45 * sin(time * 18.0 + rnd.x * 60.0);
      alpha = life * life * tw;
      size = mix(0.006, 0.016, rnd.y) * (0.5 + 0.5 * life);
    } else if (type < 1.5) {
      local = fairyPath(time);
      size = 0.085;
    } else {
      vec3 f = fairyPath(time);
      float h = max(0.05, f.y);
      local = vec3(f.x, 0.004, f.z);
      size = 0.25 + 0.35 * h;
      alpha = 0.55 / (1.0 + 2.5 * h * h);
    }
  }

  vA = alpha;
  size *= sizeK;
  if (type > 1.5) {
    // Lies flat on the floor.
    vec4 wp = world * vec4(local + vec3(corner.x * size, 0.0, corner.y * size) / scaleW, 1.0);
    gl_Position = projection * view * wp;
  } else {
    vec4 vp = view * world * vec4(local, 1.0);
    vp.xy += corner * size * scaleW;
    gl_Position = projection * vp;
  }
}
`;

const FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying float vA;
varying float vType;
varying vec4 vR;
uniform float kind;
uniform float time;
uniform vec3 color;
uniform vec3 color2;

void main() {
  vec2 c = vUv;
  float d = length(c);
  vec3 col = color;
  float a = 0.0;
  if (kind < 0.5) {
    // Soft flake with a brighter core.
    a = smoothstep(1.0, 0.15, d);
    col = mix(color, vec3(1.0), smoothstep(0.5, 0.0, d));
    a *= 0.9;
  } else if (kind < 1.5) {
    a = exp(-d * d * 5.0) + 0.6 * exp(-d * d * 40.0);
    col = mix(color, vec3(1.0, 0.98, 0.9), exp(-d * d * 30.0));
  } else if (kind < 2.5) {
    // Four-pointed star with a hot centre.
    float rays = exp(-abs(c.x) * 28.0) * exp(-abs(c.y) * 2.6) + exp(-abs(c.y) * 28.0) * exp(-abs(c.x) * 2.6);
    a = rays + exp(-d * d * 22.0);
    col = mix(color, vec3(1.0), exp(-d * d * 14.0));
  } else {
    if (vType < 0.5) {
      a = exp(-d * d * 6.0);
      col = mix(color, vec3(1.0), exp(-d * d * 24.0));
    } else if (vType < 1.5) {
      // Glowing body with two pairs of beating wings.
      float flap = 0.55 + 0.45 * abs(sin(time * 26.0));
      vec2 w = vec2(abs(c.x) / flap, c.y);
      float upper = smoothstep(1.0, 0.75, length((w - vec2(0.48, 0.2)) * vec2(1.6, 2.1)));
      float lower = smoothstep(1.0, 0.75, length((w - vec2(0.36, -0.22)) * vec2(2.4, 2.8)));
      float wings = max(upper, lower) * step(0.06, abs(c.x));
      float vein = 0.75 + 0.25 * sin((w.x + w.y) * 40.0);
      float core = exp(-d * d * 60.0);
      float halo = exp(-d * d * 7.0) * 0.55;
      vec3 wingCol = mix(color2, vec3(1.0), 0.35) * vein;
      col = wingCol * wings * 0.55 + vec3(1.0, 0.97, 0.88) * core * 2.0 + color * halo;
      a = clamp(wings * 0.5 + core + halo, 0.0, 1.0);
      gl_FragColor = vec4(col * a, 0.0);
      return;
    } else {
      a = exp(-d * d * 3.5) * 0.9;
    }
  }
  a *= vA;
  if (a < 0.003) discard;
  if (kind < 0.5) {
    // Snow is drawn with normal blending: real flakes hide what is behind them.
    gl_FragColor = vec4(col, a);
  } else {
    // Light adds up (premultiplied, alpha untouched): it brightens the camera picture too.
    gl_FragColor = vec4(col * a, 0.0);
  }
}
`;

let shadersRegistered = false;
function registerShaders(): void {
  if (shadersRegistered) return;
  Effect.ShadersStore['vwMagicVertexShader'] = VERTEX;
  Effect.ShadersStore['vwMagicFragmentShader'] = FRAGMENT;
  shadersRegistered = true;
}

/** A deterministic random source, so one effect looks the same on every phone. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function hashText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** One quad per particle: corners in position.xy, its type in position.z. */
function buildQuads(scene: Scene, name: string, types: number[], seed: number): Mesh {
  const n = types.length;
  const pos = new Float32Array(n * 12);
  const rnd = new Float32Array(n * 16);
  const idx = new Uint32Array(n * 6);
  const r = rng(seed);
  const corners = [-1, -1, 1, -1, 1, 1, -1, 1];
  for (let i = 0; i < n; i++) {
    const a = r(), b = r(), c = r(), d = r();
    for (let k = 0; k < 4; k++) {
      pos[i * 12 + k * 3] = corners[k * 2]!;
      pos[i * 12 + k * 3 + 1] = corners[k * 2 + 1]!;
      pos[i * 12 + k * 3 + 2] = types[i]!;
      rnd.set([a, b, c, d], i * 16 + k * 4);
    }
    idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  }
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = pos;
  vd.indices = idx;
  vd.applyToMesh(mesh, false);
  mesh.setVerticesData('rnd', rnd, false, 4);
  // Positions are made up in the shader: never cull by the quad corners.
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.setBoundingInfo(new BoundingInfo(new Vector3(-3, -0.5, -3), new Vector3(3, 4, 3)));
  mesh.isPickable = false;
  mesh.doNotSyncBoundingInfo = true;
  return mesh;
}

export interface MagicHandle {
  dispose(): void;
}

interface Live {
  mesh: Mesh;
  mat: ShaderMaterial;
  spec: MagicSpec;
  node: TransformNode;
  seed: number;
  light: PointLight | null;
  path: (t: number) => Vector3;
}

/** Fairy flight in the effect's own frame; the same formula as the shader. */
function fairyPathFn(p0: number[], p1: number[]): (t: number) => Vector3 {
  return (t) => {
    const a = t * p0[2]! + p1[0]!;
    const r = p0[0]! * (0.78 + 0.22 * Math.sin(t * 0.37 + p1[1]!));
    const y = p0[1]! + 0.22 * Math.sin(t * 0.83 + p1[2]!) + 0.07 * Math.sin(t * 2.9 + p1[0]!);
    return new Vector3(Math.cos(a) * r + 0.04 * Math.sin(t * 5.1), y, Math.sin(a) * r * 0.86 + 0.04 * Math.cos(t * 4.3));
  };
}

export class MagicFx {
  private readonly live = new Set<Live>();
  private realWorld = false;
  private burstTex: Texture | null = null;

  constructor(private readonly scene: Scene) {
    registerShaders();
    scene.onBeforeRenderObservable.add(() => this.tick());
    Quality.onChange(() => this.rebuildAll());
  }

  /** Over the camera: fairies' own lights only where the device can afford them. */
  setRealWorld(real: boolean): void {
    this.realWorld = real;
  }

  attach(node: TransformNode, spec: MagicSpec, seedText: string): MagicHandle {
    const seed = hashText(seedText);
    const live = this.build(node, spec, seed);
    this.live.add(live);
    const off = node.onDisposeObservable.add(() => this.drop(live));
    return {
      dispose: () => {
        node.onDisposeObservable.remove(off);
        this.drop(live);
      },
    };
  }

  private drop(live: Live): void {
    if (!this.live.delete(live)) return;
    live.mesh.dispose(false, false);
    live.mat.dispose();
    live.light?.dispose();
  }

  private rebuildAll(): void {
    for (const old of [...this.live]) {
      this.drop(old);
      if (!old.node.isDisposed()) this.live.add(this.build(old.node, old.spec, old.seed));
    }
  }

  private build(node: TransformNode, spec: MagicSpec, seed: number): Live {
    const scene = this.scene;
    const kind = spec.kind;
    const k = spec.scale ?? 1;
    const count = Math.max(24, Math.round((spec.count ?? COUNT[kind]) * Quality.particles * Math.min(1.6, k * k)));
    const types: number[] = [];
    if (kind === 'fairy') {
      types.push(2, 1);
      for (let i = 0; i < count; i++) types.push(0);
    } else {
      for (let i = 0; i < count; i++) types.push(0);
    }
    const mesh = buildQuads(scene, `magic-${kind}-${seed}`, types, seed);
    mesh.parent = node;
    const mat = new ShaderMaterial(
      `magic-mat-${kind}-${seed}`,
      scene,
      { vertex: 'vwMagic', fragment: 'vwMagic' },
      {
        attributes: ['position', 'rnd'],
        uniforms: ['world', 'view', 'projection', 'time', 'kind', 'sizeK', 'p0', 'p1', 'color', 'color2'],
        needAlphaBlending: true,
      },
    );
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    mat.alphaMode = kind === 'snowfall' ? Constants.ALPHA_COMBINE : Constants.ALPHA_ONEONE;
    const col = Color3.FromHexString(spec.color ?? (kind === 'snowfall' ? '#ffffff' : kind === 'stardust' ? '#ffd88a' : kind === 'glints' ? '#fff3d0' : '#9fe8ff'));
    mat.setFloat('kind', KIND_ID[kind]);
    mat.setFloat('sizeK', kind === 'snowfall' ? spec.flake ?? 1 : k);
    mat.setColor3('color', col);
    const r = rng(seed ^ 0x9e3779b9);
    let p0 = [0, 0, 0, 0];
    let p1 = [0, 0, 0, 0];
    let path: (t: number) => Vector3 = () => Vector3.Zero();
    if (kind === 'snowfall') p0 = [spec.radius ?? 1.1, spec.height ?? 2.6, 0, 0];
    else if (kind === 'stardust') p0 = [spec.radius ?? 0.45, spec.height ?? 1.8, 0, 0];
    else if (kind === 'glints') p0 = [TREE.trunkHeight + 0.05, TREE.height - 0.12, TREE.baseRadius, TREE.height];
    else {
      const dir = r() > 0.5 ? 1 : -1;
      p0 = [spec.radius ?? 0.75, spec.height ?? 1.15, dir * (0.42 + 0.2 * r()), 0];
      p1 = [r() * Math.PI * 2, r() * 6, r() * 6, 0];
      path = fairyPathFn(p0, p1);
      // Wings in a softer neighbouring hue.
      const hsv = col.toHSV();
      mat.setColor3('color2', Color3.FromHSV((hsv.r + 40) % 360, Math.min(1, hsv.g * 0.6), 1));
    }
    mat.setVector4('p0', new Vector4(p0[0]!, p0[1]!, p0[2]!, p0[3]!));
    mat.setVector4('p1', new Vector4(p1[0]!, p1[1]!, p1[2]!, p1[3]!));
    mat.setFloat('time', magicTime());
    mesh.material = mat;
    // After opaque items, with the other see-through things.
    mesh.alphaIndex = 10;

    let light: PointLight | null = null;
    if (kind === 'fairy' && this.fairyLightsInUse() < (Quality.tier === 2 ? 2 : Quality.tier === 1 ? 1 : 0)) {
      light = new PointLight(`magic-light-${seed}`, Vector3.Zero(), scene);
      light.diffuse = Color3.Lerp(col, Color3.White(), 0.35);
      light.specular = light.diffuse;
      light.intensity = 0.22;
      light.range = 1.6;
      light.parent = node;
    }
    return { mesh, mat, spec, node, seed, light, path };
  }

  private fairyLightsInUse(): number {
    let n = 0;
    for (const l of this.live) if (l.light) n++;
    return n;
  }

  private tick(): void {
    if (!this.live.size) return;
    const t = magicTime();
    for (const l of this.live) {
      l.mat.setFloat('time', t);
      if (l.light) {
        l.light.position.copyFrom(l.path(t));
        // A soft flicker, like a candle.
        l.light.intensity = (this.realWorld ? 0.16 : 0.22) * (0.85 + 0.15 * Math.sin(t * 13 + l.seed));
      }
    }
  }

  /**
   * A puff of golden stars, e.g. where an item has just been put or touched.
   * Short-lived and capped, so tapping like mad costs nothing.
   */
  burst(at: Vector3, hex = '#ffd27a'): void {
    if (this.scene.particleSystems.filter((p) => p.name === 'magic-burst').length > 3) return;
    // The particle system is loaded on first use: it isn't needed to start the game.
    void import('@babylonjs/core/Particles/particleSystem').then(({ ParticleSystem }) => this.burstWith(ParticleSystem, at, hex));
  }

  private burstWith(ParticleSystem: typeof import('@babylonjs/core/Particles/particleSystem').ParticleSystem, at: Vector3, hex: string): void {
    const ps = new ParticleSystem('magic-burst', Math.round(60 * Quality.particles) + 20, this.scene);
    ps.particleTexture = this.starTexture();
    ps.emitter = at.clone();
    ps.createSphereEmitter(0.08, 1);
    const c = Color3.FromHexString(hex);
    ps.color1 = new Color4(c.r, c.g, c.b, 1);
    ps.color2 = new Color4(1, 1, 1, 1);
    ps.colorDead = new Color4(c.r, c.g, c.b, 0);
    ps.minSize = 0.015;
    ps.maxSize = 0.045;
    ps.minLifeTime = 0.45;
    ps.maxLifeTime = 1.0;
    ps.minEmitPower = 0.35;
    ps.maxEmitPower = 1.0;
    ps.gravity = new Vector3(0, -0.9, 0);
    ps.addDragGradient(0, 0.2);
    ps.addDragGradient(1, 0.7);
    ps.minAngularSpeed = -4;
    ps.maxAngularSpeed = 4;
    ps.blendMode = ParticleSystem.BLENDMODE_ADD;
    ps.manualEmitCount = ps.getCapacity();
    ps.targetStopDuration = 1.2;
    ps.disposeOnStop = true;
    ps.start();
  }

  private starTexture(): Texture {
    if (this.burstTex) return this.burstTex;
    const t = new DynamicTexture('magic-star', { width: 64, height: 64 }, this.scene, true);
    const ctx = t.getContext() as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,250,230,0.9)');
    g.addColorStop(1, 'rgba(255,240,200,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(32, 2);
    ctx.lineTo(32, 62);
    ctx.moveTo(2, 32);
    ctx.lineTo(62, 32);
    ctx.stroke();
    t.hasAlpha = true;
    t.update();
    this.burstTex = t as unknown as Texture;
    return this.burstTex;
  }
}

/**
 * Shop picture of an effect, drawn in 2D (an effect has no model to render):
 * glowing light on a transparent background, like the effect itself.
 */
export async function magicThumbnail(spec: MagicSpec, size: number): Promise<Blob | null> {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  const s = size / 160;
  const col = spec.color ?? '#ffffff';
  const r = rng(hashText(spec.kind + col));
  const glow = (x: number, y: number, rad: number, c: string, a = 1): void => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.25, hexA(c, 0.85 * a));
    g.addColorStop(1, hexA(c, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  };
  const star4 = (x: number, y: number, len: number, c: string): void => {
    ctx.save();
    ctx.translate(x, y);
    for (const rot of [0, Math.PI / 2]) {
      ctx.rotate(rot);
      const g = ctx.createLinearGradient(-len, 0, len, 0);
      g.addColorStop(0, hexA(c, 0));
      g.addColorStop(0.5, 'rgba(255,255,255,1)');
      g.addColorStop(1, hexA(c, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, len, len * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    glow(x, y, len * 0.45, c);
  };
  ctx.globalCompositeOperation = 'lighter';
  if (spec.kind === 'snowfall') {
    for (let i = 0; i < 46; i++) {
      const x = 18 * s + r() * 124 * s;
      const y = 12 * s + r() * 136 * s;
      glow(x, y, (2 + r() * r() * 7) * s, '#dbe9ff', 0.55 + r() * 0.45);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineCap = 'round';
    for (const [x, y, l] of [[56, 54, 17], [108, 92, 13], [70, 118, 10]] as const) {
      ctx.lineWidth = 2.4 * s;
      for (let k = 0; k < 3; k++) {
        const a = (k * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo((x - Math.cos(a) * l) * s, (y - Math.sin(a) * l) * s);
        ctx.lineTo((x + Math.cos(a) * l) * s, (y + Math.sin(a) * l) * s);
        ctx.stroke();
      }
    }
  } else if (spec.kind === 'stardust') {
    for (let i = 0; i < 90; i++) {
      const t = i / 90;
      const a = t * Math.PI * 7;
      const rad = (14 + 46 * (1 - t)) * s;
      const x = 80 * s + Math.cos(a) * rad + (r() - 0.5) * 8 * s;
      const y = 148 * s - t * 132 * s + Math.sin(a) * rad * 0.25;
      glow(x, y, (1.5 + r() * 4.5) * s, col, 0.4 + 0.6 * r());
    }
    star4(80 * s, 34 * s, 22 * s, col);
    star4(52 * s, 92 * s, 12 * s, col);
  } else if (spec.kind === 'glints') {
    ctx.globalCompositeOperation = 'source-over';
    const g = ctx.createLinearGradient(0, 20 * s, 0, 150 * s);
    g.addColorStop(0, 'rgba(120,180,140,0.35)');
    g.addColorStop(1, 'rgba(40,90,60,0.55)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(80 * s, 16 * s);
    ctx.lineTo(132 * s, 146 * s);
    ctx.lineTo(28 * s, 146 * s);
    ctx.closePath();
    ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    for (const [x, y, l] of [[80, 40, 18], [64, 80, 12], [100, 96, 16], [58, 124, 13], [108, 132, 10], [84, 112, 8]] as const) star4(x * s, y * s, l * s, col);
  } else {
    // Fairy: a glowing body, two pairs of wings and a trail of sparks.
    const hsv = Color3.FromHexString(col).toHSV();
    const wing = Color3.FromHSV((hsv.r + 40) % 360, Math.min(1, hsv.g * 0.6), 1).toHexString();
    for (let i = 0; i < 34; i++) {
      const t = i / 34;
      const x = (96 - t * 78 + Math.sin(t * 9) * 6) * s;
      const y = (72 + t * 64 + Math.cos(t * 7) * 5) * s;
      glow(x, y, (1.2 + 3.5 * (1 - t) * r()) * s, col, 0.9 * (1 - t));
    }
    ctx.globalCompositeOperation = 'source-over';
    for (const [dx, dy, w, h, rot] of [[-20, -14, 22, 13, -0.6], [20, -14, 22, 13, 0.6], [-14, 10, 13, 8, 0.5], [14, 10, 13, 8, -0.5]] as const) {
      ctx.save();
      ctx.translate((100 + dx) * s, (62 + dy) * s);
      ctx.rotate(rot);
      const wg = ctx.createRadialGradient(0, 0, 0, 0, 0, w * s);
      wg.addColorStop(0, 'rgba(255,255,255,0.85)');
      wg.addColorStop(1, hexA(wing, 0.35));
      ctx.fillStyle = wg;
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 1.2 * s;
      ctx.beginPath();
      ctx.ellipse(0, 0, w * s, h * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.globalCompositeOperation = 'lighter';
    glow(100 * s, 62 * s, 30 * s, col, 0.9);
    glow(100 * s, 62 * s, 9 * s, '#ffffff', 1);
  }
  return new Promise((res) => cv.toBlob((b) => res(b), 'image/png'));
}

function hexA(hex: string, a: number): string {
  const c = Color3.FromHexString(hex);
  return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;
}
