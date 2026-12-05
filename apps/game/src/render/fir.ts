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
 * Foliage detail. Two crossed sprig planes per step look as full as three and
 * cost a third less, so that is the default everywhere.
 */
const LITE = true;
/** Weak phones (little memory, few cores): fewer sprigs still. */
const LOW = (() => {
  if (typeof navigator === 'undefined') return false;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return (mem !== undefined && mem <= 3) || (navigator.hardwareConcurrency ?? 8) <= 4;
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

/**
 * The picture of one branch ("frond"), painted once per kind of tree: a stem
 * from the bottom (where it meets the trunk) to the top (its tip), side twigs
 * that get shorter towards the tip, and needles on all of them. Fresh tips are
 * lighter, the inside darker; what is not needle is transparent.
 */
function sprigTexture(scene: Scene, type: FirType): Texture {
  const name = `frond-${type}`;
  const found = scene.getTextureByName(name) as Texture | null;
  if (found) return found;
  const look = LOOKS[type];
  const S = 512;
  const t = new DynamicTexture(name, { width: S, height: S }, scene, true);
  t.hasAlpha = true;
  const ctx = t.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, S, S);
  const rnd = random(type.length * 977 + 13);
  ctx.lineCap = 'round';
  const pine = type === 'pine';
  const nLen = (pine ? 44 : type === 'nordmann' ? 20 : 16) * (0.9 + look.needleLen);
  const shade = (k: number): string => look.needles[Math.max(0, Math.min(look.needles.length - 1, Math.round(k * (look.needles.length - 1))))]!;
  /** Needles along a line from (x0,y0) to (x1,y1); `fresh` 0..1 lightens towards the end. */
  const needles = (x0: number, y0: number, x1: number, y1: number, density: number, fresh: number): void => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const ux = (x1 - x0) / len;
    const uy = (y1 - y0) / len;
    const count = Math.round((len / (pine ? 9 : 4.5)) * density);
    for (let i = 0; i < count; i++) {
      const k = i / count;
      const px = x0 + (x1 - x0) * k + (rnd() - 0.5) * 2;
      const py = y0 + (y1 - y0) * k + (rnd() - 0.5) * 2;
      // Shorter needles at the very tip of each twig.
      const l = nLen * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, 0.15 + k))) * (0.75 + rnd() * 0.4);
      for (const side of pine ? [-1, 1, -1, 1] : [-1, 1]) {
        const a = (pine ? 0.35 : 0.9) + rnd() * 0.35;
        // Rotate the twig direction by ±a.
        const ca = Math.cos(a * side);
        const sa = Math.sin(a * side);
        const dx = ux * ca - uy * sa;
        const dy = ux * sa + uy * ca;
        ctx.strokeStyle = shade(Math.min(1, 0.15 + k * fresh * 0.9 + rnd() * 0.35));
        ctx.lineWidth = pine ? 2.2 : type === 'nordmann' ? 4 : 3.2;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + dx * l, py + dy * l);
        ctx.stroke();
      }
    }
  };
  // Stem: bottom centre (at the trunk) to the top (the tip of the branch).
  const sx = S / 2;
  const top = 14;
  const bottom = S - 6;
  ctx.strokeStyle = type === 'white' ? '#c3c9d0' : '#5b4630';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(sx, bottom);
  ctx.lineTo(sx, top);
  ctx.stroke();
  // Side twigs, alternating, shorter towards the tip: an oval frond.
  const twigs = pine ? 9 : 14;
  for (let i = 0; i < twigs; i++) {
    const k = (i + 0.6) / twigs; // 0 at the trunk, 1 at the tip
    const y = bottom - (bottom - top) * k;
    const side = i % 2 === 0 ? -1 : 1;
    const reach = (S * 0.46) * Math.sin(Math.PI * (0.18 + 0.82 * (1 - k * 0.92))) * (0.8 + rnd() * 0.25);
    const ang = (pine ? 0.75 : 0.95) + rnd() * 0.2; // from the stem
    const ex = sx + side * Math.sin(ang) * reach;
    const ey = y - Math.cos(ang) * reach;
    ctx.strokeStyle = type === 'white' ? '#c3c9d0' : '#5b4630';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(sx, y);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    needles(sx, y, ex, ey, 1, 1);
  }
  needles(sx, bottom, sx, top, 1.2, 0.8);
  if (look.snow > 0) {
    for (let i = 0; i < 900 * look.snow; i++) {
      const x = sx + (rnd() - 0.5) * S * 0.85;
      const y = top + rnd() * (bottom - top) * 0.95;
      // Snow only where there is something under it.
      const px = ctx.getImageData(Math.max(0, Math.min(S - 1, Math.round(x))), Math.round(y), 1, 1).data;
      if (px[3]! < 100) continue;
      ctx.fillStyle = rnd() < 0.7 ? '#f6f9ff' : '#dfe8f5';
      ctx.beginPath();
      ctx.arc(x, y, 3 + rnd() * 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  t.update();
  t.wrapU = Texture.CLAMP_ADDRESSMODE;
  t.wrapV = Texture.CLAMP_ADDRESSMODE;
  t.anisotropicFilteringLevel = 4;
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
  /** Per-vertex tint (r, g, b, a): darker inside, a little variety per branch. */
  readonly colors: number[] = [];

  private tint(n: number, c = 1): void {
    for (let k = 0; k < n; k++) this.colors.push(c, c, c, 1);
  }

  /**
   * A branch: a strip from `base` along the horizontal `dir`, `len` long and
   * `width` wide, bending down by `droop` (fraction of its length) towards
   * the tip, tilted by `roll` around its own axis.
   */
  frond(base: Vector3, dir: Vector3, len: number, width: number, droop: number, roll: number, out: Vector3, tint: [number, number, number]): void {
    const segs = 3;
    const side0 = Vector3.Cross(Vector3.Up(), dir).normalize();
    const side = side0.scale(Math.cos(roll)).add(Vector3.Up().scale(Math.sin(roll))).scale(width / 2);
    const start = this.positions.length / 3;
    for (let k = 0; k <= segs; k++) {
      const f = k / segs;
      const p = base.add(dir.scale(len * f)).add(new Vector3(0, -droop * len * f * f, 0));
      // Lit like a soft volume: normals lean out of the tree and up.
      const n = out.scale(0.65).add(Vector3.Up().scale(0.75 - 0.3 * f)).normalize();
      for (const sgn of [-1, 1]) {
        const q = p.add(side.scale(sgn * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, 0.25 + f * 0.8)))));
        this.positions.push(q.x, q.y, q.z);
        this.normals.push(n.x, n.y, n.z);
        this.uvs.push(sgn < 0 ? 0 : 1, f);
        // Inner part of the branch is in the tree's shade.
        const shadeK = 0.55 + 0.45 * f;
        this.colors.push(tint[0] * shadeK, tint[1] * shadeK, tint[2] * shadeK, 1);
      }
    }
    for (let k = 0; k < segs; k++) {
      const i = start + k * 2;
      this.indices.push(i, i + 1, i + 3, i, i + 3, i + 2);
    }
  }

  /** A quad from `base` along `up` (length) and `side` (half width each way). */
  quad(base: Vector3, up: Vector3, side: Vector3, normal: Vector3, tint?: [number, number, number]): void {
    const i = this.positions.length / 3;
    const p = [base.subtract(side), base.add(side), base.add(side).add(up), base.subtract(side).add(up)];
    for (const v of p) this.positions.push(v.x, v.y, v.z);
    for (let k = 0; k < 4; k++) this.normals.push(normal.x, normal.y, normal.z);
    this.uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    if (tint) for (let k = 0; k < 4; k++) this.colors.push(tint[0], tint[1], tint[2], 1);
    else this.tint(4);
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
        this.tint(1);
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
      this.tint(2);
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
  core.cone(new Vector3(0, crown * 0.95, 0), (H - crown) * 0.9, R * 0.5, 16);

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
      const steps = Math.max(3, Math.round(len / ((LOW ? 0.095 : LITE ? 0.075 : 0.055) * Math.sqrt(scale))));
      // Each branch a slightly different green; the lower tiers a bit darker.
      const bv = 0.8 + rnd() * 0.28 - (1 - t) * 0.1;
      const bt: [number, number, number] = [bv * (0.94 + rnd() * 0.1), bv, bv * (0.94 + rnd() * 0.1)];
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
          // Deeper in the tree (near the trunk) is darker, the tips fresher.
          const depth = 0.62 + 0.45 * k;
          needles.quad(p, along.scale(cardLen), sideRot, normal, [bt[0] * depth, bt[1] * depth, bt[2] * depth]);
        }
        if (k > 0.2) {
          for (const s of [-1, 1]) {
            const twig = along.add(Vector3.Cross(up, along).scale(s * 0.9)).normalize();
            const side = Vector3.Cross(twig, up).normalize().scale(w * 0.9);
            needles.quad(p, twig.scale(cardLen * 0.8).add(new Vector3(0, -look.droop * 0.04, 0)), side, normal, [bt[0] * (0.7 + 0.4 * k), bt[1] * (0.7 + 0.4 * k), bt[2] * (0.7 + 0.4 * k)]);
          }
        }
        // Hanging sprigs fill the gap down to the next whorl.
        if (o.type !== 'pine') {
          const hang = outward.scale(0.5).add(new Vector3(0, -1, 0)).normalize();
          const side = Vector3.Cross(hang, outward).normalize().scale(w);
          needles.quad(p, hang.scale(cardLen * 0.75), side, normal, [bt[0] * 0.8, bt[1] * 0.8, bt[2] * 0.8]);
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
  const colors: number[] = [];
  const ranges: { start: number; count: number; verts: number; vcount: number }[] = [];
  for (const b of parts) {
    const vBase = positions.length / 3;
    ranges.push({ start: indices.length, count: b.indices.length, verts: vBase, vcount: b.positions.length / 3 });
    positions.push(...b.positions);
    normals.push(...b.normals);
    uvs.push(...b.uvs);
    colors.push(...b.colors);
    for (const i of b.indices) indices.push(i + vBase);
  }
  all.positions = positions;
  all.normals = normals;
  all.uvs = uvs;
  all.indices = indices;
  all.colors = colors;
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
