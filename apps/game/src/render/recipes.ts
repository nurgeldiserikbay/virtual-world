/**
 * Cartoon-style procedural models. Every item stands on its origin (bottom
 * centre) and faces +z. Bigger parts get an "inverted hull" outline — a
 * slightly inflated, inside-out copy drawn in a dark colour — which gives the
 * hand-drawn look and works with instancing, AR and any device.
 *
 * Real models (GLB) can replace a recipe through ItemDef.visual later.
 */
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { Material } from '@babylonjs/core/Materials/material';
import { CubeTexture } from '@babylonjs/core/Materials/Textures/cubeTexture';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateSphere as CreateSphereRaw } from '@babylonjs/core/Meshes/Builders/sphereBuilder';

/**
 * Spheres with a sensible number of segments. A 7 cm bauble is a few dozen
 * pixels on a phone: 14 segments look as round as 32 with smooth normals,
 * at a quarter of the triangles. Tiny parts (bulbs, buttons, eyes) get fewer.
 */
function CreateSphere(name: string, o: { diameter?: number; segments?: number }, scene: Scene): Mesh {
  const d = o.diameter ?? 1;
  const cap = d <= 0.05 ? 5 : d <= 0.15 ? 14 : 20;
  return CreateSphereRaw(name, { ...o, segments: Math.min(o.segments ?? 32, cap) }, scene);
}
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { CreateTube } from '@babylonjs/core/Meshes/Builders/tubeBuilder';
import { CreateCapsule } from '@babylonjs/core/Meshes/Builders/capsuleBuilder';
import { ExtrudePolygon } from '@babylonjs/core/Meshes/Builders/polygonBuilder';
import type { Scene } from '@babylonjs/core/scene';
import earcut from 'earcut';
import type { ItemDef } from '@vw/shared';
import { TREE } from '@vw/module-newyear';
import { buildFir, FIR_TYPES, firRadiusAt } from './fir';

export const PALETTE = {
  outline: '#2b2238',
  pine: '#2f9e5b',
  pineLight: '#41b56c',
  snow: '#f4f8ff',
  wood: '#a8683a',
  woodDark: '#7a4b2a',
  red: '#e0463e',
  gold: '#f2c14e',
  coal: '#2d2a32',
  carrot: '#f2892b',
  blush: '#ff9fb0',
  ginger: '#c97a3d',
  icing: '#fff6ee',
  glowWarm: '#ffd27a',
} as const;

export interface MatOptions {
  emissive?: boolean;
  /** Smooth and shiny (lacquer, glass). */
  glossy?: boolean;
  /** Metal: reflects the room in its own colour (gold, silver, foil). */
  metal?: boolean;
  /** 0 = mirror, 1 = chalk. Overrides glossy. */
  roughness?: number;
  alpha?: number;
  /** Fine sparkle (glitter, frosting, snow). */
  sparkle?: boolean;
}

export type MatFactory = (hex: string, opts?: MatOptions) => PBRMaterial;

/** Where the reflections come from: a soft, prefiltered room light probe. */
export function ensureEnvironment(scene: Scene): void {
  if (scene.environmentTexture || scene.metadata?.envLoading) return;
  scene.metadata = { ...(scene.metadata ?? {}), envLoading: true };
  // Used only once it has loaded: a missing or broken file must never stop the
  // scene from drawing (items simply have no reflections then).
  const tex = new CubeTexture(
    `${import.meta.env.BASE_URL ?? '/'}env/room.env`,
    scene,
    null,
    false,
    null,
    () => {
      tex.name = 'room-env';
      scene.environmentTexture = tex;
    },
    (msg) => {
      console.warn('No reflections:', msg);
      tex.dispose();
    },
    undefined,
    true,
    '.env',
  );
  scene.environmentIntensity = 1.1;
  const ip = scene.imageProcessingConfiguration;
  // Neutral tone mapping keeps the colours of things as they are.
  ip.toneMappingEnabled = true;
  ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL;
}

/** A shared sparkle map: scattered bright flecks that catch the light. */
function sparkleTexture(scene: Scene): Texture {
  const found = scene.getTextureByName('sparkle-tex') as Texture | null;
  if (found) return found;
  const t = new DynamicTexture('sparkle-tex', { width: 256, height: 256 }, scene, true);
  const ctx = t.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = '#7a7a7a';
  ctx.fillRect(0, 0, 256, 256);
  let s = 12345;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2600; i++) {
    const v = 120 + Math.floor(r() * 135);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(Math.floor(r() * 256), Math.floor(r() * 256), 1 + Math.floor(r() * 2), 1 + Math.floor(r() * 2));
  }
  t.update();
  t.wrapU = Texture.WRAP_ADDRESSMODE;
  t.wrapV = Texture.WRAP_ADDRESSMODE;
  t.uScale = 3;
  t.vScale = 3;
  return t;
}

export function makeMaterialFactory(scene: Scene): MatFactory {
  ensureEnvironment(scene);
  const cache = new Map<string, PBRMaterial>();
  return (hex, opts = {}) => {
    const rough = opts.roughness ?? (opts.metal ? 0.22 : opts.glossy ? 0.12 : 0.7);
    const key = `${hex}|${opts.emissive ? 1 : 0}|${opts.metal ? 1 : 0}|${rough}|${opts.alpha ?? 1}|${opts.sparkle ? 1 : 0}`;
    let m = cache.get(key);
    if (!m) {
      m = new PBRMaterial(`mat-${key}`, scene);
      const c = Color3.FromHexString(hex);
      m.albedoColor = c.toLinearSpace();
      m.metallic = opts.metal ? 1 : 0;
      m.roughness = rough;
      if (opts.emissive) {
        m.emissiveColor = c.toLinearSpace().scale(1.6);
        m.environmentIntensity = 0.4;
      }
      if (opts.sparkle) {
        // Flecks vary the metal's roughness: some catch the light, some don't.
        m.metallicTexture = sparkleTexture(scene);
        m.useRoughnessFromMetallicTextureGreen = true;
        m.useMetallnessFromMetallicTextureBlue = !opts.metal;
      }
      if (opts.alpha !== undefined && opts.alpha < 1) {
        m.alpha = opts.alpha;
        m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
      }
      cache.set(key, m);
    }
    return m;
  };
}

function outlineMaterial(scene: Scene): StandardMaterial {
  const existing = scene.getMaterialByName('outline-mat') as StandardMaterial | null;
  if (existing) return existing;
  const m = new StandardMaterial('outline-mat', scene);
  m.disableLighting = true;
  m.emissiveColor = Color3.FromHexString(PALETTE.outline);
  m.diffuseColor = Color3.Black();
  m.specularColor = Color3.Black();
  m.backFaceCulling = true;
  return m;
}

/**
 * Inflated inside-out copy of a mesh: only its far side is drawn, so it shows
 * as a dark line around the silhouette.
 */
/** Outlines are thinner than classic cartoons: just enough to read the shape. */
export const OUTLINE_SCALE = 0.65;
/** Cartoon outlines around items. Off: the game aims at a realistic look. */
const STYLISED = false;

/** Ink outlines in the menu scene and shared 3D views, none over the camera. */
export function setOutlineStyle(scene: Scene, realWorld: boolean): void {
  const m = outlineMaterial(scene);
  m.emissiveColor = Color3.FromHexString(PALETTE.outline);
  // Real things have no ink lines: over the camera the outlines disappear.
  m.alpha = realWorld ? 0 : 1;
}

export function outlineHull(part: Mesh, thickness: number, scene: Scene): Mesh {
  thickness *= OUTLINE_SCALE;
  const h = part.clone(`${part.name}-hull`)!;
  h.makeGeometryUnique();
  const pos = h.getVerticesData(VertexBuffer.PositionKind)!;
  const nor = h.getVerticesData(VertexBuffer.NormalKind)!;
  const s = part.scaling;
  for (let i = 0; i < pos.length; i += 3) {
    pos[i]! += (nor[i]! * thickness) / s.x;
    pos[i + 1]! += (nor[i + 1]! * thickness) / s.y;
    pos[i + 2]! += (nor[i + 2]! * thickness) / s.z;
  }
  h.setVerticesData(VertexBuffer.PositionKind, pos);
  h.flipFaces(false);
  h.material = outlineMaterial(scene);
  return h;
}

interface PartOpts {
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
  /** Draw an outline around this part (default true). Off for tiny details. */
  outline?: boolean;
}

/** Collects parts and their outlines, then merges them into one mesh. */
class Model {
  private readonly parts: Mesh[] = [];
  private readonly outlined: Mesh[] = [];

  constructor(
    readonly scene: Scene,
    readonly mat: MatFactory,
    private readonly thickness: number,
  ) {}

  add(mesh: Mesh, material: Material, o: PartOpts = {}): Mesh {
    mesh.material = material;
    if (o.pos) mesh.position.set(...o.pos);
    if (o.rot) mesh.rotation.set(...o.rot);
    if (o.scale) mesh.scaling.set(...o.scale);
    this.parts.push(mesh);
    if (o.outline !== false) this.outlined.push(mesh);
    return mesh;
  }

  build(name: string): Mesh {
    // Realistic look: no ink outlines (outlineHull is kept for stylised items).
    const all = [...this.parts, ...(STYLISED ? this.outlined.map((p) => outlineHull(p, this.thickness, this.scene)) : [])];
    const merged = Mesh.MergeMeshes(all, true, true, undefined, false, true);
    if (!merged) throw new Error(`Failed to build ${name}`);
    merged.name = name;
    return merged;
  }
}

/** Wrapping paper: the present's colour with a pattern chosen by the item. */
function wrappingPaper(scene: Scene, hex: string, seedText: string): PBRMaterial {
  const pattern = [...seedText].reduce((a, c) => a + c.charCodeAt(0), 0) % 3;
  const name = `paper-${hex}-${pattern}`;
  const found = scene.getMaterialByName(name) as PBRMaterial | null;
  if (found) return found;
  const t = new DynamicTexture(`${name}-tex`, { width: 256, height: 256 }, scene, true);
  const ctx = t.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.strokeStyle = 'rgba(255,240,200,0.8)';
  if (pattern === 0) {
    // Diagonal stripes.
    ctx.lineWidth = 14;
    for (let x = -256; x < 512; x += 52) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 256, 256);
      ctx.stroke();
    }
  } else if (pattern === 1) {
    // Polka dots.
    for (let y = 16; y < 256; y += 40) for (let x = (y / 40) % 2 ? 36 : 16; x < 256; x += 40) {
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Little stars.
    ctx.fillStyle = 'rgba(255,225,140,0.95)';
    for (let y = 22; y < 256; y += 48) for (let x = (y / 48) % 2 ? 46 : 22; x < 256; x += 48) {
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
        const r = i % 2 ? 4 : 10;
        ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
  t.update();
  const m = new PBRMaterial(name, scene);
  m.albedoTexture = t;
  m.metallic = 0;
  m.roughness = 0.45;
  return m;
}

/** Outer radius of the tree's tiers at height y (matches the 'tree' recipe). */
export function treeRadiusAt(y: number): number {
  let r = 0;
  const tiers = 4;
  for (let i = 0; i < tiers; i++) {
    const bottom = TREE.trunkHeight + i * 0.38;
    const h = i === tiers - 1 ? TREE.height - bottom : 0.74 - i * 0.05;
    const R = TREE.baseRadius * (1 - i * 0.2);
    if (y >= bottom && y <= bottom + h) r = Math.max(r, R * (1 - (y - bottom) / h));
  }
  return r;
}

/** Deterministic random numbers from a text, so a model looks the same every time. */
function seeded(text: string): () => number {
  let h = [...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 2166136261);
  return () => {
    h = (h * 1664525 + 1013904223) >>> 0;
    return h / 4294967296;
  };
}

/** Sticker pictures: 0 — a snowflake, 1 — a star, drawn with soft edges on a transparent sheet. */
function stickerMaterial(scene: Scene, kind: number, hex: string): PBRMaterial {
  const name = `sticker-${kind}-${hex}`;
  const found = scene.getMaterialByName(name) as PBRMaterial | null;
  if (found) return found;
  const N = 512;
  const tex = new DynamicTexture(`${name}-tex`, { width: N, height: N }, scene, true);
  tex.hasAlpha = true;
  const g = tex.getContext() as CanvasRenderingContext2D;
  g.clearRect(0, 0, N, N);
  g.translate(N / 2, N / 2);
  g.strokeStyle = hex;
  g.fillStyle = hex;
  g.lineCap = 'round';
  g.shadowColor = 'rgba(0,0,0,0.25)';
  g.shadowBlur = 6;
  if (kind === 1) {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 === 0 ? N * 0.46 : N * 0.19;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
  } else {
    g.lineWidth = N * 0.035;
    for (let i = 0; i < 6; i++) {
      g.save();
      g.rotate((i / 6) * Math.PI * 2);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, -N * 0.44);
      for (const [d, l] of [[0.16, 0.1], [0.27, 0.085], [0.36, 0.06]] as const) {
        g.moveTo(0, -N * d);
        g.lineTo(-N * l, -N * (d + l * 0.9));
        g.moveTo(0, -N * d);
        g.lineTo(N * l, -N * (d + l * 0.9));
      }
      g.stroke();
      g.restore();
    }
    g.beginPath();
    g.arc(0, 0, N * 0.06, 0, Math.PI * 2);
    g.fill();
  }
  tex.update();
  const m = new PBRMaterial(name, scene);
  m.albedoTexture = tex;
  m.useAlphaFromAlbedoTexture = true;
  m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATESTANDBLEND;
  m.alphaCutOff = 0.3;
  m.metallic = kind === 1 ? 0.6 : 0;
  m.roughness = kind === 1 ? 0.35 : 0.7;
  m.backFaceCulling = false;
  return m;
}

function star(scene: Scene, name: string, outer: number, inner: number, depth: number): Mesh {
  const shape: Vector3[] = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const r = i % 2 === 0 ? outer : inner;
    shape.push(new Vector3(Math.sin(a) * r, 0, Math.cos(a) * r));
  }
  const m = ExtrudePolygon(name, { shape, depth }, scene, earcut);
  // Built in the XZ plane, extruded down: stand it up, facing +z, centred.
  m.bakeTransformIntoVertices(Matrix.Translation(0, depth / 2, 0).multiply(Matrix.RotationX(-Math.PI / 2)));
  return m;
}

/** Builds one merged multi-material mesh for an item definition. */
/** Builds an item's model; `params.scale` enlarges the whole model (outlines included). */
export function buildRecipe(def: ItemDef, scene: Scene, mat: MatFactory): Mesh {
  const mesh = buildRecipeRaw(def, scene, mat);
  const k = def.visual.kind === 'procedural' ? def.visual.params?.scale : undefined;
  if (k && k !== 1) {
    mesh.scaling.setAll(k);
    mesh.bakeCurrentTransformIntoVertices();
  }
  return mesh;
}

function buildRecipeRaw(def: ItemDef, scene: Scene, mat: MatFactory): Mesh {
  const name = `base-${def.id}`;
  if (def.visual.kind !== 'procedural') return fallbackBox(def, scene, mat);
  const color = def.visual.color ?? '#cccccc';
  const p = def.visual.params ?? {};
  const P = PALETTE;

  switch (def.visual.recipe) {
    case 'tree': {
      const m = new Model(scene, mat, 0.022);
      // Red pot with a golden rim and a short trunk.
      m.add(CreateCylinder(`${name}-pot`, { height: 0.3, diameterTop: 0.6, diameterBottom: 0.46, tessellation: 24 }, scene), mat(P.red, { glossy: true }), { pos: [0, 0.15, 0] });
      m.add(CreateTorus(`${name}-rim`, { diameter: 0.6, thickness: 0.06, tessellation: 28 }, scene), mat(P.gold, { metal: true }), { pos: [0, 0.3, 0] });
      m.add(CreateCylinder(`${name}-trunk`, { height: 0.2, diameter: 0.16, tessellation: 12 }, scene), mat(P.woodDark), { pos: [0, 0.38, 0], outline: false });
      // Four fluffy tiers, each with a snow cap.
      const tiers = 4;
      for (let i = 0; i < tiers; i++) {
        const bottom = TREE.trunkHeight + i * 0.38;
        const h = i === tiers - 1 ? TREE.height - bottom : 0.74 - i * 0.05;
        const r = TREE.baseRadius * (1 - i * 0.2);
        m.add(CreateCylinder(`${name}-tier${i}`, { height: h, diameterTop: 0, diameterBottom: r * 2, tessellation: 20 }, scene), mat(i % 2 ? P.pineLight : color), { pos: [0, bottom + h / 2, 0] });
        const capH = h * 0.38;
        const capR = r * (capH / h) * 1.12;
        m.add(CreateCylinder(`${name}-snow${i}`, { height: capH, diameterTop: 0, diameterBottom: capR * 2, tessellation: 20 }, scene), mat(P.snow), { pos: [0, bottom + h - capH / 2 + 0.01, 0], outline: false });
      }
      return m.build(name);
    }

    case 'ball': {
      const r = p.radius ?? 0.055;
      const glow = def.components?.light !== undefined;
      const m = new Model(scene, mat, 0.006);
      // Finishes of real glass baubles: 0 lacquered, 1 matte, 2 mirror metal, 3 glitter.
      const finish = Math.round(p.finish ?? 0);
      const look: MatOptions =
        finish === 1 ? { roughness: 0.55 } : finish === 2 ? { metal: true, roughness: 0.08 } : finish === 3 ? { metal: true, roughness: 0.35, sparkle: true } : { roughness: 0.05 };
      m.add(CreateSphere(`${name}-ball`, { diameter: r * 2, segments: 32 }, scene), mat(color, { ...look, emissive: glow }));
      m.add(CreateCylinder(`${name}-cap`, { height: r * 0.4, diameter: r * 0.55, tessellation: 10 }, scene), mat(P.gold, { metal: true }), { pos: [0, r * 0.95, 0], outline: false });
      m.add(CreateTorus(`${name}-loop`, { diameter: r * 0.4, thickness: r * 0.12, tessellation: 10 }, scene), mat(P.gold, { metal: true }), { pos: [0, r * 1.28, 0], rot: [0, 0, Math.PI / 2], outline: false });
      return m.build(name);
    }

    case 'star': {
      const m = new Model(scene, mat, 0.008);
      // A gold star on a short stem that slips over the top of the tree.
      const gold = def.id.includes('crystal') ? mat(color, { roughness: 0.05, emissive: true }) : mat(color, { metal: true, roughness: 0.18 });
      // Two stars crossed at right angles: a full star from every side, never a thin edge.
      m.add(star(scene, `${name}-star`, 0.15, 0.065, 0.04), gold, { pos: [0, 0.13, 0] });
      m.add(star(scene, `${name}-star2`, 0.13, 0.056, 0.04), gold, { pos: [0, 0.13, 0], rot: [0, Math.PI / 2, 0] });
      m.add(CreateSphere(`${name}-core`, { diameter: 0.07, segments: 12 }, scene), gold, { pos: [0, 0.13, 0] });
      m.add(CreateCylinder(`${name}-stem`, { height: 0.12, diameterTop: 0.03, diameterBottom: 0.045, tessellation: 12 }, scene), gold, { pos: [0, -0.02, 0] });
      return m.build(name);
    }

    case 'gift': {
      const s = p.size ?? 0.3;
      const m = new Model(scene, mat, s > 0.25 ? 0.012 : 0.007);
      m.add(CreateBox(`${name}-box`, { size: s }, scene), wrappingPaper(scene, color, def.id), { pos: [0, s / 2, 0] });
      // Satin ribbon: a soft sheen, not a mirror.
      const ribbon = mat(P.gold, { metal: true, roughness: 0.38 });
      m.add(CreateBox(`${name}-r1`, { width: s * 1.03, height: s * 1.03, depth: s * 0.16 }, scene), ribbon, { pos: [0, s / 2, 0], outline: false });
      m.add(CreateBox(`${name}-r2`, { width: s * 0.16, height: s * 1.03, depth: s * 1.03 }, scene), ribbon, { pos: [0, s / 2, 0], outline: false });
      // A bow of two loops and a knot.
      for (const side of [-1, 1]) {
        m.add(CreateTorus(`${name}-bow${side}`, { diameter: s * 0.34, thickness: s * 0.08, tessellation: 16 }, scene), ribbon, {
          pos: [side * s * 0.15, s + s * 0.1, 0],
          rot: [Math.PI / 2, 0, side * 0.5],
          scale: [1, 1, 0.75],
        });
      }
      m.add(CreateSphere(`${name}-knot`, { diameter: s * 0.14, segments: 8 }, scene), ribbon, { pos: [0, s + s * 0.03, 0], outline: false });
      return m.build(name);
    }

    case 'wreath': {
      // A fir wreath on the wall, in the XY plane, facing +z, its back on the wall (z = 0).
      const R = p.radius ?? 0.18;
      const t = R * 0.36;
      const m = new Model(scene, mat, 0.006);
      const cy = R + t / 2;
      const rnd = seeded(def.id);
      m.add(CreateTorus(`${name}-ring`, { diameter: R * 2, thickness: t, tessellation: 40 }, scene), mat('#1f4a2c', { roughness: 0.8 }), {
        pos: [0, cy, t / 2],
        rot: [Math.PI / 2, 0, 0],
        outline: false,
      });
      // Tufts of needles sticking out of the ring's front and sides, each along
      // the ring's surface normal, leaning along the ring: a bushy fir wreath.
      const greens = ['#1d5a34', '#24683c', '#2f7a46', '#3a8a50', '#1a4d2e'];
      const tufts = 150;
      for (let i = 0; i < tufts; i++) {
        const a = (i / tufts) * Math.PI * 2 * 3 + rnd() * 0.3;
        const b = (rnd() - 0.35) * Math.PI * 0.95;
        const radial = new Vector3(Math.cos(a), Math.sin(a), 0);
        const tangent = new Vector3(-Math.sin(a), Math.cos(a), 0);
        const out = radial.scale(Math.cos(b)).add(new Vector3(0, 0, Math.sin(b))).normalize();
        const dir = out.add(tangent.scale(0.9 + rnd() * 0.4)).normalize();
        const len = t * (0.9 + rnd() * 0.7);
        const base = new Vector3(0, cy, t / 2).add(radial.scale(R)).add(out.scale(t * 0.35));
        const tuft = CreateCylinder(`${name}-tuft${i}`, { height: len, diameterTop: 0, diameterBottom: t * 0.3, tessellation: 4 }, scene);
        tuft.rotationQuaternion = Quaternion.FromUnitVectorsToRef(Vector3.Up(), dir, new Quaternion());
        tuft.position.copyFrom(base.add(dir.scale(len / 2)));
        m.add(tuft, mat(greens[i % greens.length]!, { roughness: 0.85 }), { outline: false });
      }
      // Berries and small baubles.
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + 0.3;
        const rr = R + (rnd() - 0.5) * t * 0.4;
        m.add(CreateSphere(`${name}-berry${i}`, { diameter: t * (i % 3 === 0 ? 0.42 : 0.24), segments: 10 }, scene), mat(i % 3 === 0 ? P.gold : '#b3121d', { roughness: 0.15, metal: i % 3 === 0 }), {
          pos: [Math.cos(a) * rr, cy + Math.sin(a) * rr, t * 1.25],
          outline: false,
        });
      }
      // A red velvet bow at the bottom.
      const bow = mat(color, { roughness: 0.6 });
      for (const side of [-1, 1]) {
        m.add(CreateTorus(`${name}-loop${side}`, { diameter: t * 1.1, thickness: t * 0.28, tessellation: 16 }, scene), bow, {
          pos: [side * t * 0.55, cy - R, t * 1.0],
          rot: [0, 0, side * 0.5],
          scale: [1, 0.7, 1],
          outline: false,
        });
        m.add(CreateBox(`${name}-tail${side}`, { width: t * 0.3, height: t * 1.3, depth: t * 0.06 }, scene), bow, {
          pos: [side * t * 0.35, cy - R - t * 0.7, t * 0.95],
          rot: [0, 0, side * 0.35],
          outline: false,
        });
      }
      m.add(CreateSphere(`${name}-knot`, { diameter: t * 0.45, segments: 10 }, scene), bow, { pos: [0, cy - R, t * 1.05], outline: false });
      return m.build(name);
    }

    case 'sticker': {
      // A flat sticker for a wall or window, facing +z, a hair off the surface.
      const s = p.size ?? 0.25;
      const m = new Model(scene, mat, 0.004);
      const plane = CreatePlane(`${name}-face`, { size: s, sideOrientation: Mesh.DOUBLESIDE }, scene);
      m.add(plane, stickerMaterial(scene, Math.round(p.kind ?? 0), color), { pos: [0, s / 2, 0.003], outline: false });
      return m.build(name);
    }

    case 'snowman': {
      const m = new Model(scene, mat, 0.014);
      const white = mat('#f4f7fc');
      m.add(CreateSphere(`${name}-b1`, { diameter: 0.62, segments: 20 }, scene), white, { pos: [0, 0.29, 0], scale: [1, 0.92, 1] });
      m.add(CreateSphere(`${name}-b2`, { diameter: 0.44, segments: 20 }, scene), white, { pos: [0, 0.68, 0] });
      m.add(CreateSphere(`${name}-b3`, { diameter: 0.32, segments: 20 }, scene), white, { pos: [0, 0.96, 0] });
      const coal = mat(P.coal);
      for (const [x, y] of [[-0.055, 1.0], [0.055, 1.0]] as const) {
        m.add(CreateSphere(`${name}-eye${x}`, { diameter: 0.04, segments: 8 }, scene), coal, { pos: [x, y, 0.135], outline: false });
      }
      for (const [x, y] of [[-0.095, 0.95], [0.095, 0.95]] as const) {
        m.add(CreateSphere(`${name}-cheek${x}`, { diameter: 0.05, segments: 8 }, scene), mat(P.blush), { pos: [x, y, 0.12], scale: [1, 0.6, 0.4], outline: false });
      }
      for (const y of [0.74, 0.64, 0.4]) {
        m.add(CreateSphere(`${name}-btn${y}`, { diameter: 0.045, segments: 8 }, scene), coal, { pos: [0, y, y > 0.5 ? 0.21 : 0.29], outline: false });
      }
      m.add(CreateCylinder(`${name}-nose`, { height: 0.16, diameterTop: 0, diameterBottom: 0.05, tessellation: 10 }, scene), mat(P.carrot), { pos: [0, 0.96, 0.22], rot: [Math.PI / 2, 0, 0] });
      // Scarf.
      m.add(CreateTorus(`${name}-scarf`, { diameter: 0.33, thickness: 0.07, tessellation: 24 }, scene), mat(P.red), { pos: [0, 0.83, 0] });
      m.add(CreateBox(`${name}-tail`, { width: 0.08, height: 0.2, depth: 0.04 }, scene), mat(P.red), { pos: [0.1, 0.72, 0.15], rot: [0.3, 0, 0.2] });
      // Stick arms.
      for (const side of [-1, 1]) {
        m.add(CreateCylinder(`${name}-arm${side}`, { height: 0.36, diameter: 0.025, tessellation: 6 }, scene), mat(P.woodDark), {
          pos: [side * 0.33, 0.78, 0],
          rot: [0, 0, side * -1.05],
        });
      }
      // Hat with a band.
      m.add(CreateCylinder(`${name}-brim`, { height: 0.025, diameter: 0.32, tessellation: 20 }, scene), coal, { pos: [0, 1.09, 0] });
      m.add(CreateCylinder(`${name}-hat`, { height: 0.18, diameter: 0.21, tessellation: 20 }, scene), coal, { pos: [0, 1.19, 0] });
      m.add(CreateCylinder(`${name}-band`, { height: 0.04, diameter: 0.215, tessellation: 20 }, scene), mat(P.red), { pos: [0, 1.125, 0], outline: false });
      return m.build(name);
    }

    case 'table': {
      const m = new Model(scene, mat, 0.012);
      const top = def.surface?.height ?? 0.75;
      const sx = def.surface?.size.x ?? 0.9;
      const sz = def.surface?.size.z ?? 0.55;
      m.add(CreateBox(`${name}-top`, { width: sx, height: 0.06, depth: sz }, scene), mat(color), { pos: [0, top - 0.03, 0] });
      m.add(CreateBox(`${name}-cloth`, { width: sx * 0.5, height: 0.01, depth: sz * 1.02 }, scene), mat(P.red), { pos: [0, top + 0.002, 0], outline: false });
      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        m.add(CreateCylinder(`${name}-leg${lx}${lz}`, { height: top - 0.06, diameterTop: 0.06, diameterBottom: 0.045, tessellation: 10 }, scene), mat(P.woodDark), {
          pos: [lx * (sx / 2 - 0.07), (top - 0.06) / 2, lz * (sz / 2 - 0.07)],
        });
      }
      return m.build(name);
    }

    case 'lantern': {
      const m = new Model(scene, mat, 0.006);
      const dark = mat('#3a3442');
      m.add(CreateBox(`${name}-base`, { width: 0.15, height: 0.035, depth: 0.15 }, scene), dark, { pos: [0, 0.018, 0] });
      m.add(CreateBox(`${name}-glass`, { width: 0.11, height: 0.15, depth: 0.11 }, scene), mat(color, { emissive: true }), { pos: [0, 0.11, 0] });
      m.add(CreateCylinder(`${name}-roof`, { height: 0.06, diameterTop: 0, diameterBottom: 0.19, tessellation: 4 }, scene), dark, { pos: [0, 0.215, 0], rot: [0, Math.PI / 4, 0] });
      m.add(CreateTorus(`${name}-handle`, { diameter: 0.07, thickness: 0.012, tessellation: 12 }, scene), dark, { pos: [0, 0.265, 0], rot: [Math.PI / 2, 0, 0], outline: false });
      return m.build(name);
    }

    case 'candycane': {
      const m = new Model(scene, mat, 0.01);
      const h = p.height ?? 0.9;
      const r = p.radius ?? 0.045;
      const hook = 0.13;
      // Centre line: straight up, then a half circle hook.
      const line: Vector3[] = [];
      for (let y = 0; y <= h - hook; y += 0.02) line.push(new Vector3(0, y, 0));
      for (let i = 0; i <= 20; i++) {
        const a = (i / 20) * Math.PI;
        line.push(new Vector3(hook - Math.cos(a) * hook, h - hook + Math.sin(a) * hook, 0));
      }
      // Alternating red and white segments make the stripes.
      const seg = 6;
      for (let i = 0, k = 0; i < line.length - 1; i += seg, k++) {
        const path = line.slice(i, Math.min(i + seg + 1, line.length));
        if (path.length < 2) continue;
        m.add(CreateTube(`${name}-s${k}`, { path, radius: r, tessellation: 14, cap: Mesh.CAP_ALL }, scene), mat(k % 2 ? '#ffffff' : P.red, { glossy: true }));
      }
      return m.build(name);
    }

    case 'gingerhouse': {
      const m = new Model(scene, mat, 0.014);
      const w = 0.8;
      const d = 0.62;
      const wall = 0.5;
      const ginger = mat(P.ginger);
      const icing = mat(P.icing);
      m.add(CreateBox(`${name}-walls`, { width: w, height: wall, depth: d }, scene), ginger, { pos: [0, wall / 2, 0] });
      // Two roof slopes with icing on the edges.
      const slope = Math.PI / 4.2;
      const roofLen = (w / 2) / Math.cos(slope) + 0.08;
      for (const side of [-1, 1]) {
        m.add(CreateBox(`${name}-roof${side}`, { width: roofLen, height: 0.06, depth: d + 0.12 }, scene), mat('#8a4b25'), {
          pos: [side * (w / 4), wall + Math.tan(slope) * (w / 4) + 0.02, 0],
          rot: [0, 0, -side * slope],
        });
        m.add(CreateBox(`${name}-icing${side}`, { width: roofLen, height: 0.03, depth: 0.05 }, scene), icing, {
          pos: [side * (w / 4), wall + Math.tan(slope) * (w / 4) + 0.04, d / 2 + 0.07],
          rot: [0, 0, -side * slope],
          outline: false,
        });
      }
      m.add(CreateBox(`${name}-chimney`, { width: 0.1, height: 0.22, depth: 0.1 }, scene), mat(P.red), { pos: [0.2, wall + 0.25, -0.1] });
      m.add(CreateBox(`${name}-door`, { width: 0.16, height: 0.26, depth: 0.02 }, scene), mat('#6b3a1c'), { pos: [0, 0.13, d / 2 + 0.01], outline: false });
      for (const x of [-0.26, 0.26]) {
        m.add(CreateBox(`${name}-win${x}`, { width: 0.13, height: 0.13, depth: 0.02 }, scene), mat(P.glowWarm, { emissive: true }), { pos: [x, 0.3, d / 2 + 0.01], outline: false });
        m.add(CreateBox(`${name}-winc${x}`, { width: 0.15, height: 0.02, depth: 0.025 }, scene), icing, { pos: [x, 0.3, d / 2 + 0.012], outline: false });
      }
      // Candy dots along the base.
      const candy = [P.red, '#3cb46a', P.gold, '#ffffff'];
      for (let i = 0; i < 7; i++) {
        const x = -w / 2 + 0.07 + i * ((w - 0.14) / 6);
        m.add(CreateSphere(`${name}-candy${i}`, { diameter: 0.05, segments: 8 }, scene), mat(candy[i % candy.length]!, { glossy: true }), { pos: [x, 0.035, d / 2 + 0.02], outline: false });
      }
      return m.build(name);
    }

    case 'sock': {
      const m = new Model(scene, mat, 0.005);
      const red = mat(color);
      // Hangs down from the slot.
      m.add(CreateBox(`${name}-cuff`, { width: 0.085, height: 0.035, depth: 0.05 }, scene), mat(P.snow), { pos: [0, -0.02, 0] });
      m.add(CreateBox(`${name}-leg`, { width: 0.07, height: 0.11, depth: 0.04 }, scene), red, { pos: [0, -0.09, 0] });
      m.add(CreateCapsule(`${name}-foot`, { height: 0.1, radius: 0.025, tessellation: 10 }, scene), red, { pos: [0.025, -0.145, 0], rot: [0, 0, Math.PI / 2] });
      return m.build(name);
    }

    case 'gingerman': {
      const m = new Model(scene, mat, 0.005);
      const ginger = mat(P.ginger);
      const icing = mat(P.icing);
      m.add(CreateSphere(`${name}-body`, { diameter: 0.1, segments: 12 }, scene), ginger, { pos: [0, 0.09, 0], scale: [1, 1.2, 0.45] });
      m.add(CreateSphere(`${name}-head`, { diameter: 0.075, segments: 12 }, scene), ginger, { pos: [0, 0.18, 0], scale: [1, 1, 0.5] });
      for (const side of [-1, 1]) {
        m.add(CreateCapsule(`${name}-arm${side}`, { height: 0.08, radius: 0.016, tessellation: 8 }, scene), ginger, { pos: [side * 0.065, 0.11, 0], rot: [0, 0, side * 1.1] });
        m.add(CreateCapsule(`${name}-leg${side}`, { height: 0.08, radius: 0.017, tessellation: 8 }, scene), ginger, { pos: [side * 0.025, 0.035, 0], rot: [0, 0, side * 0.25] });
      }
      for (const y of [0.075, 0.105]) {
        m.add(CreateSphere(`${name}-btn${y}`, { diameter: 0.014, segments: 6 }, scene), mat(P.red), { pos: [0, y, 0.022], outline: false });
      }
      for (const x of [-0.013, 0.013]) {
        m.add(CreateSphere(`${name}-eye${x}`, { diameter: 0.01, segments: 6 }, scene), icing, { pos: [x, 0.19, 0.018], outline: false });
      }
      return m.build(name);
    }

    case 'bell': {
      // Hangs from the slot, mouth down.
      const m = new Model(scene, mat, 0.005);
      const metal = mat(color, { glossy: true });
      m.add(CreateCylinder(`${name}-body`, { height: 0.09, diameterTop: 0.035, diameterBottom: 0.1, tessellation: 20 }, scene), metal, { pos: [0, -0.07, 0] });
      m.add(CreateSphere(`${name}-crown`, { diameter: 0.04, segments: 10 }, scene), metal, { pos: [0, -0.025, 0] });
      m.add(CreateTorus(`${name}-lip`, { diameter: 0.1, thickness: 0.01, tessellation: 20 }, scene), metal, { pos: [0, -0.115, 0], outline: false });
      m.add(CreateSphere(`${name}-clapper`, { diameter: 0.022, segments: 8 }, scene), mat('#8a6a2a', { glossy: true }), { pos: [0, -0.122, 0], outline: false });
      m.add(CreateTorus(`${name}-bow`, { diameter: 0.035, thickness: 0.009, tessellation: 10 }, scene), mat(P.red), { pos: [0, -0.005, 0.01], rot: [Math.PI / 2, 0, 0], outline: false });
      return m.build(name);
    }

    case 'icicle': {
      const m = new Model(scene, mat, 0.003);
      const ice = mat(color, { glossy: true, alpha: 0.75 });
      m.add(CreateCylinder(`${name}-cap`, { height: 0.02, diameter: 0.03, tessellation: 10 }, scene), mat('#d8dde6', { glossy: true }), { pos: [0, -0.01, 0], outline: false });
      // Twisted cone: a few stacked, slightly turned segments.
      const len = p.length ?? 0.22;
      const seg = 4;
      for (let i = 0; i < seg; i++) {
        const top = 0.028 * (1 - i / seg);
        const bottom = 0.028 * (1 - (i + 1) / seg);
        m.add(CreateCylinder(`${name}-s${i}`, { height: len / seg, diameterTop: top * 2, diameterBottom: bottom * 2, tessellation: 6 }, scene), ice, {
          pos: [0, -0.02 - (len / seg) * (i + 0.5), 0],
          rot: [0, i * 0.5, 0],
          outline: false,
        });
      }
      return m.build(name);
    }

    case 'snowflake': {
      // Six arms with side twigs, as thin flat bars facing +z.
      const m = new Model(scene, mat, 0.003);
      const flake = mat(color, { glossy: true, emissive: def.components?.light !== undefined });
      const R = 0.075;
      const cy = -0.085;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        m.add(CreateBox(`${name}-arm${i}`, { width: 0.009, height: R * 2 * 0.5, depth: 0.006 }, scene), flake, {
          pos: [Math.sin(a) * R * 0.5, cy + Math.cos(a) * R * 0.5, 0], rot: [0, 0, -a], outline: false,
        });
        for (const side of [-1, 1]) {
          const b = a + side * 0.55;
          const r0 = R * 0.62;
          m.add(CreateBox(`${name}-tw${i}${side}`, { width: 0.007, height: 0.03, depth: 0.005 }, scene), flake, {
            pos: [Math.sin(a) * r0 + Math.sin(b) * 0.013, cy + Math.cos(a) * r0 + Math.cos(b) * 0.013, 0], rot: [0, 0, -b], outline: false,
          });
        }
      }
      m.add(CreateCylinder(`${name}-hub`, { height: 0.008, diameter: 0.028, tessellation: 6 }, scene), flake, { pos: [0, cy, 0], rot: [Math.PI / 2, 0, 0], outline: false });
      m.add(CreateTorus(`${name}-loop`, { diameter: 0.014, thickness: 0.003, tessellation: 8 }, scene), flake, { pos: [0, cy + R + 0.006, 0], rot: [Math.PI / 2, 0, 0], outline: false });
      return m.build(name);
    }

    case 'pinecone': {
      const m = new Model(scene, mat, 0.004);
      const scale = mat(color, { glossy: true });
      m.add(CreateCylinder(`${name}-stem`, { height: 0.02, diameter: 0.012, tessellation: 6 }, scene), mat(P.woodDark), { pos: [0, -0.01, 0], outline: false });
      // Overlapping scales in rings, widest a third of the way down.
      const rows = 7;
      for (let r = 0; r < rows; r++) {
        const t = r / (rows - 1);
        const y = -0.025 - t * 0.1;
        const rad = 0.034 * Math.sin(Math.PI * (0.25 + t * 0.75)) + 0.006;
        const n = 7;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + r * 0.45;
          m.add(CreateSphere(`${name}-sc${r}-${i}`, { diameter: 0.026, segments: 4 }, scene), scale, {
            pos: [Math.sin(a) * rad, y, Math.cos(a) * rad], scale: [1, 0.55, 0.75], rot: [0.5, a, 0], outline: false,
          });
        }
      }
      return m.build(name);
    }

    case 'drop': {
      // Glass teardrop with a pointed tip, banded with a second colour.
      const m = new Model(scene, mat, 0.004);
      const glass = mat(color, { glossy: true, emissive: def.components?.light !== undefined });
      m.add(CreateCylinder(`${name}-cap`, { height: 0.018, diameter: 0.022, tessellation: 10 }, scene), mat(P.gold, { metal: true }), { pos: [0, -0.009, 0], outline: false });
      m.add(CreateSphere(`${name}-bulb`, { diameter: 0.07, segments: 14 }, scene), glass, { pos: [0, -0.06, 0], scale: [1, 1.15, 1] });
      m.add(CreateCylinder(`${name}-tip`, { height: 0.08, diameterTop: 0.06, diameterBottom: 0, tessellation: 14 }, scene), glass, { pos: [0, -0.125, 0] });
      m.add(CreateTorus(`${name}-band`, { diameter: 0.07, thickness: 0.008, tessellation: 18 }, scene), mat(P.gold, { metal: true }), { pos: [0, -0.07, 0], outline: false });
      return m.build(name);
    }

    case 'ballband': {
      const r = p.radius ?? 0.055;
      const m = new Model(scene, mat, 0.004);
      m.add(CreateSphere(`${name}-ball`, { diameter: r * 2, segments: 16 }, scene), mat(color, { glossy: true }), { pos: [0, -r - 0.012, 0] });
      const band = mat(def.visual.kind === 'procedural' && p.band ? '#f7f3e8' : P.gold, { glossy: true });
      for (const [k, y] of [[1, 0], [0.8, 0.55], [0.8, -0.55]] as const) {
        m.add(CreateTorus(`${name}-band${y}`, { diameter: r * 2 * k + 0.002, thickness: r * 0.12, tessellation: 22 }, scene), band, { pos: [0, -r - 0.012 + y * r, 0], outline: false });
      }
      m.add(CreateCylinder(`${name}-cap`, { height: r * 0.35, diameter: r * 0.5, tessellation: 10 }, scene), mat(P.gold, { metal: true }), { pos: [0, -0.01, 0], outline: false });
      return m.build(name);
    }

    case 'tinsel': {
      // "Rain": a bunch of thin shiny strands falling from the slot, spread
      // along the branch (local x) and a little towards the viewer.
      const m = new Model(scene, mat, 0.002);
      const colors = (color.includes(',') ? color.split(',') : [color]).map((c) => mat(c, { glossy: true, emissive: true }));
      const count = 26;
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < count; i++) {
        const x = (i / (count - 1) - 0.5) * 0.3 + (rnd() - 0.5) * 0.02;
        const len = 0.22 + rnd() * 0.14;
        const z = 0.01 + rnd() * 0.04;
        m.add(CreateBox(`${name}-str${i}`, { width: 0.007, height: len, depth: 0.002 }, scene), colors[i % colors.length]!, {
          pos: [x, -len / 2 - Math.abs(x) * 0.25, z], rot: [0, rnd() * Math.PI, (rnd() - 0.5) * 0.08], outline: false,
        });
      }
      return m.build(name);
    }

    case 'garland': {
      // A swag of small bulbs on a dark wire, sagging between two branches.
      const m = new Model(scene, mat, 0.002);
      const w = p.width ?? 0.5;
      const sag = p.sag ?? 0.13;
      const pts: Vector3[] = [];
      const N = 24;
      for (let i = 0; i <= N; i++) {
        const x = (i / N - 0.5) * w;
        const u = (2 * x) / w;
        pts.push(new Vector3(x, -sag * (1 - u * u), 0.02 + 0.03 * (1 - u * u)));
      }
      m.add(CreateTube(`${name}-wire`, { path: pts, radius: 0.0035, tessellation: 5 }, scene), mat('#2a2f2a'), { outline: false });
      const colors = (color.includes(',') ? color.split(',') : [color]).map((c) => mat(c, { emissive: true }));
      const bulbs = 9;
      for (let i = 0; i < bulbs; i++) {
        const t = (i + 0.5) / bulbs;
        const pt = pts[Math.round(t * N)]!;
        m.add(CreateCapsule(`${name}-bulb${i}`, { height: 0.035, radius: 0.011, tessellation: 8 }, scene), colors[i % colors.length]!, {
          pos: [pt.x, pt.y - 0.016, pt.z], outline: false,
        });
      }
      return m.build(name);
    }

    case 'fir':
      return buildFir(scene, name, { type: FIR_TYPES[Math.round(p.type ?? 0)] ?? 'spruce', height: p.height ?? 2.2, radius: p.radius ?? 0.8 });

    case 'rope': {
      // Shop picture and fallback: a short swag of the right kind.
      const spec = def.components?.rope as { kind?: string } | undefined;
      const recipe = spec?.kind === 'lights' ? 'garland' : spec?.kind === 'rain' ? 'tinsel' : 'mishura';
      return buildRecipeRaw({ ...def, components: { ...def.components, light: def.components?.light ?? { color, blink: 'none' } }, visual: { kind: 'procedural', recipe, color } }, scene, mat);
    }

    case 'spiral':
    case 'spiralMishura': {
      // Spirals round the whole tree from the bottom of the crown to under the
      // star, just outside the branches. Built in the tree's own coordinates.
      const m = new Model(scene, mat, 0.002);
      const turns = 4.5;
      const y0 = TREE.trunkHeight + 0.08;
      const y1 = TREE.height - 0.3;
      const N = 220;
      const pts: Vector3[] = [];
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const y = y0 + (y1 - y0) * t;
        // Lies on the tiers (smoothed over a hand's height), not on a plain cone.
        let sum = 0;
        for (let k = -3; k <= 3; k++) sum += firRadiusAt(y + k * 0.025, TREE.height, TREE.baseRadius) * 0.88;
        const r = sum / 7 + 0.02;
        const a = t * turns * Math.PI * 2;
        // A gentle droop between "branches" makes it read as hung, not drawn.
        pts.push(new Vector3(Math.sin(a) * r, y - 0.02 * Math.abs(Math.sin(a * 3)), Math.cos(a) * r));
      }
      const colors = (color.includes(',') ? color.split(',') : [color]);
      if (def.visual.kind === 'procedural' && def.visual.recipe === 'spiralMishura') {
        const shiny = colors.map((c) => mat(c, { glossy: true, emissive: true }));
        let seed = 5;
        const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
        pts.forEach((pt, i) => {
          for (let k = 0; k < 3; k++) {
            m.add(CreateBox(`${name}-f${i}-${k}`, { width: 0.005, height: 0.07, depth: 0.002 }, scene), shiny[(i + k) % shiny.length]!, {
              pos: [pt.x, pt.y, pt.z], rot: [rnd() * Math.PI, rnd() * Math.PI, rnd() * Math.PI], outline: false,
            });
          }
        });
        return m.build(name);
      }
      m.add(CreateTube(`${name}-wire`, { path: pts, radius: 0.004, tessellation: 5 }, scene), mat('#24302a'), { outline: false });
      const bulbMats = colors.map((c) => mat(c, { emissive: true }));
      const bulbs = 70;
      for (let i = 0; i < bulbs; i++) {
        const pt = pts[Math.round(((i + 0.5) / bulbs) * N)]!;
        m.add(CreateSphere(`${name}-b${i}`, { diameter: 0.04, segments: 6 }, scene), bulbMats[i % bulbMats.length]!, {
          pos: [pt.x, pt.y - 0.012, pt.z], scale: [1, 1.3, 1], outline: false,
        });
      }
      return m.build(name);
    }

    case 'mishura': {
      // Fluffy tinsel rope sagging between two branches.
      const m = new Model(scene, mat, 0.002);
      const w = p.width ?? 0.5;
      const sag = p.sag ?? 0.12;
      const shiny = (color.includes(',') ? color.split(',') : [color]).map((c) => mat(c, { glossy: true, emissive: true }));
      let seed = 11;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const N = 70;
      for (let i = 0; i < N; i++) {
        const x = (i / (N - 1) - 0.5) * w;
        const u = (2 * x) / w;
        const y = -sag * (1 - u * u);
        const z = 0.025 + 0.03 * (1 - u * u);
        for (let k = 0; k < 3; k++) {
          m.add(CreateBox(`${name}-f${i}-${k}`, { width: 0.004, height: 0.055, depth: 0.002 }, scene), shiny[(i + k) % shiny.length]!, {
            pos: [x, y, z], rot: [rnd() * Math.PI, rnd() * Math.PI, rnd() * Math.PI], outline: false,
          });
        }
      }
      return m.build(name);
    }

    case 'magic': {
      // Effects are drawn by MagicFx; this is only an invisible spot to tap
      // and select them by (the placing ghost shows it while choosing a place).
      const c = def.collider;
      const r = c.shape === 'cylinder' ? c.radius : 0.1;
      const marker = CreateCylinder(name, { height: 0.05, diameter: r * 2, tessellation: 16 }, scene);
      marker.bakeTransformIntoVertices(Matrix.Translation(0, 0.025, 0));
      marker.material = mat('#ffffff', { alpha: 0 });
      return marker;
    }

    default:
      return fallbackBox(def, scene, mat);
  }
}

function fallbackBox(def: ItemDef, scene: Scene, mat: MatFactory): Mesh {
  const c = def.collider;
  const size = c.shape === 'box' ? c.size : { x: c.radius * 2, y: c.height, z: c.radius * 2 };
  const box = CreateBox(`base-${def.id}`, { width: size.x, height: size.y, depth: size.z }, scene);
  box.bakeTransformIntoVertices(Matrix.Translation(0, size.y / 2, 0));
  box.material = mat('#999999');
  return box;
}
