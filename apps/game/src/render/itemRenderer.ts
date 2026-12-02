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
import { yawFromQuat, type DefLookup, type ItemDef, type Placement } from '@vw/shared';
import { buildRecipe, makeMaterialFactory } from './recipes';

export interface PickInfo {
  placementId: string;
}

/**
 * Keeps the Babylon scene in sync with the list of placements.
 * Every placement gets a TransformNode; children (ornaments, items on a table)
 * are parented to their parent's node, so moving a table moves what is on it.
 * Identical items share one source mesh and are drawn as instances.
 */
export class ItemRenderer {
  private readonly mat;
  private readonly bases = new Map<string, Mesh>();
  private readonly loading = new Map<string, Promise<void>>();
  private lastPlacements: readonly Placement[] = [];
  private readonly shadows = new Map<string, Mesh>();
  private readonly nodes = new Map<string, TransformNode>();
  private readonly blinking: { mat: StandardMaterial; base: Color3; speed: number }[] = [];
  private readonly ghostValid: StandardMaterial;
  private readonly ghostInvalid: StandardMaterial;
  private readonly selectionRing: Mesh;
  private readonly blobShadows = new Set<AbstractMesh>();
  private blobsVisible = true;
  private realWorld = false;
  /** Called for every new item instance (used to add shadow casters). */
  onInstance: ((mesh: AbstractMesh) => void) | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly root: TransformNode,
    private readonly defs: DefLookup,
  ) {
    this.mat = makeMaterialFactory(scene);
    this.ghostValid = ghostMaterial(scene, '#3ddc84');
    this.ghostInvalid = ghostMaterial(scene, '#ff4d4f');

    this.selectionRing = CreateTorus('selection', { diameter: 1, thickness: 0.025, tessellation: 40 }, scene);
    const ringMat = new StandardMaterial('selection-mat', scene);
    ringMat.emissiveColor = Color3.FromHexString('#4da3ff');
    ringMat.disableLighting = true;
    this.selectionRing.material = ringMat;
    this.selectionRing.isPickable = false;
    this.selectionRing.setEnabled(false);

    let t = 0;
    scene.onBeforeRenderObservable.add(() => {
      t += scene.getEngine().getDeltaTime() / 1000;
      for (const b of this.blinking) {
        const k = 0.55 + 0.45 * Math.sin(t * b.speed);
        b.mat.emissiveColor.copyFromFloats(b.base.r * k, b.base.g * k, b.base.b * k);
      }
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
   */
  ensure(def: ItemDef): Promise<void> {
    if (this.isReady(def)) return Promise.resolve();
    let p = this.loading.get(def.id);
    if (!p) {
      p = import('./glb')
        .then((m) => m.loadGlbModel(def, this.scene))
        .catch((e) => {
          console.warn('model failed, using a box', def.id, e);
          return buildRecipe({ ...def, visual: { kind: 'procedural', recipe: 'unknown' } }, this.scene, this.mat);
        })
        .then((mesh) => {
          this.register(def, mesh);
        });
      this.loading.set(def.id, p);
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
        if (m instanceof StandardMaterial && !m.emissiveColor.equals(Color3.Black()) && !this.blinking.some((b) => b.mat === m)) {
          this.blinking.push({ mat: m, base: m.emissiveColor.clone(), speed });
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
        if (def.placement === 'floor') {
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
      const parentNode = p.parentId ? this.nodes.get(p.parentId) : undefined;
      node.parent = parentNode ?? this.root;
      const local = this.localPosition(p, byId);
      node.position.set(local.x, local.y, local.z);
      node.rotation.set(0, yawFromQuat(p.rot), 0);
      node.scaling.setAll(p.scale);
    }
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
