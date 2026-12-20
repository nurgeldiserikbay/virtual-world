/**
 * Hanging a garland point by point.
 *
 * The player aims (crosshair or finger) at where the next end goes: a branch,
 * the edge of a table, a gift, the floor. "Attach" pins the rope there. Between
 * the last pinned point and the aim the rope already hangs, with the chosen sag,
 * and what is left of the bought length dangles from the end. A span that needs
 * more rope than is left turns red and cannot be pinned.
 */
import type { Ray } from '@babylonjs/core/Culling/ray';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import {
  ROPE_MAX_HEIGHT,
  ROPE_MAX_POINTS,
  ROPE_MAX_SLACK,
  ROPE_MIN_SLACK,
  ropeUsed,
  type ItemDef,
  type Placement,
  type RopeSpec,
  type RopePoint,
  type RopeState,
  type Vec3,
  rotateY,
  worldTransform,
} from '@vw/shared';
import type { ViewMode } from '../modes/types';
import { ItemRenderer } from '../render/itemRenderer';
import { RopeView, type RopeCollider } from '../render/rope';

export interface RopeContext {
  scene: Scene;
  root: TransformNode;
  renderer: ItemRenderer;
  defs: (id: string) => ItemDef | undefined;
  mode: () => ViewMode | null;
  placements: () => readonly Placement[];
}

/** Default sag of a new span: a gentle droop, like most garlands are hung. */
export const DEFAULT_SLACK = 0.12;

/** Slider position (0..1) to sag and back: finer control near "tight". */
export function slackFromSlider(v: number): number {
  return ROPE_MIN_SLACK + (ROPE_MAX_SLACK - ROPE_MIN_SLACK) * v * v;
}
export function sliderFromSlack(k: number): number {
  return Math.sqrt(Math.max(0, (k - ROPE_MIN_SLACK) / (ROPE_MAX_SLACK - ROPE_MIN_SLACK)));
}

export interface RopeHanging {
  def: ItemDef;
  spec: RopeSpec;
  length: number;
  /** The hung garland being moved, if it is a re-hang. */
  moving: Placement | null;
  points: RopePoint[];
  slack: number[];
  /** Sag for the span being drawn now. */
  next: number;
  tail: boolean;
  aim: RopePoint | null;
  /** Rope left after the pinned spans and the one being drawn. */
  left: number;
  valid: boolean;
  /** What the aim is on. Null: nothing there the phone knows. */
  on: 'item' | 'surface' | 'floor' | null;
  /** In a real room the first end goes on a wall or a thing, not on the floor seen past an unknown wall. */
  needWall: boolean;
}

/** A wall in the space's own axes: n·p = d, n level. */
interface Wall {
  n: Vector3;
  d: number;
}

export class RopePlacer {
  state: RopeHanging | null = null;
  private view: RopeView | null = null;
  onChange: (() => void) | null = null;
  private lastSig = '';
  /** The wall the last end is pinned to: the next ones go on it even where the phone sees nothing. */
  private wall: Wall | null = null;
  private aimWall: Wall | null = null;

  constructor(private readonly ctx: RopeContext) {}

  start(def: ItemDef, spec: RopeSpec, length: number, moving: Placement | null): void {
    this.cancel();
    const prev = moving?.state as Partial<RopeState> | undefined;
    this.state = { def, spec, length, moving, points: [], slack: [], next: prev?.slack?.[0] ?? DEFAULT_SLACK, tail: prev?.tail !== false, aim: null, left: length, valid: false, on: null, needWall: false };
    this.wall = this.aimWall = null;
    const blink = def.components?.light?.blink ?? 'none';
    this.view = new RopeView(this.ctx.scene, this.ctx.root, spec, this.colliders(), null, blink);
    if (moving) this.ctx.renderer.hideRope(moving.id);
    this.changed(true);
  }

  cancel(): void {
    this.view?.dispose();
    this.view = null;
    if (this.state?.moving) this.ctx.renderer.hideRope(null);
    const had = this.state !== null;
    this.state = null;
    if (had) this.changed(true);
  }

  /** Pins the rope at the aim. */
  attach(): boolean {
    const s = this.state;
    if (!s || !s.valid || !s.aim) return false;
    if (s.points.length > 0) s.slack.push(s.next);
    s.points.push({ ...s.aim });
    this.wall = this.aimWall ?? this.wall;
    this.changed(true);
    return true;
  }

  /** Unpins the last point. */
  undo(): void {
    const s = this.state;
    if (!s || s.points.length === 0) return;
    s.points.pop();
    if (s.points.length === 0) this.wall = null;
    if (s.slack.length > Math.max(0, s.points.length - 1)) s.next = s.slack.pop()!;
    this.changed(true);
  }

  /** Moves the wall and the ends pinned to it towards the room by `by` metres (away: below zero). */
  nudgeWall(by: number): { point: Vector3; normal: Vector3 } | null {
    const s = this.state;
    const w = this.wall ?? this.aimWall;
    if (!s || !w) return null;
    const m = this.ctx.root.computeWorldMatrix(true);
    const at = {
      point: Vector3.TransformCoordinates(w.n.scale(w.d), m),
      normal: Vector3.TransformNormal(w.n, m).normalize(),
    };
    for (const p of s.points) {
      if (Math.abs(w.n.x * p.x + w.n.z * p.z - w.d) > 0.03) continue;
      p.x += w.n.x * by;
      p.z += w.n.z * by;
    }
    w.d += by;
    this.changed(true);
    return at;
  }

  /** There is a wall to move: under the aim, or holding the garland. */
  get hasWall(): boolean {
    return !!(this.wall ?? this.aimWall);
  }

  /** The player has just shown where the wall is: what was assumed before no longer counts. */
  forgetWall(): void {
    this.wall = null;
  }

  /** The wall under the aim in world space, to show it. */
  wallAt(): { point: Vector3; normal: Vector3 } | null {
    const s = this.state;
    if (!s?.aim || !this.aimWall) return null;
    const m = this.ctx.root.getWorldMatrix();
    return {
      point: Vector3.TransformCoordinates(new Vector3(s.aim.x, s.aim.y, s.aim.z), m),
      normal: Vector3.TransformNormal(this.aimWall.n, m).normalize(),
    };
  }

  setSlack(k: number): void {
    if (!this.state) return;
    this.state.next = Math.min(ROPE_MAX_SLACK, Math.max(ROPE_MIN_SLACK, k));
  }

  toggleTail(): void {
    if (!this.state) return;
    this.state.tail = !this.state.tail;
    this.changed(true);
  }

  /** The garland as it will be saved, once it has at least two points. */
  result(): RopeState | null {
    const s = this.state;
    if (!s || s.points.length < 2) return null;
    return { length: s.length, points: s.points.map((p) => ({ ...p })), slack: [...s.slack], ...(s.tail ? {} : { tail: false }) };
  }

  /** Follows the aim every frame. */
  update(dt: number): void {
    const s = this.state;
    const view = this.view;
    const mode = this.ctx.mode();
    if (!s || !view || !mode) return;
    s.aim = this.aimPoint(mode);
    const full = s.points.length >= ROPE_MAX_POINTS;
    const pts = s.aim && !full ? [...s.points, s.aim] : [...s.points];
    const slack = s.aim && !full && s.points.length > 0 ? [...s.slack, s.next] : [...s.slack];
    const used = ropeUsed(pts, slack);
    s.left = s.length - used;
    s.needWall = !!mode.markWall && s.points.length === 0 && (s.on === null || s.on === 'floor');
    s.valid = !!s.aim && !s.needWall && !full && s.left >= -0.005 && s.aim.y <= ROPE_MAX_HEIGHT;
    if (pts.length > 0 && !s.needWall) {
      view.setLayout({ points: pts, slack, tail: s.tail || pts.length === 1 ? Math.max(0, s.left) : 0 });
      view.setInvalid(!s.valid && !!s.aim);
      view.setVisible(true);
    } else {
      view.setVisible(false);
    }
    view.update(dt);
    // Tell the UI when something it shows has changed (not every frame).
    const sig = `${s.valid}|${s.needWall}|${this.hasWall}|${s.on}|${s.points.length}|${Math.round(Math.max(0, s.left) * 10)}`;
    if (sig !== this.lastSig) this.changed(false);
  }

  private changed(force: boolean): void {
    const s = this.state;
    this.lastSig = s ? `${s.valid}|${s.needWall}|${this.hasWall}|${s.on}|${s.points.length}|${Math.round(Math.max(0, s.left) * 10)}` : '';
    if (force || s) this.onChange?.();
  }

  private colliders(): RopeCollider[] {
    return this.ctx.renderer.colliders(this.ctx.placements());
  }

  /**
   * The aim on the wall the last end is pinned to. The phone sees a wall in
   * patches, and each at a slightly different depth: without this the second
   * end lands on the floor behind the wall, or a metre off it, and the garland
   * is suddenly too short. Null where something else is really under the aim:
   * another wall, a shelf nearer by, a virtual item.
   */
  private onKnownWall(ray: Ray, real: { point: Vector3; normal: Vector3 } | null, itemDist: number): RopePoint | null {
    const w = this.wall;
    if (!w) return null;
    const inv = new Matrix();
    this.ctx.root.computeWorldMatrix(true).invertToRef(inv);
    const o = Vector3.TransformCoordinates(ray.origin, inv);
    const v = Vector3.TransformNormal(ray.direction, inv);
    const speed = Vector3.Dot(w.n, v);
    if (speed > -0.05) return null;
    const t = (w.d - Vector3.Dot(w.n, o)) / speed;
    const p = o.add(v.scale(t));
    if (t < 0.1 || t > 10 || p.y < 0.05 || itemDist < t) return null;
    if (real) {
      const dist = Vector3.Dot(real.point.subtract(ray.origin), ray.direction);
      if (dist < t - 0.6) return null;
      const n = Vector3.TransformNormal(real.normal, inv);
      if (Math.abs(n.y) < 0.35 && Vector3.Dot(n, w.n) < 0.7 && dist < t + 0.2) return null;
    }
    this.aimWall = w;
    return { x: p.x, y: p.y, z: p.z };
  }

  /**
   * Where the next end would go: the point of an item under the aim (a tree's
   * branch, a table's edge), in AR a real wall or furniture the phone found,
   * otherwise the floor. In space coordinates.
   */
  private aimPoint(mode: ViewMode): RopePoint | null {
    // Without tracking the aim points nowhere real.
    this.state!.on = null;
    this.aimWall = null;
    if (mode.worldTracking?.() === 'lost') return null;
    const ray = mode.aimRay();
    let hitId: string | null = null;
    const hit = this.ctx.scene.pickWithRay(ray, (m) => {
      const id = ItemRenderer.placementIdOf(m);
      if (id === null || !m.isEnabled() || !m.isVisible) return false;
      const p = this.ctx.placements().find((x) => x.id === id);
      // Other garlands move: they are no place to pin to.
      return !p || !this.ctx.defs(p.itemDefId)?.components?.rope;
    });
    let world: Vector3 | null = hit?.hit && hit.pickedPoint ? hit.pickedPoint : null;
    // In AR: a real wall, cornice, shelf or table edge the phone found. It wins
    // over a virtual item only when it is nearer along the aim.
    const real = mode.surfaceHit?.();
    const pinnedTo = this.onKnownWall(ray, real ?? null, world && hit ? hit.distance : Infinity);
    if (pinnedTo) {
      this.state!.on = 'surface';
      return pinnedTo;
    }
    if (real) {
      const realDist = Vector3.Dot(real.point.subtract(ray.origin), ray.direction);
      const virtDist = world && hit ? hit.distance : Infinity;
      if (realDist > 0.05 && realDist < virtDist) {
        this.state!.on = real.normal.y > 0.85 && real.point.y < mode.floorY() + 0.2 ? 'floor' : 'surface';
        // Just off the real surface, along its normal, so the rope isn't inside the wall.
        const pinned = real.point.add(real.normal.scale(0.02));
        const inv = new Matrix();
        this.ctx.root.computeWorldMatrix(true).invertToRef(inv);
        const l = Vector3.TransformCoordinates(pinned, inv);
        if (Math.abs(real.normal.y) < 0.75 && l.y > 0.1) {
          const n = Vector3.TransformNormal(real.normal, inv);
          n.y = 0;
          n.normalize();
          this.aimWall = { n, d: Vector3.Dot(n, l) };
        }
        return { x: l.x, y: Math.max(0.01, l.y), z: l.z };
      }
    }
    if (world) {
      // Pin just in front of the surface, not inside it.
      world = world.subtract(ray.direction.scale(0.02));
      this.state!.on = 'item';
    } else {
      world = mode.floorPoint();
      if (world) {
        world = world.add(new Vector3(0, 0.01, 0));
        this.state!.on = 'floor';
      }
    }
    if (!world) return null;
    const inv = new Matrix();
    this.ctx.root.computeWorldMatrix(true).invertToRef(inv);
    const l = Vector3.TransformCoordinates(world, inv);
    const point: RopePoint = { x: l.x, y: Math.max(0.01, l.y), z: l.z };
    // Pinned on an item: remember where on it, so the garland follows it.
    if (hit?.hit && hit.pickedMesh) hitId = ItemRenderer.placementIdOf(hit.pickedMesh);
    if (hitId) {
      const placed = this.ctx.placements().filter((p) => p.status === 'placed');
      const byId = new Map(placed.map((p) => [p.id, p] as const));
      const host = byId.get(hitId);
      const t = host ? worldTransform(host, byId, this.ctx.defs) : null;
      if (t) {
        point.on = hitId;
        point.rel = rotateY({ x: point.x - t.pos.x, y: point.y - t.pos.y, z: point.z - t.pos.z }, -t.yaw);
      }
    }
    return point;
  }
}
