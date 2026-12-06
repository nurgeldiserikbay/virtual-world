import type { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { distanceMeters, type Anchor, type DefLookup, type GeoSample, type Placement } from '@vw/shared';
import { ItemRenderer } from './render/itemRenderer';
import { RemoteRepo } from './data/remoteRepo';
import { computeRootTransform, NO_MANUAL, playerOffset } from './geo/alignment';

/** How far around the player other people's public trees are drawn. */
const RADIUS_M = 250;
/** Moved this far since the last look: look again. */
const RELOAD_AFTER_M = 60;

interface Tree {
  root: TransformNode;
  renderer: ItemRenderer;
  anchor: Anchor;
  title: string;
  ownerName: string;
}

export interface CameraPose {
  camYaw: number;
  headingDeg: number;
  /** Camera position in the session frame. */
  cam: { x: number; z: number };
  /** A spot a couple of metres in front of the player (for a tree they stand on). */
  ahead: { x: number; z: number };
  floorY: number;
}

/**
 * Public trees of other players around the one standing here: in AR each is
 * drawn on its own GPS spot, read-only, next to the player's own space.
 */
export class NearbyTrees {
  private readonly trees = new Map<string, Tree>();
  /** Renderers are kept for reuse: each holds its loaded models. */
  private readonly pool: { root: TransformNode; renderer: ItemRenderer }[] = [];
  private lookedAt: GeoSample | null = null;
  private loading = false;
  private gen = 0;
  private realWorld = false;
  /** New trees arrived (to place them and tell the player). */
  onLoaded: ((found: { title: string; ownerName: string; distanceM: number }[]) => void) | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly defs: DefLookup,
    private readonly onInstance: (mesh: AbstractMesh) => void,
  ) {}

  get count(): number {
    return this.trees.size;
  }

  /** Looks for trees around the fix (again only after the player has walked a bit). */
  async refresh(fix: GeoSample | null, excludeSpaceId: string | null): Promise<void> {
    if (!fix || this.loading) return;
    if (this.lookedAt && distanceMeters(this.lookedAt, fix) < RELOAD_AFTER_M) return;
    this.loading = true;
    const gen = this.gen;
    try {
      const spaces = await RemoteRepo.nearbyTrees(fix.lat, fix.lng, RADIUS_M);
      if (gen !== this.gen) return;
      this.lookedAt = fix;
      const keep = spaces.filter((s) => s.id !== excludeSpaceId && s.anchor && s.placements.length);
      const found: { title: string; ownerName: string; distanceM: number }[] = [];
      for (const [id, tree] of this.trees) {
        if (!keep.some((s) => s.id === id)) this.release(id, tree);
      }
      for (const s of keep) {
        const tree = this.trees.get(s.id) ?? this.take(s.id, s.anchor!, s.title, s.ownerName);
        tree.anchor = s.anchor!;
        tree.renderer.sync(s.placements as Placement[]);
        found.push({ title: s.title, ownerName: s.ownerName, distanceM: s.distanceM });
      }
      this.onLoaded?.(found);
    } catch {
      // No server or no network: the player's own space still works.
    } finally {
      this.loading = false;
    }
  }

  /** Puts every tree on its GPS spot as seen from where the camera is now. */
  place(pose: CameraPose, fix: GeoSample | null): void {
    for (const tree of this.trees.values()) {
      const off = playerOffset(tree.anchor, fix);
      // Standing on the tree's spot (within GPS error): it goes a little ahead, not into the player.
      const camPos = off.x === 0 && off.z === 0 ? pose.ahead : pose.cam;
      const tr = computeRootTransform({
        camYaw: pose.camYaw,
        headingDeg: pose.headingDeg,
        camPos,
        playerEnu: off,
        floorY: pose.floorY,
        manual: NO_MANUAL,
      });
      tree.root.position.set(tr.x, tr.y, tr.z);
      tree.root.rotation.set(0, tr.rotY, 0);
      tree.root.setEnabled(true);
    }
  }

  /** AR finds the floor only after a moment: the trees follow it until then. */
  setFloor(y: number): void {
    for (const t of this.trees.values()) t.root.position.y = y;
  }

  setRealWorld(real: boolean): void {
    this.realWorld = real;
    for (const t of this.trees.values()) t.renderer.setRealWorld(real);
  }

  /** Leaving the camera: nothing of other players' trees stays in the scene. */
  clear(): void {
    this.gen++;
    this.lookedAt = null;
    for (const [id, tree] of this.trees) this.release(id, tree);
  }

  private take(id: string, anchor: Anchor, title: string, ownerName: string): Tree {
    let slot = this.pool.pop();
    if (!slot) {
      const root = new TransformNode(`nearby-${this.trees.size}`, this.scene);
      const renderer = new ItemRenderer(this.scene, root, this.defs);
      renderer.onInstance = (mesh) => {
        // Look, don't touch: other people's items can't be picked.
        mesh.isPickable = false;
        this.onInstance(mesh);
      };
      slot = { root, renderer };
    }
    slot.renderer.setRealWorld(this.realWorld);
    // Hidden until placed: before that it would stand on the player.
    slot.root.setEnabled(false);
    const tree: Tree = { ...slot, anchor, title, ownerName };
    this.trees.set(id, tree);
    return tree;
  }

  private release(id: string, tree: Tree): void {
    tree.renderer.sync([]);
    tree.root.setEnabled(false);
    this.trees.delete(id);
    this.pool.push({ root: tree.root, renderer: tree.renderer });
  }
}
