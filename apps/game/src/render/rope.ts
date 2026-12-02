/**
 * Garlands, tinsel and "rain" hung point by point.
 *
 * A rope is a chain of particles (one every few centimetres) simulated with
 * Verlet integration: gravity pulls it down, fixed-length links keep its length,
 * the attachment points are pinned, and it is pushed out of the floor, the
 * trees and the other items. Once it stops moving it goes to sleep and costs
 * nothing. All coordinates are in the space (root) frame.
 */
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateTube } from '@babylonjs/core/Meshes/Builders/tubeBuilder';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import type { Scene } from '@babylonjs/core/scene';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { ROPE_MIN_SLACK, spanLength, type RopeSpec, type Vec3, type WorldShape } from '@vw/shared';
import { firRadiusAt } from './fir';

/** Distance between particles, metres. */
const SEG = 0.05;
const GRAVITY = 9.81;
const DAMPING = 0.985;
const ITERATIONS = 14;

/** Something a rope rests on or wraps around. */
export type RopeCollider = WorldShape | { kind: 'tree'; cx: number; cz: number; y0: number; h: number; r: number };

export interface RopeLayout {
  points: Vec3[];
  slack: number[];
  /** Length hanging down from the last point (0 — none). */
  tail: number;
}

export class RopeSim {
  pos = new Float32Array(0);
  private prev = new Float32Array(0);
  private pinned = new Uint8Array(0);
  /** Rest length of the link from particle i to i+1. */
  private rest = new Float32Array(0);
  /** Particle index of every attachment point. */
  private anchors: number[] = [];
  private calm = 0;
  sleeping = false;
  /** Particle counts per span and of the tail: a rebuild is needed when they change. */
  private shape = '';

  constructor(public colliders: RopeCollider[]) {}

  get count(): number {
    return this.pos.length / 3;
  }

  /**
   * Lays the rope out for these points. Keeps the current motion when only
   * the positions moved; rebuilds (starting from the hanging shape) when the
   * number of particles changes. Returns true on a rebuild.
   */
  layout(l: RopeLayout): boolean {
    const spans = l.points.slice(1).map((b, i) => spanLength(l.points[i]!, b, l.slack[i] ?? ROPE_MIN_SLACK));
    const counts = spans.map((s) => Math.max(2, Math.ceil(s / SEG)));
    const tailN = l.tail > 0.02 ? Math.max(1, Math.ceil(l.tail / SEG)) : 0;
    const shape = `${counts.join(',')}|${tailN}`;
    if (shape !== this.shape) {
      this.shape = shape;
      this.build(l, spans, counts, tailN);
      return true;
    }
    // Same structure: move the pins and stretch the links to the new lengths.
    l.points.forEach((p, i) => this.setParticle(this.anchors[i]!, p, true));
    let k = 0;
    counts.forEach((n, i) => {
      for (let j = 0; j < n; j++) this.rest[k++] = spans[i]! / n;
    });
    for (let j = 0; j < tailN; j++) this.rest[k++] = l.tail / tailN;
    this.wake();
    return false;
  }

  private build(l: RopeLayout, spans: number[], counts: number[], tailN: number): void {
    const total = counts.reduce((a, b) => a + b, 0) + tailN + 1;
    this.pos = new Float32Array(total * 3);
    this.prev = new Float32Array(total * 3);
    this.pinned = new Uint8Array(total);
    this.rest = new Float32Array(total - 1);
    this.anchors = [0];
    let k = 0;
    const put = (x: number, y: number, z: number, pin: boolean): void => {
      this.pos.set([x, y, z], k * 3);
      this.prev.set([x, y, z], k * 3);
      this.pinned[k] = pin ? 1 : 0;
      k++;
    };
    const p0 = l.points[0]!;
    put(p0.x, p0.y, p0.z, true);
    counts.forEach((n, i) => {
      const a = l.points[i]!;
      const b = l.points[i + 1]!;
      const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      // A parabola with the span's length: a good first guess of how it hangs.
      const sag = d * Math.sqrt((3 * Math.max(0, spans[i]! / Math.max(d, 1e-6) - 1)) / 8);
      for (let j = 1; j <= n; j++) {
        const t = j / n;
        const drop = 4 * sag * t * (1 - t);
        put(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - drop, a.z + (b.z - a.z) * t, j === n);
        this.rest[k - 2] = spans[i]! / n;
      }
      this.anchors.push(k - 1);
    });
    const last = l.points[l.points.length - 1]!;
    for (let j = 1; j <= tailN; j++) {
      put(last.x, Math.max(0.004, last.y - (l.tail * j) / tailN), last.z, false);
      this.rest[k - 2] = l.tail / tailN;
    }
    this.wake();
  }

  private setParticle(i: number, p: Vec3, pin: boolean): void {
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.prev.set([p.x, p.y, p.z], i * 3);
    this.pinned[i] = pin ? 1 : 0;
  }

  wake(): void {
    this.sleeping = false;
    this.calm = 0;
  }

  /** Advances the simulation by dt seconds (in fixed steps). */
  step(dt: number): void {
    if (this.sleeping) return;
    const steps = Math.min(4, Math.max(1, Math.round(dt / (1 / 60))));
    const h = 1 / 60;
    let moved = 0;
    for (let s = 0; s < steps; s++) moved = Math.max(moved, this.tick(h));
    this.calm = moved < 2e-4 ? this.calm + 1 : 0;
    if (this.calm > 40) this.sleeping = true;
  }

  private tick(h: number): number {
    const { pos, prev, pinned, rest } = this;
    const n = this.count;
    let moved = 0;
    for (let i = 0; i < n; i++) {
      if (pinned[i]) continue;
      const o = i * 3;
      for (let a = 0; a < 3; a++) {
        const v = (pos[o + a]! - prev[o + a]!) * DAMPING;
        prev[o + a] = pos[o + a]!;
        pos[o + a] = pos[o + a]! + v - (a === 1 ? GRAVITY * h * h : 0);
      }
    }
    for (let it = 0; it < ITERATIONS; it++) {
      for (let i = 0; i < n - 1; i++) {
        const o = i * 3;
        const dx = pos[o + 3]! - pos[o]!;
        const dy = pos[o + 4]! - pos[o + 1]!;
        const dz = pos[o + 5]! - pos[o + 2]!;
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        const diff = (d - rest[i]!) / d;
        const wa = pinned[i] ? 0 : pinned[i + 1] ? 1 : 0.5;
        const wb = pinned[i + 1] ? 0 : pinned[i] ? 1 : 0.5;
        pos[o] = pos[o]! + dx * diff * wa;
        pos[o + 1] = pos[o + 1]! + dy * diff * wa;
        pos[o + 2] = pos[o + 2]! + dz * diff * wa;
        pos[o + 3] = pos[o + 3]! - dx * diff * wb;
        pos[o + 4] = pos[o + 4]! - dy * diff * wb;
        pos[o + 5] = pos[o + 5]! - dz * diff * wb;
      }
      if (it % 3 === 2 || it === ITERATIONS - 1) this.collide();
    }
    for (let i = 0; i < n; i++) {
      if (pinned[i]) continue;
      const o = i * 3;
      moved = Math.max(moved, Math.abs(pos[o]! - prev[o]!) + Math.abs(pos[o + 1]! - prev[o + 1]!) + Math.abs(pos[o + 2]! - prev[o + 2]!));
    }
    return moved;
  }

  /** Pushes free particles out of the floor and everything in the room. */
  private collide(): void {
    const { pos, pinned } = this;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      if (pinned[i]) continue;
      const o = i * 3;
      let x = pos[o]!;
      let y = pos[o + 1]!;
      let z = pos[o + 2]!;
      if (y < 0.004) y = 0.004;
      for (const c of this.colliders) {
        if (c.kind === 'tree') {
          // Branches give a little: a garland settles slightly into them.
          const r = firRadiusAt(y - c.y0, c.h, c.r) * 0.9;
          if (r <= 0) continue;
          const R = r + 0.01;
          const dx = x - c.cx;
          const dz = z - c.cz;
          const d = Math.hypot(dx, dz);
          if (d < R) {
            const k = d > 1e-4 ? R / d : 0;
            x = d > 1e-4 ? c.cx + dx * k : c.cx + R;
            z = d > 1e-4 ? c.cz + dz * k : z;
          }
        } else if (c.kind === 'circle') {
          if (y < c.y0 - 0.01 || y > c.y1 + 0.01) continue;
          const dx = x - c.cx;
          const dz = z - c.cz;
          const d = Math.hypot(dx, dz);
          const R = c.r + 0.01;
          if (d >= R) continue;
          if (c.y1 + 0.01 - y < R - d) y = c.y1 + 0.01;
          else if (d > 1e-4) {
            x = c.cx + (dx * R) / d;
            z = c.cz + (dz * R) / d;
          }
        } else {
          if (y < c.y0 - 0.01 || y > c.y1 + 0.01) continue;
          const cs = Math.cos(c.yaw);
          const sn = Math.sin(c.yaw);
          const dx = x - c.cx;
          const dz = z - c.cz;
          const lx = dx * cs - dz * sn;
          const lz = dx * sn + dz * cs;
          const hx = c.hx + 0.01;
          const hz = c.hz + 0.01;
          if (Math.abs(lx) >= hx || Math.abs(lz) >= hz) continue;
          const px = hx - Math.abs(lx);
          const pz = hz - Math.abs(lz);
          const py = c.y1 + 0.01 - y;
          if (py <= px && py <= pz) y = c.y1 + 0.01;
          else {
            const nx = px < pz ? Math.sign(lx) * hx : lx;
            const nz = px < pz ? lz : Math.sign(lz) * hz;
            x = c.cx + nx * cs + nz * sn;
            z = c.cz - nx * sn + nz * cs;
          }
        }
      }
      pos[o] = x;
      pos[o + 1] = y;
      pos[o + 2] = z;
    }
  }
}

/** Points along the particle chain every `step` metres. */
function along(pos: Float32Array, step: number, offset = 0): Vector3[] {
  const out: Vector3[] = [];
  const n = pos.length / 3;
  let carry = offset;
  for (let i = 0; i < n - 1; i++) {
    const a = new Vector3(pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!);
    const b = new Vector3(pos[i * 3 + 3]!, pos[i * 3 + 4]!, pos[i * 3 + 5]!);
    const len = Vector3.Distance(a, b);
    let t = carry;
    while (t < len) {
      out.push(Vector3.Lerp(a, b, t / len));
      t += step;
    }
    carry = t - len;
  }
  return out;
}

/** A tiny repeatable random sequence, so a rope looks the same every time. */
function random(seed: number): () => number {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** One rope in the scene: its simulation and the meshes that draw it. */
export class RopeView {
  readonly sim: RopeSim;
  private wire: Mesh | null = null;
  private readonly bases: Mesh[] = [];
  private readonly mats: PBRMaterial[] = [];
  private readonly glow: { mat: PBRMaterial; base: Color3 }[] = [];
  private time = 0;
  private dirty = true;
  private readonly seed: number;
  private visible = true;

  constructor(
    private readonly scene: Scene,
    private readonly parent: TransformNode,
    readonly spec: RopeSpec,
    colliders: RopeCollider[],
    private readonly pickId: string | null,
    private readonly blink: 'none' | 'slow' | 'fast' = 'none',
  ) {
    this.sim = new RopeSim(colliders);
    this.seed = [...(pickId ?? 'preview')].reduce((a, c) => a * 31 + c.charCodeAt(0), 7);
    this.makeBases();
  }

  setLayout(l: RopeLayout): void {
    if (this.sim.layout(l)) this.rebuildWire();
    this.dirty = true;
  }

  /** Tints the whole rope (used to show a span that is too long). */
  setInvalid(invalid: boolean): void {
    for (const m of this.mats) m.alpha = invalid ? 0.45 : 1;
    if (this.wire?.material instanceof PBRMaterial) this.wire.material.albedoColor = Color3.FromHexString(invalid ? '#ff4d4f' : '#2b322d').toLinearSpace();
  }

  /** Steps the physics and redraws while it moves; blinks the lights. */
  update(dt: number): void {
    this.time += dt;
    if (this.glow.length && this.blink !== 'none') {
      const speed = this.blink === 'fast' ? 5 : 2;
      this.glow.forEach((g, i) => {
        const k = 0.55 + 0.45 * Math.sin(this.time * speed + i * 1.7);
        g.mat.emissiveColor.copyFromFloats(g.base.r * k, g.base.g * k, g.base.b * k);
      });
    }
    if (!this.sim.sleeping) {
      this.sim.step(dt);
      this.dirty = true;
    }
    if (this.dirty) {
      this.dirty = false;
      this.redraw();
    }
  }

  setVisible(on: boolean): void {
    this.visible = on;
    this.wire?.setEnabled(on);
    for (const b of this.bases) b.setEnabled(on && b.thinInstanceCount > 0);
  }

  dispose(): void {
    this.wire?.dispose();
    for (const b of this.bases) b.dispose();
    for (const m of this.mats) m.dispose();
    this.wire?.material?.dispose();
  }

  /** Foil (tinsel, rain) is metal; bulbs glow; the wire is plain plastic. */
  private material(hex: string, foil: boolean, emissive: number): PBRMaterial {
    const m = new PBRMaterial(`rope-mat-${hex}`, this.scene);
    const c = Color3.FromHexString(hex).toLinearSpace();
    m.albedoColor = c;
    m.metallic = foil ? 1 : 0;
    m.roughness = foil ? 0.28 : emissive > 0.5 ? 0.3 : 0.5;
    m.emissiveColor = c.scale(emissive > 0.5 ? emissive * 1.8 : 0);
    if (foil) m.backFaceCulling = false;
    this.mats.push(m);
    return m;
  }

  private track(mesh: Mesh): Mesh {
    mesh.parent = this.parent;
    mesh.isPickable = this.pickId !== null;
    mesh.thinInstanceEnablePicking = this.pickId !== null;
    mesh.metadata = this.pickId ? { placementId: this.pickId } : null;
    mesh.alwaysSelectAsActiveMesh = true;
    this.bases.push(mesh);
    return mesh;
  }

  private makeBases(): void {
    const { kind, colors } = this.spec;
    colors.forEach((hex, i) => {
      let mesh: Mesh;
      if (kind === 'lights') {
        mesh = CreateSphere(`bulb-${i}`, { diameter: 0.028, segments: 6 }, this.scene);
        mesh.scaling.set(1, 1.35, 1);
        mesh.bakeCurrentTransformIntoVertices();
        const m = this.material(hex, true, 0.9);
        this.glow.push({ mat: m, base: m.emissiveColor.clone() });
        mesh.material = m;
      } else if (kind === 'tinsel') {
        // A tuft of three crossed foil strips.
        const parts = [0, 1, 2].map((k) => {
          const b = CreateBox(`tuft-${i}-${k}`, { width: 0.005, height: 0.075, depth: 0.0015 }, this.scene);
          b.rotation.set(k * 1.05, k * 0.9, k * 0.6);
          return b;
        });
        mesh = Mesh.MergeMeshes(parts, true)!;
        mesh.material = this.material(hex, true, 0.25);
      } else {
        // One strand of rain, hanging from its top end.
        mesh = CreateBox(`strand-${i}`, { width: 0.004, height: 1, depth: 0.0012 }, this.scene);
        mesh.bakeTransformIntoVertices(Matrix.Translation(0, -0.5, 0));
        mesh.material = this.material(hex, true, 0.3);
      }
      this.track(mesh);
    });
  }

  private rebuildWire(): void {
    this.wire?.dispose();
    this.wire = null;
    if (this.spec.kind === 'tinsel') return;
    const path = this.curve();
    if (path.length < 2) return;
    const radius = this.spec.kind === 'lights' ? 0.0035 : 0.0015;
    const tube = CreateTube('rope-wire', { path, radius, tessellation: 5, updatable: true }, this.scene);
    const m = this.material(this.spec.kind === 'lights' ? '#2b322d' : this.spec.colors[0]!, this.spec.kind === 'rain', 0);
    tube.material = m;
    this.wire = tube;
    tube.setEnabled(this.visible);
    tube.parent = this.parent;
    tube.isPickable = this.pickId !== null;
    tube.metadata = this.pickId ? { placementId: this.pickId } : null;
  }

  private curve(): Vector3[] {
    const p = this.sim.pos;
    const out: Vector3[] = [];
    for (let i = 0; i < p.length; i += 3) out.push(new Vector3(p[i], p[i + 1], p[i + 2]));
    return out;
  }

  private redraw(): void {
    if (this.wire) CreateTube('rope-wire', { path: this.curve(), instance: this.wire }, this.scene);
    const rnd = random(this.seed);
    const kind = this.spec.kind;
    const step = kind === 'lights' ? 0.1 : kind === 'tinsel' ? 0.012 : 0.014;
    const spots = along(this.sim.pos, step, step / 2);
    const per: number[][] = this.bases.map(() => []);
    const m = new Matrix();
    const q = new Quaternion();
    spots.forEach((p, i) => {
      const which = kind === 'rain' ? Math.floor(rnd() * this.bases.length) : i % this.bases.length;
      if (kind === 'lights') {
        Matrix.TranslationToRef(p.x, p.y - 0.014, p.z, m);
      } else if (kind === 'tinsel') {
        Quaternion.RotationYawPitchRollToRef(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28, q);
        const s = 0.8 + rnd() * 0.45;
        Matrix.ComposeToRef(new Vector3(s, s, s), q, p, m);
      } else {
        const len = 0.18 + rnd() * 0.2;
        Quaternion.RotationYawPitchRollToRef(rnd() * 6.28, (rnd() - 0.5) * 0.06, (rnd() - 0.5) * 0.06, q);
        Matrix.ComposeToRef(new Vector3(1, len, 1), q, p, m);
      }
      m.copyToArray(per[which]!, per[which]!.length);
    });
    this.bases.forEach((b, i) => {
      const data = per[i]!;
      if (data.length === 0) {
        b.thinInstanceCount = 0;
        b.setEnabled(false);
        return;
      }
      b.setEnabled(this.visible);
      b.thinInstanceSetBuffer('matrix', new Float32Array(data), 16, false);
    });
  }
}
