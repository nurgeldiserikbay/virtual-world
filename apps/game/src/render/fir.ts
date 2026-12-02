/**
 * Realistic Christmas trees, built from code.
 *
 * A trunk carries whorls of drooping branches; every branch is covered with
 * crossed "sprig cards" — small quads with a painted needle texture whose
 * empty parts are cut away (alpha test), the usual way games draw foliage.
 * A dark inner core stops the tree from looking see-through. Everything is
 * written into one mesh with two materials (bark, needles), so a tree is a
 * single draw call per material and can be instanced like any other item.
 */
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { MultiMaterial } from '@babylonjs/core/Materials/multiMaterial';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { SubMesh } from '@babylonjs/core/Meshes/subMesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';

/**
 * Foliage detail: weaker phones (little memory, few cores) get fewer sprigs.
 * The silhouette stays the same; the tree is a little less dense up close.
 */
const LITE = (() => {
  if (typeof navigator === 'undefined') return false;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return (mem !== undefined && mem <= 4) || (navigator.hardwareConcurrency ?? 8) <= 4;
})();

/** Kinds of tree, in the order of `params.type`. */
export const FIR_TYPES = ['spruce', 'nordmann', 'blue', 'pine', 'snowy', 'white'] as const;
export type FirType = (typeof FIR_TYPES)[number];

interface Look {
  /** Needle colours from the shaded base to the fresh tips. */
  needles: string[];
  /** Needle length relative to the sprig. */
  needleLen: number;
  /** Needles per side of a sprig. */
  density: number;
  /** How much the branches droop (radians at the tip). */
  droop: number;
  roughness: number;
  core: string;
  bark: string;
  /** White flecks on the upper side of the sprigs. */
  snow: number;
}

const LOOKS: Record<FirType, Look> = {
  spruce: { needles: ['#16351f', '#1f4a2a', '#2c6236', '#3d7a42'], needleLen: 0.2, density: 26, droop: 0.35, roughness: 0.78, core: '#0d2414', bark: '#4a3424', snow: 0 },
  nordmann: { needles: ['#143a22', '#1d5230', '#2a6b3e', '#4a8c58'], needleLen: 0.24, density: 30, droop: 0.22, roughness: 0.55, core: '#0c2615', bark: '#4f3a2a', snow: 0 },
  blue: { needles: ['#2c4c55', '#466d77', '#6e939b', '#9bb9c0'], needleLen: 0.19, density: 26, droop: 0.3, roughness: 0.7, core: '#18303a', bark: '#4a3a30', snow: 0 },
  pine: { needles: ['#1c3d22', '#2a5530', '#3a6c3c', '#5a8a4c'], needleLen: 0.42, density: 18, droop: 0.05, roughness: 0.7, core: '#10291a', bark: '#5a3d26', snow: 0 },
  snowy: { needles: ['#16351f', '#1f4a2a', '#2c6236', '#3d7a42'], needleLen: 0.2, density: 26, droop: 0.4, roughness: 0.8, core: '#0d2414', bark: '#4a3424', snow: 0.75 },
  white: { needles: ['#c9d0d8', '#dde3ea', '#eef2f6', '#ffffff'], needleLen: 0.22, density: 28, droop: 0.25, roughness: 0.6, core: '#aab2bc', bark: '#8a8f96', snow: 0 },
};

function random(seed: number): () => number {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** The sprig picture of a kind of tree, painted once per scene. */
function sprigTexture(scene: Scene, type: FirType): Texture {
  const name = `sprig-${type}`;
  const found = scene.getTextureByName(name) as Texture | null;
  if (found) return found;
  const look = LOOKS[type];
  const W = 128;
  const H = 256;
  const t = new DynamicTexture(name, { width: W, height: H }, scene, true);
  t.hasAlpha = true;
  const ctx = t.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, W, H);
  const rnd = random(type.length * 977 + 13);
  ctx.lineCap = 'round';
  // Twig along the middle, from the branch (bottom) to the tip (top).
  ctx.strokeStyle = type === 'white' ? '#b9c0c8' : '#5a4630';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(W / 2, H);
  ctx.lineTo(W / 2, 6);
  ctx.stroke();
  const n = Math.round(look.density * 1.6);
  const len = look.needleLen * H * 1.15;
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < n; i++) {
      const v = 1 - i / n; // 1 at the base, 0 at the tip
      const y = 8 + (H - 16) * (i / n) + rnd() * 3;
      // Longest in the middle, short at both ends: an oval sprig, no straight card edges.
      const l = len * Math.sin(Math.PI * (0.08 + 0.84 * (1 - v))) * (0.7 + rnd() * 0.3);
      const a = (type === 'pine' ? 0.45 : 0.75) + rnd() * 0.25;
      const shade = Math.min(look.needles.length - 1, Math.floor((1 - v) * look.needles.length * 0.9 + rnd() * 1.2));
      ctx.strokeStyle = look.needles[shade]!;
      ctx.lineWidth = type === 'pine' ? 2.4 : 3.6;
      ctx.beginPath();
      ctx.moveTo(W / 2, y);
      ctx.lineTo(W / 2 + side * Math.sin(a) * l, y - Math.cos(a) * l);
      ctx.stroke();
      // A few needles pointing at the viewer, so the sprig looks round.
      if (rnd() < 0.6) {
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(W / 2, y);
        ctx.lineTo(W / 2 + side * l * 0.25, y - l * 0.5);
        ctx.stroke();
      }
    }
  }
  if (look.snow > 0) {
    for (let i = 0; i < 700 * look.snow; i++) {
      const x = W / 2 + (rnd() - 0.5) * len * 1.7;
      const y = 6 + rnd() * (H - 24);
      ctx.fillStyle = rnd() < 0.7 ? '#f4f8ff' : '#dfe8f5';
      ctx.beginPath();
      ctx.arc(x, y, 2 + rnd() * 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  t.update();
  t.wrapU = Texture.CLAMP_ADDRESSMODE;
  t.wrapV = Texture.CLAMP_ADDRESSMODE;
  return t;
}

function needleMaterial(scene: Scene, type: FirType): PBRMaterial {
  const name = `needles-${type}`;
  const found = scene.getMaterialByName(name) as PBRMaterial | null;
  if (found) return found;
  const m = new PBRMaterial(name, scene);
  m.albedoTexture = sprigTexture(scene, type);
  m.useAlphaFromAlbedoTexture = true;
  m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
  m.alphaCutOff = 0.35;
  m.backFaceCulling = false;
  m.twoSidedLighting = true;
  m.metallic = 0;
  m.roughness = LOOKS[type].roughness;
  m.environmentIntensity = 1.0;
  m.directIntensity = 1.4;
  return m;
}

function plainMaterial(scene: Scene, hex: string, roughness: number): PBRMaterial {
  const name = `fir-plain-${hex}-${roughness}`;
  const found = scene.getMaterialByName(name) as PBRMaterial | null;
  if (found) return found;
  const m = new PBRMaterial(name, scene);
  m.albedoColor = Color3.FromHexString(hex).toLinearSpace();
  m.metallic = 0;
  m.roughness = roughness;
  return m;
}

/** Geometry being collected for one material. */
class Builder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];

  /** A quad from `base` along `up` (length) and `side` (half width each way). */
  quad(base: Vector3, up: Vector3, side: Vector3, normal: Vector3): void {
    const i = this.positions.length / 3;
    const p = [base.subtract(side), base.add(side), base.add(side).add(up), base.subtract(side).add(up)];
    for (const v of p) this.positions.push(v.x, v.y, v.z);
    for (let k = 0; k < 4; k++) this.normals.push(normal.x, normal.y, normal.z);
    this.uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** A tapered tube from a to b (trunk and branches). */
  tube(a: Vector3, b: Vector3, ra: number, rb: number, sides: number): void {
    const axis = b.subtract(a).normalize();
    const ref = Math.abs(axis.y) < 0.9 ? Vector3.Up() : Vector3.Right();
    const u = Vector3.Cross(axis, ref).normalize();
    const w = Vector3.Cross(axis, u).normalize();
    const start = this.positions.length / 3;
    for (let s = 0; s <= sides; s++) {
      const ang = (s / sides) * Math.PI * 2;
      const n = u.scale(Math.cos(ang)).add(w.scale(Math.sin(ang)));
      for (const [c, r, v] of [[a, ra, 0], [b, rb, 1]] as const) {
        const p = c.add(n.scale(r));
        this.positions.push(p.x, p.y, p.z);
        this.normals.push(n.x, n.y, n.z);
        this.uvs.push(s / sides, v);
      }
    }
    for (let s = 0; s < sides; s++) {
      const i = start + s * 2;
      this.indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
    }
  }

  cone(base: Vector3, height: number, radius: number, sides: number): void {
    const start = this.positions.length / 3;
    const tip = base.add(new Vector3(0, height, 0));
    for (let s = 0; s <= sides; s++) {
      const ang = (s / sides) * Math.PI * 2;
      const d = new Vector3(Math.cos(ang), 0, Math.sin(ang));
      const n = new Vector3(d.x * height, radius, d.z * height).normalize();
      const p = base.add(d.scale(radius));
      this.positions.push(p.x, p.y, p.z, tip.x, tip.y, tip.z);
      this.normals.push(n.x, n.y, n.z, n.x, n.y, n.z);
      this.uvs.push(s / sides, 0, s / sides, 1);
    }
    for (let s = 0; s < sides; s++) {
      const i = start + s * 2;
      this.indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
    }
  }
}

export interface FirOptions {
  type: FirType;
  height: number;
  radius: number;
  /** Seed for the branch layout (same seed — same tree). */
  seed?: number;
  /** Small trees stand in a pot, big ones in a metal stand. */
  stand?: boolean;
}

/** Height where the branches start: the rest is trunk and stand. */
export function crownStart(height: number): number {
  return height * 0.19;
}

/** Outer radius of a tree's crown at height y (0 below the crown and above the top). */
export function firRadiusAt(y: number, height: number, radius: number): number {
  const c = crownStart(height);
  if (y < c || y > height) return 0;
  return radius * (1 - (y - c) / (height - c));
}

export function buildFir(scene: Scene, name: string, o: FirOptions): Mesh {
  const look = LOOKS[o.type];
  const H = o.height;
  const R = o.radius;
  const rnd = random(o.seed ?? Math.round(H * 1000 + R * 100) + FIR_TYPES.indexOf(o.type) * 7);
  const wood = new Builder();
  const needles = new Builder();
  const core = new Builder();
  const stand = new Builder();
  const crown = crownStart(H);
  const scale = H / 2.2;

  // Trunk up to the top.
  wood.tube(new Vector3(0, 0, 0), new Vector3(0, H * 0.97, 0), 0.035 * scale + 0.01, 0.006, 8);
  // Stand: a pot for small trees, a dark metal stand for big ones.
  const potH = Math.min(0.3, 0.14 * scale + 0.05);
  if (H < 1) {
    stand.tube(new Vector3(0, 0, 0), new Vector3(0, potH, 0), 0.12 * scale + 0.05, 0.15 * scale + 0.06, 18);
  } else {
    stand.tube(new Vector3(0, 0, 0), new Vector3(0, 0.12, 0), 0.24 * scale, 0.2 * scale, 18);
  }
  // Dark core so we never see through to the other side.
  core.cone(new Vector3(0, crown * 0.95, 0), (H - crown) * 0.9, R * 0.62, 16);

  // Whorls of branches.
  const whorls = Math.max(6, Math.round(((H - crown) / 0.11) * (o.type === 'pine' ? 0.75 : 1)));
  const up = Vector3.Up();
  for (let wi = 0; wi < whorls; wi++) {
    const t = (wi + rnd() * 0.4) / whorls; // 0 bottom → 1 top
    const y = crown + (H - crown) * t * 0.93;
    const reach = R * Math.pow(1 - t, 0.95) * (0.92 + rnd() * 0.14) + 0.06 * scale;
    const count = Math.max(4, Math.round((5 + (1 - t) * 4) * (o.type === 'nordmann' ? 1.15 : 1)));
    const turn = rnd() * Math.PI * 2;
    for (let bi = 0; bi < count; bi++) {
      const a = turn + (bi / count) * Math.PI * 2 + (rnd() - 0.5) * 0.4;
      const dir = new Vector3(Math.cos(a), 0, Math.sin(a));
      const len = reach * (0.85 + rnd() * 0.2);
      const rise = o.type === 'pine' ? 0.2 : 0.05 - t * 0.05;
      // A slightly curved branch: up a little at first, drooping to the tip.
      const mid = dir.scale(len * 0.5).add(new Vector3(0, y + len * rise * 0.5, 0));
      const tip = dir.scale(len).add(new Vector3(0, y + len * (rise - look.droop * 0.35), 0));
      const base = new Vector3(0, y, 0);
      wood.tube(base, mid, 0.012 * scale + 0.004, 0.008 * scale + 0.002, 4);
      wood.tube(mid, tip, 0.008 * scale + 0.002, 0.002, 4);
      // Sprigs along the branch: crossed cards, plus side twigs.
      const steps = Math.max(3, Math.round(len / ((LITE ? 0.075 : 0.055) * Math.sqrt(scale))));
      const cardLen = Math.min(0.26, 0.11 + len * 0.22) * (o.type === 'pine' ? 1.25 : 1);
      for (let si = 0; si < steps; si++) {
        const k = (si + 0.3) / steps;
        const p = k < 0.5 ? Vector3.Lerp(base, mid, k * 2) : Vector3.Lerp(mid, tip, (k - 0.5) * 2);
        const along = (k < 0.5 ? mid.subtract(base) : tip.subtract(mid)).normalize();
        const outward = new Vector3(p.x, 0, p.z).normalize();
        // Foliage normals point out of the tree: it lights like a soft volume.
        const normal = outward.scale(0.8).add(up.scale(0.45)).normalize();
        const w = cardLen * 0.4;
        for (const twist of LITE ? [0, Math.PI / 2] : [0, Math.PI / 3, (2 * Math.PI) / 3]) {
          const side = Vector3.Cross(along, up).normalize();
          const sideRot = side.scale(Math.cos(twist)).add(up.scale(Math.sin(twist))).scale(w);
          needles.quad(p, along.scale(cardLen), sideRot, normal);
        }
        if (k > 0.2) {
          for (const s of [-1, 1]) {
            const twig = along.add(Vector3.Cross(up, along).scale(s * 0.9)).normalize();
            const side = Vector3.Cross(twig, up).normalize().scale(w * 0.9);
            needles.quad(p, twig.scale(cardLen * 0.8).add(new Vector3(0, -look.droop * 0.04, 0)), side, normal);
          }
        }
        // Hanging sprigs fill the gap down to the next whorl.
        if (o.type !== 'pine') {
          const hang = outward.scale(0.5).add(new Vector3(0, -1, 0)).normalize();
          const side = Vector3.Cross(hang, outward).normalize().scale(w);
          needles.quad(p, hang.scale(cardLen * 0.75), side, normal);
        }
      }
    }
  }
  // The leader at the top: a few thin sprigs pointing up.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const lean = new Vector3(Math.cos(a) * 0.12, 1, Math.sin(a) * 0.12).normalize();
    const side = Vector3.Cross(lean, new Vector3(Math.cos(a), 0, Math.sin(a))).normalize().scale(0.035 * scale + 0.015);
    const n = new Vector3(Math.cos(a), 0.6, Math.sin(a)).normalize();
    needles.quad(new Vector3(0, H * 0.88, 0), lean.scale(H * 0.12), side, n);
  }

  // One mesh, three materials.
  const parts = [wood, core, needles, stand];
  const all = new VertexData();
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ranges: { start: number; count: number; verts: number; vcount: number }[] = [];
  for (const b of parts) {
    const vBase = positions.length / 3;
    ranges.push({ start: indices.length, count: b.indices.length, verts: vBase, vcount: b.positions.length / 3 });
    positions.push(...b.positions);
    normals.push(...b.normals);
    uvs.push(...b.uvs);
    for (const i of b.indices) indices.push(i + vBase);
  }
  all.positions = positions;
  all.normals = normals;
  all.uvs = uvs;
  all.indices = indices;
  const mesh = new Mesh(name, scene);
  all.applyToMesh(mesh);
  mesh.subMeshes = [];
  const total = positions.length / 3;
  ranges.forEach((r, i) => new SubMesh(i, 0, total, r.start, r.count, mesh));
  const mm = new MultiMaterial(`${name}-mm`, scene);
  mm.subMaterials = [
    plainMaterial(scene, o.type === 'white' ? '#9aa1a8' : look.bark, 0.85),
    plainMaterial(scene, look.core, 0.95),
    needleMaterial(scene, o.type),
    H < 1 ? plainMaterial(scene, '#a4583a', 0.8) : plainMaterial(scene, '#2d3a33', 0.45),
  ];
  mesh.material = mm;
  return mesh;
}
