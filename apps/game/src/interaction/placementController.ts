import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import '@babylonjs/core/Culling/ray';
import {
  canPlace,
  findNearestFreePosition,
  nearestFreeSlot,
  quatFromYaw,
  type CandidatePlacement,
  type DefLookup,
  type ItemDef,
  type PlaceFailure,
  type Placement,
  type SpaceLimits,
} from '@vw/shared';
import { ItemRenderer } from '../render/itemRenderer';
import type { ViewMode } from '../modes/types';

export type PlacingHint = PlaceFailure | 'aim_floor' | 'aim_tree' | 'aim_surface' | 'no_free_slot' | null;

export interface PlacingState {
  def: ItemDef;
  /** Set when an existing (or stored) item is being moved. */
  moving: Placement | null;
  yaw: number;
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

  constructor(private readonly ctx: ControllerContext) {
    ctx.scene.onBeforeRenderObservable.add(() => this.update());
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
    this.lastHint = 'aim_floor';
    this.lastValid = false;
    this.onChange?.();
  }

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
      st.ghost.rotation.set(0, st.def.placement === 'hang' ? 0 : st.yaw, 0);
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

    if (def.placement === 'floor') {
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
      return { candidate, valid: check.ok, hint: check.ok ? null : check.reason, display: { parent: this.ctx.root, pos } };
    }

    // Ornaments and surface items need a host under the aim.
    const hit = this.ctx.scene.pickWithRay(mode.aimRay(), (m) => ItemRenderer.placementIdOf(m) !== null);
    const hostId = hit?.hit ? this.findHost(ItemRenderer.placementIdOf(hit.pickedMesh), def) : null;
    const hostNode = hostId ? this.ctx.renderer.nodeOf(hostId) : undefined;
    const host = hostId ? placements.find((p) => p.id === hostId) : undefined;
    const hostDef = host ? this.ctx.defs(host.itemDefId) : undefined;
    if (!hit?.pickedPoint || !host || !hostDef || !hostNode) {
      const wp = mode.floorPoint();
      const display = wp ? { parent: this.ctx.root, pos: toLocal(this.ctx.root, wp) } : null;
      return { candidate: null, valid: false, hint: def.placement === 'hang' ? 'aim_tree' : 'aim_surface', display };
    }
    const local = toLocal(hostNode, hit.pickedPoint);

    if (def.placement === 'hang') {
      const slot = nearestFreeSlot(host, hostDef, placements, { x: local.x, y: local.y, z: local.z }, st.moving?.id);
      if (slot === null) return { candidate: null, valid: false, hint: 'no_free_slot', display: { parent: hostNode, pos: local } };
      const s = hostDef.hangSlots![slot]!;
      const candidate: CandidatePlacement = { itemDefId: def.id, parentId: host.id, slotIndex: slot, pos: { ...s }, rot };
      const check = canPlace({ ...base, candidate });
      return { candidate, valid: check.ok, hint: check.ok ? null : check.reason, display: { parent: hostNode, pos: new Vector3(s.x, s.y, s.z) } };
    }

    const top = hostDef.surface!.height;
    const candidate: CandidatePlacement = { itemDefId: def.id, parentId: host.id, slotIndex: null, pos: { x: local.x, y: top, z: local.z }, rot };
    const check = canPlace({ ...base, candidate });
    return { candidate, valid: check.ok, hint: check.ok ? null : check.reason, display: { parent: hostNode, pos: new Vector3(local.x, top, local.z) } };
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
