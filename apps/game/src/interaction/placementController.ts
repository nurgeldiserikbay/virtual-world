import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Ray } from '@babylonjs/core/Culling/ray';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { TransformNode as Node } from '@babylonjs/core/Meshes/transformNode';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import '@babylonjs/core/Culling/ray';
import {
  canPlace,
  findNearestFreePosition,
  hangCapacity,
  isWrapItem,
  isWrapSlot,
  quatFromYaw,
  rayHitsCone,
  REAL_MIN_SURFACE,
  type CandidatePlacement,
  type DefLookup,
  type ItemDef,
  type PlaceFailure,
  type Placement,
  type SpaceLimits,
} from '@vw/shared';
import { ItemRenderer } from '../render/itemRenderer';
import type { ViewMode } from '../modes/types';

export type PlacingHint = PlaceFailure | 'aim_floor' | 'aim_tree' | 'aim_surface' | 'aim_wall' | 'wall_ar_only' | 'no_free_slot' | 'tracking_lost' | 'real_obstacle' | null;

export interface PlacingState {
  def: ItemDef;
  /** Set when an existing (or stored) item is being moved. */
  moving: Placement | null;
  yaw: number;
  /** Turn of a hanging item: away from the trunk at the chosen spot. */
  hangYaw?: number;
  /** Turn of an item on a real wall: facing out of the wall. */
  wallYaw?: number;
  ghost: Mesh;
  candidate: CandidatePlacement | null;
  valid: boolean;
  hint: PlacingHint;
}

export interface ControllerContext {
  scene: Scene;
  root: TransformNode;
  renderer: ItemRenderer;
  defs: DefLookup;
  placements: () => readonly Placement[];
  limits: () => SpaceLimits;
  mode: () => ViewMode | null;
}

/** How far (metres) a floor item may be pushed aside to the nearest free spot. */
const SNAP_DISTANCE = 1.0;
/** Ornaments stick to a free spot this close (metres) to the aim line: no pixel hunting. */
const MAGNET_M = 0.75;

/**
 * Turns "where the player aims" into a candidate placement every frame:
 * floor items go to the floor point, ornaments snap to the nearest free slot
 * of the tree under the aim, surface items land on the table top. The ghost
 * turns green or red using the same rules the server applies.
 */
export class PlacementController {
  placing: PlacingState | null = null;
  selectedId: string | null = null;
  onChange: (() => void) | null = null;
  private lastHint: PlacingHint = null;
  private lastValid = false;
  /** The ornament jumped to another spot on the tree (for a tiny haptic tick). */
  onSnap: (() => void) | null = null;
  private lastSlot: string | null = null;
  /** Ring on the real floor showing where things go. */
  private readonly reticle: Node;
  private readonly reticleMat: StandardMaterial;
  private reticleT = 0;

  constructor(private readonly ctx: ControllerContext) {
    const ring = CreateTorus('reticle-ring', { diameter: 0.46, thickness: 0.025, tessellation: 48 }, ctx.scene);
    const disc = CreateDisc('reticle-disc', { radius: 0.22, tessellation: 48 }, ctx.scene);
    disc.rotation.x = Math.PI / 2;
    const mat = new StandardMaterial('reticle-mat', ctx.scene);
    mat.disableLighting = true;
    mat.emissiveColor = Color3.White();
    mat.alpha = 0.9;
    const discMat = new StandardMaterial('reticle-disc-mat', ctx.scene);
    discMat.disableLighting = true;
    discMat.emissiveColor = Color3.White();
    discMat.alpha = 0.18;
    ring.material = mat;
    disc.material = discMat;
    for (const m of [ring, disc]) m.isPickable = false;
    this.reticle = new Node('reticle', ctx.scene);
    ring.parent = this.reticle;
    disc.parent = this.reticle;
    this.reticle.setEnabled(false);
    this.reticleMat = mat;
    ctx.scene.onBeforeRenderObservable.add(() => {
      this.update();
      this.updateReticle();
    });
  }

  start(def: ItemDef, moving: Placement | null = null): void {
    this.cancel();
    this.select(null);
    const ghost = this.ctx.renderer.createGhost(def);
    ghost.setEnabled(false);
    if (moving) this.ctx.renderer.nodeOf(moving.id)?.setEnabled(false);
    const yaw = moving ? yawOf(moving) : 0;
    this.placing = { def, moving, yaw, ghost, candidate: null, valid: false, hint: null };
    // Force the hint and buttons to refresh on the first computed frame.
    this.lastHint = '__unset__' as PlacingHint;
    this.lastValid = false;
    this.lastSlot = null;
    this.onChange?.();
  }

  /** The wall under the aim for a wall item, in world space, to show it. */
  wallAt(): { point: Vector3; normal: Vector3 } | null {
    const st = this.placing;
    if (st?.def.placement !== 'wall' || !this.lastWall) return null;
    return this.lastWall;
  }

  private lastWall: { point: Vector3; normal: Vector3 } | null = null;

  cancel(): void {
    if (!this.placing) return;
    if (this.placing.moving) this.ctx.renderer.nodeOf(this.placing.moving.id)?.setEnabled(true);
    this.placing.ghost.dispose();
    this.placing = null;
    this.onChange?.();
  }

  rotate(deltaRad: number): void {
    if (this.placing) this.placing.yaw += deltaRad;
  }

  /** Item under the finger (camera modes aim with the screen centre, but a tap means "this one"). */
  pickAtPointer(): string | null {
    const sc = this.ctx.scene;
    const hit = sc.pick(sc.pointerX, sc.pointerY, (m) => ItemRenderer.placementIdOf(m) !== null);
    return hit?.hit ? ItemRenderer.placementIdOf(hit.pickedMesh) : null;
  }

  /** Free hanging spots left on the trees of the space. */
  freeSlots(): number {
    const placements = this.ctx.placements();
    let free = 0;
    for (const p of placements) {
      if (p.status !== 'placed') continue;
      const d = this.ctx.defs(p.itemDefId);
      if (!d?.hangSlots?.length) continue;
      const on = placements.filter((x) => x.parentId === p.id && x.status === 'placed');
      if (d.hangCone) {
        // Hanging anywhere: about how many more fit on the crown.
        const hung = on.filter((x) => !isWrapItem(this.ctx.defs(x.itemDefId) ?? ({} as ItemDef))).length;
        free += Math.max(0, hangCapacity(d.hangCone) - hung);
        continue;
      }
      const used = new Set(on.map((x) => x.slotIndex));
      free += d.hangSlots.filter((s, i) => !used.has(i) && !isWrapSlot(s)).length;
    }
    return free;
  }

  /** Over the camera, a ring on the floor under the crosshair shows where things go. */
  private updateReticle(): void {
    const mode = this.ctx.mode();
    const st = this.placing;
    const show = !!mode?.needsAnchor && mode.aimsWithCentre && (!st || st.def.placement === 'floor') && mode.worldTracking?.() !== 'lost';
    const p = show ? mode!.floorPoint() : null;
    if (!p) {
      this.reticle.setEnabled(false);
      return;
    }
    this.reticle.setEnabled(true);
    this.reticle.position.set(p.x, p.y + 0.005, p.z);
    this.reticleT += this.ctx.scene.getEngine().getDeltaTime() / 1000;
    const pulse = 1 + 0.06 * Math.sin(this.reticleT * 4);
    // The ring hugs a floor item's footprint while placing it.
    const r = st ? Math.max(1, ((st.def.collider as { radius?: number } | undefined)?.radius ?? 0.25) * 2.2) : 1;
    this.reticle.scaling.setAll(r * pulse);
    this.reticleMat.emissiveColor = !st ? Color3.White() : st.valid ? Color3.FromHexString('#4cd264') : Color3.FromHexString('#ff5f5f');
  }

  /** Item under the aim, if any. */
  pickAtAim(): string | null {
    const mode = this.ctx.mode();
    if (!mode) return null;
    const hit = this.ctx.scene.pickWithRay(mode.aimRay(), (m) => ItemRenderer.placementIdOf(m) !== null);
    return hit?.hit ? ItemRenderer.placementIdOf(hit.pickedMesh) : null;
  }

  select(id: string | null): void {
    this.selectedId = id;
    const p = id ? this.ctx.placements().find((x) => x.id === id) : undefined;
    this.ctx.renderer.select(p ? p.id : null, p ? this.ctx.defs(p.itemDefId) : undefined);
    this.onChange?.();
  }

  private update(): void {
    const st = this.placing;
    const mode = this.ctx.mode();
    if (!st || !mode) return;
    const res = this.computeCandidate(st, mode);
    st.candidate = res.candidate;
    st.valid = res.valid;
    st.hint = res.hint;

    if (res.display) {
      st.ghost.parent = res.display.parent;
      st.ghost.position.copyFrom(res.display.pos);
      st.ghost.rotation.set(0, st.def.placement === 'hang' ? st.hangYaw ?? 0 : st.def.placement === 'wall' ? st.wallYaw ?? 0 : st.yaw, 0);
      st.ghost.setEnabled(true);
      this.ctx.renderer.setGhostValid(st.ghost, res.valid);
    } else {
      st.ghost.setEnabled(false);
    }
    if (res.hint !== this.lastHint || res.valid !== this.lastValid) {
      this.lastHint = res.hint;
      this.lastValid = res.valid;
      this.onChange?.();
    }
  }

  private computeCandidate(
    st: PlacingState,
    mode: ViewMode,
  ): { candidate: CandidatePlacement | null; valid: boolean; hint: PlacingHint; display: { parent: TransformNode; pos: Vector3 } | null } {
    const { def } = st;
    const placements = this.ctx.placements();
    const base = {
      placements,
      defs: this.ctx.defs,
      limits: this.ctx.limits(),
      ...(st.moving ? { movingId: st.moving.id } : {}),
    };
    const rot = quatFromYaw(def.placement === 'hang' ? 0 : st.yaw);
    // The phone lost the room: wherever the aim points now is not where the item would end up.
    if (mode.worldTracking?.() === 'lost') return { candidate: null, valid: false, hint: 'tracking_lost', display: null };

    if (def.placement === 'wall') return this.onWall(st, mode, base);

    if (def.placement === 'floor') {
      // A table top under the aim is not the floor: floor items would end up under it.
      const real = mode.surfaceHit?.();
      if (real && real.normal.y > 0.85 && toLocal(this.ctx.root, real.point).y > REAL_MIN_SURFACE) {
        return { candidate: null, valid: false, hint: 'aim_floor', display: null };
      }
      const wp = mode.floorPoint();
      if (!wp) return { candidate: null, valid: false, hint: 'aim_floor', display: null };
      const lp = toLocal(this.ctx.root, wp);
      let candidate: CandidatePlacement = { itemDefId: def.id, parentId: null, slotIndex: null, pos: { x: lp.x, y: 0, z: lp.z }, rot };
      let check = canPlace({ ...base, candidate });
      if (!check.ok && check.reason === 'collision') {
        const snapped = findNearestFreePosition({ ...base, candidate }, { maxDistance: SNAP_DISTANCE });
        if (snapped) {
          candidate = { ...candidate, pos: snapped };
          check = { ok: true };
        }
      }
      const pos = new Vector3(candidate.pos.x, 0, candidate.pos.z);
      // A real sofa or wall stands there (the platform's room geometry): the item would sink into it.
      // An unseen spot is allowed, so a room the phone has barely looked at stays playable.
      if (check.ok && mode.realFloor) {
        const world = Vector3.TransformCoordinates(pos, this.ctx.root.getWorldMatrix());
        if (mode.realFloor(world, footprintRadius(def)) === 'blocked') {
          return { candidate, valid: false, hint: 'real_obstacle', display: { parent: this.ctx.root, pos } };
        }
      }
      return { candidate, valid: check.ok, hint: check.ok ? null : check.reason, display: { parent: this.ctx.root, pos } };
    }

    if (def.placement === 'hang') return this.magnetHang(st, mode.aimRay(), base, rot);
    // Surface items need a host under the aim.
    const hit = this.ctx.scene.pickWithRay(mode.aimRay(), (m) => ItemRenderer.placementIdOf(m) !== null);
    const hostId = hit?.hit ? this.findHost(ItemRenderer.placementIdOf(hit.pickedMesh), def) : null;
    const hostNode = hostId ? this.ctx.renderer.nodeOf(hostId) : undefined;
    const host = hostId ? placements.find((p) => p.id === hostId) : undefined;
    const hostDef = host ? this.ctx.defs(host.itemDefId) : undefined;
    if (!hit?.pickedPoint || !host || !hostDef || !hostNode) {
      // In AR: a real table, shelf or windowsill the phone found.
      const real = mode.surfaceHit?.();
      if (real && real.normal.y > 0.85) {
        const lp = toLocal(this.ctx.root, real.point);
        if (lp.y > REAL_MIN_SURFACE) {
          const candidate: CandidatePlacement = { itemDefId: def.id, parentId: null, slotIndex: null, pos: { x: lp.x, y: lp.y, z: lp.z }, rot };
          const check = canPlace({ ...base, candidate });
          return { candidate, valid: check.ok, hint: check.ok ? null : check.reason, display: { parent: this.ctx.root, pos: lp } };
        }
      }
      const wp = mode.floorPoint();
      const display = wp ? { parent: this.ctx.root, pos: toLocal(this.ctx.root, wp) } : null;
      return { candidate: null, valid: false, hint: 'aim_surface', display };
    }
    const local = toLocal(hostNode, hit.pickedPoint);
    const top = hostDef.surface!.height;
    const candidate: CandidatePlacement = { itemDefId: def.id, parentId: host.id, slotIndex: null, pos: { x: local.x, y: top, z: local.z }, rot };
    const check = canPlace({ ...base, candidate });
    return { candidate, valid: check.ok, hint: check.ok ? null : check.reason, display: { parent: hostNode, pos: new Vector3(local.x, top, local.z) } };
  }

  /**
   * Wreaths and stickers: flat on the real wall or window under the aim,
   * centred on the aim point and facing out of the wall. Only AR knows walls.
   */
  private onWall(
    st: PlacingState,
    mode: ViewMode,
    base: Omit<Parameters<typeof canPlace>[0], 'candidate'>,
  ): { candidate: CandidatePlacement | null; valid: boolean; hint: PlacingHint; display: { parent: TransformNode; pos: Vector3 } | null } {
    this.lastWall = null;
    if (!mode.surfaceHit) return { candidate: null, valid: false, hint: 'wall_ar_only', display: null };
    const real = mode.surfaceHit();
    const lp = real ? toLocal(this.ctx.root, real.point) : null;
    // Away from the floor a slanted reading is still the wall: on plain walls the
    // phone guesses the slant badly, or only knows the side it looks from.
    if (!real || !lp || Math.abs(real.normal.y) > (lp.y > 0.4 ? 0.75 : 0.35)) return { candidate: null, valid: false, hint: 'aim_wall', display: null };
    this.lastWall = { point: real.point, normal: new Vector3(real.normal.x, 0, real.normal.z).normalize() };
    // The wall's normal in the space's frame (the root only turns about y).
    const ry = this.ctx.root.rotation.y;
    const nx = real.normal.x * Math.cos(ry) - real.normal.z * Math.sin(ry);
    const nz = real.normal.x * Math.sin(ry) + real.normal.z * Math.cos(ry);
    const yaw = Math.atan2(nx, nz);
    const c = st.def.collider;
    const h = c.shape === 'box' ? c.size.y : c.height;
    st.wallYaw = yaw;
    const pos = { x: lp.x, y: Math.max(0, lp.y - h / 2), z: lp.z };
    const candidate: CandidatePlacement = { itemDefId: st.def.id, parentId: null, slotIndex: null, pos, rot: quatFromYaw(yaw) };
    const check = canPlace({ ...base, candidate });
    return { candidate, valid: check.ok, hint: check.ok ? null : check.reason, display: { parent: this.ctx.root, pos: new Vector3(pos.x, pos.y, pos.z) } };
  }

  /**
   * Ornaments: the free spot on any tree closest to the aim line wins, as long
   * as it is within a hand's width and on the side facing the player. Aiming
   * roughly at the tree is enough.
   */
  private magnetHang(
    st: PlacingState,
    ray: Ray,
    base: Omit<Parameters<typeof canPlace>[0], 'candidate'>,
    rot: ReturnType<typeof quatFromYaw>,
  ): { candidate: CandidatePlacement | null; valid: boolean; hint: PlacingHint; display: { parent: TransformNode; pos: Vector3 } | null } {
    const placements = this.ctx.placements();
    const wrap = isWrapItem(st.def);
    if (!wrap) {
      const free = this.hangOnCrown(st, ray, base);
      if (free) return free;
    }
    type Best = { host: Placement; slot: number; d: number; node: TransformNode };
    let best: Best | null = null;
    let anyTree = false;
    let anyFree = false;
    for (const host of placements) {
      if (host.status !== 'placed' || host.id === st.moving?.id) continue;
      const hd = this.ctx.defs(host.itemDefId);
      if (!hd?.hangSlots?.length) continue;
      const node = this.ctx.renderer.nodeOf(host.id);
      if (!node) continue;
      anyTree = true;
      const used = new Set(
        placements.filter((x) => x.parentId === host.id && x.status === 'placed' && x.id !== st.moving?.id).map((x) => x.slotIndex),
      );
      const wm = node.computeWorldMatrix(true);
      const centre = Vector3.TransformCoordinates(Vector3.Zero(), wm);
      if (wrap) {
        // A spiral garland goes round the whole tree: aiming anywhere at it is enough.
        const slot = hd.hangSlots.findIndex((s, i) => isWrapSlot(s) && !used.has(i));
        if (slot < 0) continue;
        anyFree = true;
        const height = hd.hangSlots.reduce((m, s) => Math.max(m, s.y), 1);
        const mid = Vector3.TransformCoordinates(new Vector3(0, height / 2, 0), wm);
        const v = mid.subtract(ray.origin);
        const along = Vector3.Dot(v, ray.direction);
        if (along <= 0) continue;
        const d = v.subtract(ray.direction.scale(along)).length();
        if (d < height * 0.6 && (!best || d < best.d)) best = { host, slot, d, node };
        continue;
      }
      hd.hangSlots.forEach((s, i) => {
        if (used.has(i) || isWrapSlot(s)) return;
        anyFree = true;
        const wp = Vector3.TransformCoordinates(new Vector3(s.x, s.y, s.z), wm);
        // Spots on the far side of the tree are hidden behind it.
        const out = wp.subtract(new Vector3(centre.x, wp.y, centre.z));
        const toCam = ray.origin.subtract(wp);
        if (out.lengthSquared() > 1e-4 && Vector3.Dot(out, toCam) < 0) return;
        const v = wp.subtract(ray.origin);
        const along = Vector3.Dot(v, ray.direction);
        if (along <= 0) return;
        const d = v.subtract(ray.direction.scale(along)).length();
        if (d < MAGNET_M && (!best || d < best.d)) best = { host, slot: i, d, node };
      });
    }
    const found = best as Best | null;
    if (!found) return { candidate: null, valid: false, hint: anyTree && !anyFree ? 'no_free_slot' : 'aim_tree', display: null };
    const s = this.ctx.defs(found.host.itemDefId)!.hangSlots![found.slot]!;
    const key = `${found.host.id}:${found.slot}`;
    if (key !== this.lastSlot) {
      this.lastSlot = key;
      this.onSnap?.();
    }
    // Face away from the trunk, so flat ornaments and garlands show their front.
    const outward = s.x * s.x + s.z * s.z > 1e-8 ? Math.atan2(s.x, s.z) : 0;
    st.hangYaw = outward;
    const candidate: CandidatePlacement = { itemDefId: st.def.id, parentId: found.host.id, slotIndex: found.slot, pos: { ...s }, rot: quatFromYaw(outward) };
    const check = canPlace({ ...base, candidate });
    return { candidate, valid: check.ok, hint: check.ok ? null : check.reason, display: { parent: found.node, pos: new Vector3(s.x, s.y, s.z) } };
  }

  /**
   * Ornaments on a tree with a crown cone go exactly where the aim meets the
   * crown, not to a fixed slot. Near the very top (above where ornaments hang)
   * the star slot still pulls. Null: the aim misses every crown.
   */
  private hangOnCrown(
    st: PlacingState,
    ray: Ray,
    base: Omit<Parameters<typeof canPlace>[0], 'candidate'>,
  ): { candidate: CandidatePlacement | null; valid: boolean; hint: PlacingHint; display: { parent: TransformNode; pos: Vector3 } | null } | null {
    let best: { host: Placement; node: TransformNode; local: Vector3; dist: number } | null = null;
    for (const host of this.ctx.placements()) {
      if (host.status !== 'placed' || host.id === st.moving?.id) continue;
      const cone = this.ctx.defs(host.itemDefId)?.hangCone;
      const node = cone ? this.ctx.renderer.nodeOf(host.id) : undefined;
      if (!cone || !node) continue;
      const inv = node.computeWorldMatrix(true).clone().invert();
      const o = Vector3.TransformCoordinates(ray.origin, inv);
      const d = Vector3.TransformNormal(ray.direction, inv).normalize();
      const hit = rayHitsCone(cone, o, d);
      if (!hit) continue;
      const local = new Vector3(hit.x, hit.y, hit.z);
      const dist = Vector3.Distance(o, local);
      if (!best || dist < best.dist) best = { host, node, local, dist };
    }
    if (!best) return null;
    const { host, node, local } = best;
    if (host.id !== this.lastSlot) {
      this.lastSlot = host.id;
      this.onSnap?.();
    }
    // Face away from the trunk, so flat ornaments show their front.
    const outward = Math.atan2(local.x, local.z);
    st.hangYaw = outward;
    const pos = { x: round3(local.x), y: round3(local.y), z: round3(local.z) };
    const candidate: CandidatePlacement = { itemDefId: st.def.id, parentId: host.id, slotIndex: null, pos, rot: quatFromYaw(outward) };
    const check = canPlace({ ...base, candidate });
    return { candidate, valid: check.ok, hint: check.ok ? null : check.reason, display: { parent: node, pos: local } };
  }

  /** Walks up from the picked item to the nearest one that can host `def`. */
  private findHost(pickedId: string | null, def: ItemDef): string | null {
    const byId = new Map(this.ctx.placements().map((p) => [p.id, p] as const));
    let cur = pickedId ? byId.get(pickedId) : undefined;
    for (let i = 0; cur && i < 8; i++) {
      const d = this.ctx.defs(cur.itemDefId);
      if (d && cur.id !== this.placing?.moving?.id) {
        if (def.placement === 'hang' && d.hangSlots?.length) return cur.id;
        if (def.placement === 'surface' && d.surface) return cur.id;
      }
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return null;
  }
}

function yawOf(p: Placement): number {
  const [, y, , w] = p.rot;
  return 2 * Math.atan2(y, w);
}

function toLocal(node: TransformNode, world: Vector3): Vector3 {
  const inv = new Matrix();
  node.computeWorldMatrix(true).invertToRef(inv);
  return Vector3.TransformCoordinates(world, inv);
}

/** Millimetres are plenty, and the server gets a short number. */
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** How far an item standing on the floor reaches sideways from its origin (metres). */
function footprintRadius(def: ItemDef): number {
  const c = def.collider;
  const r = c.shape === 'cylinder' ? c.radius : Math.hypot(c.size.x, c.size.z) / 2;
  return Math.min(0.5, Math.max(0.1, r));
}
