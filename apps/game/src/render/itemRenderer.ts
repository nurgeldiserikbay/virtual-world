import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { MultiMaterial } from '@babylonjs/core/Materials/multiMaterial';
import type { Material } from '@babylonjs/core/Materials/material';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import '@babylonjs/core/Meshes/instancedMesh';
import type { Scene } from '@babylonjs/core/scene';
import {
  isWrapItem,
  magicStateOf,
  ornamentScale,
  resolveRopePoints,
  ropeProblem,
  ropeSpec,
  worldShape,
  worldTransform,
  yawFromQuat,
  type DefLookup,
  type ItemDef,
  type Placement,
  type RopeState,
} from '@vw/shared';
import { buildRecipe, makeMaterialFactory } from './recipes';
import { RopeView, type RopeCollider } from './rope';
import { magicSpecOf, type MagicFx, type MagicHandle } from './magic';
import { LoadQueue } from './loadQueue';

export interface PickInfo {
  placementId: string;
}

/**
 * What all renderers of one scene share: the player's own tree and every
 * other player's tree nearby. A model (and its materials) is loaded once and
 * drawn as instances everywhere; eight trees with the same baubles cost one
 * copy of each, not eight. Nothing here is ever disposed: renderers are pooled.
 */
interface SharedModels {
  mat: ReturnType<typeof makeMaterialFactory>;
  bases: Map<string, Mesh>;
  loading: Map<string, Promise<void>>;
  shadows: Map<string, Mesh>;
  blinking: { mat: { emissiveColor: Color3 }; base: Color3; speed: number }[];
  realWorld: boolean;
}

const sharedByScene = new WeakMap<Scene, SharedModels>();
/** Uploaded models are downloaded and parsed at most two at a time. */
const modelQueue = new LoadQueue(2);

function sharedModels(scene: Scene): SharedModels {
  let s = sharedByScene.get(scene);
  if (!s) {
    const shared: SharedModels = { mat: makeMaterialFactory(scene), bases: new Map(), loading: new Map(), shadows: new Map(), blinking: [], realWorld: false };
    // Blinking lights live on shared materials: animated once for the whole scene.
    let t = 0;
    scene.onBeforeRenderObservable.add(() => {
      t += scene.getEngine().getDeltaTime() / 1000;
      for (const b of shared.blinking) {
        const k = 0.55 + 0.45 * Math.sin(t * b.speed);
        b.mat.emissiveColor.copyFromFloats(b.base.r * k, b.base.g * k, b.base.b * k);
      }
    });
    sharedByScene.set(scene, shared);
    s = shared;
  }
  return s;
}

/** How many models are loaded for this scene (for tests and diagnostics). */
export function loadedModelCount(scene: Scene): number {
  return sharedByScene.get(scene)?.bases.size ?? 0;
}

/**
 * Keeps the Babylon scene in sync with the list of placements.
 * Every placement gets a TransformNode; children (ornaments, items on a table)
 * are parented to their parent's node, so moving a table moves what is on it.
 * Identical items share one source mesh and are drawn as instances.
 */
export class ItemRenderer {
  private readonly shared: SharedModels;
  private readonly mat;
  private readonly bases: Map<string, Mesh>;
  private readonly loading: Map<string, Promise<void>>;
  private lastPlacements: readonly Placement[] = [];
  private readonly shadows: Map<string, Mesh>;
  private readonly nodes = new Map<string, TransformNode>();
  private readonly blinking: SharedModels['blinking'];
  private readonly ghostValid: StandardMaterial;
  private readonly ghostInvalid: StandardMaterial;
  private readonly selectionRing: Mesh;
  private readonly blobShadows = new Set<AbstractMesh>();
  private blobsVisible = true;
  private realWorld = false;
  /** Hung garlands: their view and the state it was built from. */
  private readonly ropes = new Map<string, { view: RopeView; key: string }>();
  /** A garland being re-hung is hidden while its new points are chosen. */
  private hiddenRope: string | null = null;
  private colliderKey = '';
  /** Draws magic effects (snowfall, fairies…) for items that have them. */
  magic: MagicFx | null = null;
  private readonly magicFx = new Map<string, { handle: MagicHandle; key: string; node: TransformNode }>();
  /** Called for every new item instance (used to add shadow casters). */
  onInstance: ((mesh: AbstractMesh) => void) | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly root: TransformNode,
    private readonly defs: DefLookup,
  ) {
    this.shared = sharedModels(scene);
    this.mat = this.shared.mat;
    this.bases = this.shared.bases;
    this.loading = this.shared.loading;
    this.shadows = this.shared.shadows;
    this.blinking = this.shared.blinking;
    this.ghostValid = ghostMaterial(scene, '#3ddc84');
    this.ghostInvalid = ghostMaterial(scene, '#ff4d4f');

    this.selectionRing = CreateTorus('selection', { diameter: 1, thickness: 0.025, tessellation: 40 }, scene);
    const ringMat = new StandardMaterial('selection-mat', scene);
    ringMat.emissiveColor = Color3.FromHexString('#4da3ff');
    ringMat.disableLighting = true;
    this.selectionRing.material = ringMat;
    this.selectionRing.isPickable = false;
    this.selectionRing.setEnabled(false);

    scene.onBeforeRenderObservable.add(() => {
      if (!this.ropes.size) return;
      const dt = Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
      for (const r of this.ropes.values()) r.view.update(dt);
    });
  }

  /** True when the item's model is ready to draw. */
  isReady(def: ItemDef): boolean {
    return def.visual.kind !== 'glb' || this.bases.has(def.id);
  }

  /**
   * Makes sure the model is loaded. Procedural models are built at once;
   * GLB models are downloaded once and shared by all copies. A model that
   * fails to load is replaced by a grey box so the scene stays consistent.
   * `urgent`: the player waits for this one, it goes before the rest.
   */
  ensure(def: ItemDef, urgent = false): Promise<void> {
    if (this.isReady(def)) return Promise.resolve();
    let p = this.loading.get(def.id);
    if (p && urgent) modelQueue.hurry(def.id);
    if (!p) {
      p = modelQueue
        .run(def.id, async () => (await import('./glb')).loadGlbModel(def, this.scene))
        .catch((e) => {
          console.warn('model failed, using a box', def.id, e);
          return buildRecipe({ ...def, visual: { kind: 'procedural', recipe: 'unknown' } }, this.scene, this.mat);
        })
        .then((mesh) => {
          this.register(def, mesh);
        });
      this.loading.set(def.id, p);
      if (urgent) modelQueue.hurry(def.id);
    }
    return p;
  }

  private base(def: ItemDef): Mesh {
    let mesh = this.bases.get(def.id);
    if (!mesh) {
      if (def.visual.kind === 'glb') throw new Error(`${def.id} is not loaded yet`);
      mesh = this.register(def, buildRecipe(def, this.scene, this.mat));
    }
    return mesh;
  }

  private register(def: ItemDef, mesh: Mesh): Mesh {
    // The source stays hidden; only its instances are drawn.
    mesh.isVisible = false;
    mesh.isPickable = false;
    this.bases.set(def.id, mesh);
    const blink = def.components?.light?.blink;
    if (blink && blink !== 'none') {
      const speed = blink === 'fast' ? 6 : 2.2;
      for (const m of materialsOf(mesh.material)) {
        const e = (m as unknown as { emissiveColor?: Color3 }).emissiveColor;
        if (e && !e.equals(Color3.Black()) && !this.blinking.some((b) => b.mat === (m as unknown))) {
          this.blinking.push({ mat: m as unknown as { emissiveColor: Color3 }, base: e.clone(), speed });
        }
      }
    }
    return mesh;
  }

  private shadow(def: ItemDef): Mesh {
    let mesh = this.shadows.get(def.id);
    if (!mesh) {
      const c = def.collider;
      const r = c.shape === 'cylinder' ? Math.max(c.radius * 1.6, 0.2) : Math.hypot(c.size.x, c.size.z) * 0.6;
      mesh = CreateDisc(`shadow-${def.id}`, { radius: r, tessellation: 24 }, this.scene);
      mesh.rotation.x = Math.PI / 2;
      mesh.bakeCurrentTransformIntoVertices();
      const m = new StandardMaterial(`shadow-mat-${def.id}`, this.scene);
      m.diffuseColor = Color3.Black();
      m.emissiveColor = Color3.FromHexString('#1d2347');
      m.specularColor = Color3.Black();
      m.alpha = this.realWorld ? 0.42 : 0.22;
      m.disableLighting = true;
      mesh.material = m;
      mesh.isVisible = false;
      mesh.isPickable = false;
      this.shadows.set(def.id, mesh);
    }
    return mesh;
  }

  /** Brings the scene in line with the given placements. */
  sync(placements: readonly Placement[]): void {
    this.lastPlacements = placements;
    const placed = placements.filter((p) => p.status === 'placed');
    const alive = new Set(placed.map((p) => p.id));
    this.syncRopes(placed);
    for (const [id, node] of this.nodes) {
      if (!alive.has(id)) {
        node.dispose(false, false);
        this.nodes.delete(id);
      }
    }
    // Parents first so children can attach to them.
    const byId = new Map(placed.map((p) => [p.id, p] as const));
    const depth = (p: Placement): number => {
      let d = 0;
      let cur = p.parentId;
      while (cur && d < 8) {
        d++;
        cur = byId.get(cur)?.parentId ?? null;
      }
      return d;
    };
    for (const p of [...placed].sort((a, b) => depth(a) - depth(b))) {
      const def = this.defs(p.itemDefId);
      if (!def) continue;
      if (ropeSpec(def)) {
        // Drawn by its RopeView; the node only marks it for selection.
        let node = this.nodes.get(p.id);
        if (!node) {
          node = new TransformNode(`node-${p.id}`, this.scene);
          this.nodes.set(p.id, node);
        }
        node.parent = this.root;
        node.position.set(p.pos.x, 0, p.pos.z);
        continue;
      }
      if (!this.isReady(def)) {
        // Draw it once the model has arrived (children wait for their parent).
        void this.ensure(def).then(() => this.sync(this.lastPlacements));
        continue;
      }
      if (p.parentId && !this.nodes.has(p.parentId)) continue;
      let node = this.nodes.get(p.id);
      if (!node) {
        node = new TransformNode(`node-${p.id}`, this.scene);
        const inst = this.base(def).createInstance(`inst-${p.id}`);
        inst.parent = node;
        inst.isPickable = true;
        inst.metadata = { placementId: p.id } satisfies PickInfo;
        this.onInstance?.(inst);
        if (def.placement === 'floor' && !magicSpecOf(def)) {
          const sh = this.shadow(def).createInstance(`shadow-${p.id}`);
          sh.parent = node;
          sh.position.y = 0.003;
          sh.isPickable = false;
          sh.setEnabled(this.blobsVisible);
          this.blobShadows.add(sh);
          sh.onDisposeObservable.add(() => this.blobShadows.delete(sh));
        }
        this.nodes.set(p.id, node);
      }
      this.syncMagic(p, def, node);
      const parentNode = p.parentId ? this.nodes.get(p.parentId) : undefined;
      node.parent = parentNode ?? this.root;
      const local = this.localPosition(p, byId);
      node.position.set(local.x, local.y, local.z);
      node.rotation.set(0, yawFromQuat(p.rot), 0);
      node.scaling.setAll(p.scale);
      // On real walls and tables: only where the real room is seen (AR, the owner's photos).
      const onReal = !p.parentId && (def.placement === 'wall' || (def.placement === 'surface' && p.pos.y > 0.05));
      node.setEnabled(!onReal || this.realWorld);
      // On a tree of another size: spirals stretch to its shape, toys shrink on small trees.
      const host = p.parentId ? byId.get(p.parentId) : undefined;
      const tree = host && def.placement === 'hang' ? treeShape(this.defs(host.itemDefId)) : null;
      if (tree) {
        if (isWrapItem(def)) node.scaling.set(tree.r / 0.8, tree.h / 2.2, tree.r / 0.8);
        else node.scaling.setAll(p.scale * ornamentScale(tree.h));
      }
    }
  }

  /** Effects follow the placement's own colour and size; re-made when the player changes them. */
  private syncMagic(p: Placement, def: ItemDef, node: TransformNode): void {
    const spec = magicSpecOf(def);
    if (!spec || !this.magic) return;
    const own = magicStateOf(def, p.state)?.magic ?? {};
    const key = `${own.color ?? ''}|${own.size ?? ''}`;
    const had = this.magicFx.get(p.id);
    if (had && had.key === key && had.node === node) return;
    had?.handle.dispose();
    const k = own.size ?? 1;
    const handle = this.magic.attach(
      node,
      { ...spec, color: own.color ?? spec.color, radius: spec.radius !== undefined ? spec.radius * k : undefined, height: spec.height !== undefined ? spec.height * (0.6 + 0.4 * k) : undefined, scale: k },
      p.id,
    );
    this.magicFx.set(p.id, { handle, key, node });
    node.onDisposeObservable.addOnce(() => {
      if (this.magicFx.get(p.id)?.node === node) this.magicFx.delete(p.id);
    });
  }

  private localPosition(p: Placement, byId: Map<string, Placement>): Vector3 {
    if (p.parentId && p.slotIndex !== null) {
      const parent = byId.get(p.parentId);
      const slot = parent ? this.defs(parent.itemDefId)?.hangSlots?.[p.slotIndex] : undefined;
      if (slot) return new Vector3(slot.x, slot.y, slot.z);
    }
    return new Vector3(p.pos.x, p.pos.y, p.pos.z);
  }

  /**
   * Soft round shadows under floor items. Used in AR and camera modes, where
   * there is no ground to receive real shadows.
   */
  /** Over a camera picture, darker contact shadows make items stand on the real floor. */
  setRealWorld(real: boolean): void {
    this.realWorld = real;
    if (this.lastPlacements) this.sync(this.lastPlacements);
    // Shared by all renderers: restyled once per change.
    if (this.shared.realWorld === real && this.shadows.size) return;
    this.shared.realWorld = real;
    for (const mesh of this.shadows.values()) {
      const m = mesh.material as StandardMaterial | null;
      if (!m) continue;
      m.alpha = real ? 0.42 : 0.22;
      m.emissiveColor = Color3.FromHexString(real ? '#0d0d14' : '#1d2347');
    }
  }

  setBlobShadows(visible: boolean): void {
    this.blobsVisible = visible;
    for (const s of this.blobShadows) s.setEnabled(visible);
  }

  nodeOf(id: string): TransformNode | undefined {
    return this.nodes.get(id);
  }

  /** A translucent copy of the item used while choosing where to put it. */
  createGhost(def: ItemDef): Mesh {
    const ghost = this.base(def).clone(`ghost-${def.id}`, null, true, false)!;
    ghost.isVisible = true;
    ghost.isPickable = false;
    ghost.material = this.ghostValid;
    ghost.renderingGroupId = 1;
    // Magic shows itself while its spot is chosen: the player sees what they buy.
    const spec = magicSpecOf(def);
    if (spec) this.magic?.attach(ghost, spec, `ghost-${def.id}`);
    return ghost;
  }

  setGhostValid(ghost: AbstractMesh, valid: boolean): void {
    ghost.material = valid ? this.ghostValid : this.ghostInvalid;
  }

  /** Shows a ring around the selected item, or hides it. */
  select(id: string | null, def?: ItemDef): void {
    const node = id ? this.nodes.get(id) : undefined;
    if (!node || !def) {
      this.selectionRing.setEnabled(false);
      this.selectionRing.parent = null;
      return;
    }
    const c = def.collider;
    const r = c.shape === 'cylinder' ? c.radius : Math.hypot(c.size.x, c.size.z) / 2;
    this.selectionRing.parent = node;
    this.selectionRing.position.set(0, 0.02, 0);
    this.selectionRing.scaling.setAll(Math.max(r * 2 + 0.15, 0.2));
    this.selectionRing.setEnabled(true);
  }

  /** What garlands rest on: trees by their tiers, other items by their colliders. */
  colliders(placements: readonly Placement[] = this.lastPlacements): RopeCollider[] {
    const placed = placements.filter((p) => p.status === 'placed');
    const byId = new Map(placed.map((p) => [p.id, p] as const));
    const out: RopeCollider[] = [];
    for (const p of placed) {
      const def = this.defs(p.itemDefId);
      if (!def || def.placement === 'hang' || ropeSpec(def)) continue;
      const t = worldTransform(p, byId, this.defs);
      if (!t) continue;
      const tree = treeShape(def);
      if (tree) out.push({ kind: 'tree', cx: t.pos.x, cz: t.pos.z, y0: t.pos.y, h: tree.h, r: tree.r });
      else out.push(worldShape(def, t));
    }
    return out;
  }

  /** Hides a garland (while it is being re-hung), or shows them all again. */
  hideRope(id: string | null): void {
    this.hiddenRope = id;
    for (const [rid, r] of this.ropes) r.view.setVisible(rid !== id);
  }

  private syncRopes(placed: Placement[]): void {
    const colliders = this.colliders(placed);
    const ckey = JSON.stringify(colliders);
    const collidersChanged = ckey !== this.colliderKey;
    this.colliderKey = ckey;
    const alive = new Set<string>();
    const byId = new Map(placed.map((p) => [p.id, p] as const));
    const placeOf = (id: string) => {
      const host = byId.get(id);
      return host ? worldTransform(host, byId, this.defs) : null;
    };
    for (const p of placed) {
      const def = this.defs(p.itemDefId);
      const spec = ropeSpec(def);
      if (!def || !spec || ropeProblem(def, p.state ?? null, 1e6)) continue;
      alive.add(p.id);
      // Points pinned on an item follow it when it moves.
      const s = { ...(p.state as unknown as RopeState) };
      s.points = resolveRopePoints(s, placeOf);
      const key = JSON.stringify(s);
      let r = this.ropes.get(p.id);
      if (!r) {
        const blink = def.components?.light?.blink ?? 'none';
        r = { view: new RopeView(this.scene, this.root, spec, colliders, p.id, blink), key: '' };
        this.ropes.set(p.id, r);
      }
      if (r.key !== key) {
        r.key = key;
        r.view.setLayout(ropeLayout(s));
      }
      if (collidersChanged) {
        r.view.sim.colliders = colliders;
        r.view.sim.wake();
      }
      r.view.setVisible(p.id !== this.hiddenRope);
    }
    for (const [id, r] of this.ropes) {
      if (!alive.has(id)) {
        r.view.dispose();
        this.ropes.delete(id);
      }
    }
  }

  /** Placement id of a picked mesh, if it is an item. */
  static placementIdOf(mesh: AbstractMesh | null | undefined): string | null {
    const info = mesh?.metadata as PickInfo | undefined;
    return info?.placementId ?? null;
  }
}

function materialsOf(m: Material | null): Material[] {
  if (!m) return [];
  if (m instanceof MultiMaterial) return m.subMaterials.filter((s): s is Material => !!s);
  return [m];
}

function ghostMaterial(scene: Scene, hex: string): StandardMaterial {
  const m = new StandardMaterial(`ghost-${hex}`, scene);
  const c = Color3.FromHexString(hex);
  m.diffuseColor = c;
  m.emissiveColor = c.scale(0.45);
  m.alpha = 0.55;
  m.specularColor = Color3.Black();
  m.backFaceCulling = false;
  return m;
}

/** Points, sag and the hanging end of a stored garland. */
export function ropeLayout(s: RopeState): { points: RopeState['points']; slack: number[]; tail: number } {
  let used = 0;
  for (let i = 1; i < s.points.length; i++) {
    const a = s.points[i - 1]!;
    const b = s.points[i]!;
    used += Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) * (1 + (s.slack[i - 1] ?? 0));
  }
  return { points: s.points, slack: s.slack, tail: s.tail === false ? 0 : Math.max(0, s.length - used) };
}

/** Height and crown radius of a tree item (old cartoon tree: 2.2 × 0.8), or null. */
export function treeShape(def: ItemDef | undefined): { h: number; r: number } | null {
  if (!def || def.visual.kind !== 'procedural') return null;
  if (def.visual.recipe === 'tree') return { h: 2.2, r: 0.8 };
  if (def.visual.recipe !== 'fir') return null;
  return { h: def.visual.params?.height ?? 2.2, r: def.visual.params?.radius ?? 0.8 };
}
