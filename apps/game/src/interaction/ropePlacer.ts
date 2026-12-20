/**
 * Hanging a garland point by point.
 *
 * The player aims (crosshair or finger) at where the next end goes: a branch,
 * the edge of a table, a gift, the floor. "Attach" pins the rope there. Between
 * the last pinned point and the aim the rope already hangs, with the chosen sag,
 * and what is left of the bought length dangles from the end. A span that needs
 * more rope than is left turns red and cannot be pinned.
 */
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
}

export class RopePlacer {
  state: RopeHanging | null = null;
  private view: RopeView | null = null;
  onChange: (() => void) | null = null;
  private lastSig = '';

  constructor(private readonly ctx: RopeContext) {}

  start(def: ItemDef, spec: RopeSpec, length: number, moving: Placement | null): void {
    this.cancel();
    const prev = moving?.state as Partial<RopeState> | undefined;
    this.state = { def, spec, length, moving, points: [], slack: [], next: prev?.slack?.[0] ?? DEFAULT_SLACK, tail: prev?.tail !== false, aim: null, left: length, valid: false, on: null };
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
    this.changed(true);
    return true;
  }

  /** Unpins the last point. */
  undo(): void {
    const s = this.state;
    if (!s || s.points.length === 0) return;
    s.points.pop();
    if (s.slack.length > Math.max(0, s.points.length - 1)) s.next = s.slack.pop()!;
    this.changed(true);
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
    s.valid = !!s.aim && !full && s.left >= -0.005 && s.aim.y <= ROPE_MAX_HEIGHT;
    if (pts.length > 0) {
      view.setLayout({ points: pts, slack, tail: s.tail || pts.length === 1 ? Math.max(0, s.left) : 0 });
      view.setInvalid(!s.valid && !!s.aim);
      view.setVisible(true);
    } else {
      view.setVisible(false);
    }
    view.update(dt);
    // Tell the UI when something it shows has changed (not every frame).
    const sig = `${s.valid}|${s.on}|${s.points.length}|${Math.round(Math.max(0, s.left) * 10)}`;
    if (sig !== this.lastSig) this.changed(false);
  }

  private changed(force: boolean): void {
    const s = this.state;
    this.lastSig = s ? `${s.valid}|${s.on}|${s.points.length}|${Math.round(Math.max(0, s.left) * 10)}` : '';
    if (force || s) this.onChange?.();
  }

  private colliders(): RopeCollider[] {
    return this.ctx.renderer.colliders(this.ctx.placements());
  }

  /**
   * Where the next end would go: the point of an item under the aim (a tree's
   * branch, a table's edge), in AR a real wall or furniture the phone found,
   * otherwise the floor. In space coordinates.
   */
  private aimPoint(mode: ViewMode): RopePoint | null {
    // Without tracking the aim points nowhere real.
    this.state!.on = null;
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
