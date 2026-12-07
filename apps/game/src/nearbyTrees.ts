import type { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { distanceMeters, type Anchor, type DefLookup, type GeoSample, type Placement } from '@vw/shared';
import { ItemRenderer } from './render/itemRenderer';
import { RemoteRepo } from './data/remoteRepo';
import { computeRootTransform, NO_MANUAL, playerOffset } from './geo/alignment';
import type { CameraFrame } from './modes/types';
import { darkHour, PhotoFinder, warmOpencv } from './room/photoFinder';
import { addCrowdPrint, loadPrints } from './room/printStore';
import type { RootFix } from './room/relocMath';

/** How far around the player other people's public trees are drawn. */
const RADIUS_M = 250;
/** Moved this far since the last look: look again. */
const RELOAD_AFTER_M = 60;
/** A tree this close (by GPS) is looked for in the camera by its place prints. */
const SEEK_WITHIN_M = 60;

interface Tree {
  root: TransformNode;
  renderer: ItemRenderer;
  anchor: Anchor;
  title: string;
  ownerName: string;
  /** Found in the camera by its place prints: stands exactly there, GPS no longer moves it. */
  fix: RootFix | null;
}

/** What the nearby trees need from the camera to find a tree by its prints. */
export interface NearbySeeker {
  /** The AR camera can give pictures now (and nothing else is searching). */
  canSeek(): boolean;
  grabFrame(maxWidth?: number, timeoutMs?: number): Promise<CameraFrame | null>;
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
  /** A tree was found by its place prints and now stands exactly. */
  onFixed: ((tree: { title: string; ownerName: string }) => void) | null = null;
  /** Set by the game: lets nearby trees use the camera. */
  seeker: NearbySeeker | null = null;
  private finder: { id: string; finder: PhotoFinder } | null = null;
  /** Trees already looked for this time in the camera (each is tried once). */
  private readonly tried = new Set<string>();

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
        // The tree was moved to another spot: what was found no longer holds.
        if (tree.fix && (tree.anchor.lat !== s.anchor!.lat || tree.anchor.lng !== s.anchor!.lng)) tree.fix = null;
        tree.anchor = s.anchor!;
        tree.renderer.sync(s.placements as Placement[]);
        found.push({ title: s.title, ownerName: s.ownerName, distanceM: s.distanceM });
      }
      // Trees around and a camera that can look for them: have OpenCV ready before the player gets there.
      if (found.length && this.seeker?.canSeek()) warmOpencv();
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
      if (tree.fix) {
        tree.root.position.set(tree.fix.pos[0], tree.fix.pos[1], tree.fix.pos[2]);
        tree.root.rotation.set(0, tree.fix.yaw, 0);
        tree.root.setEnabled(true);
        continue;
      }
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
    this.seek(fix);
  }

  /** AR finds the floor only after a moment: the trees follow it until then. */
  setFloor(y: number): void {
    for (const t of this.trees.values()) if (!t.fix) t.root.position.y = y;
  }

  /**
   * The nearest tree within reach that has place prints is looked for in the
   * camera, quietly, one at a time: once found it stands exactly where its
   * owner put it, and what this phone saw is added to its prints.
   */
  private seek(here: GeoSample | null): void {
    // A search that ended without an answer (gave up, or nothing to look for) frees the camera.
    if (this.finder?.finder.over) this.finder = null;
    if (this.finder || !here || !this.seeker?.canSeek()) return;
    let best: { id: string; tree: Tree; d: number } | null = null;
    for (const [id, tree] of this.trees) {
      if (tree.fix || this.tried.has(id)) continue;
      const d = distanceMeters(tree.anchor, here);
      if (d <= SEEK_WITHIN_M && (!best || d < best.d)) best = { id, tree, d };
    }
    if (!best) return;
    const { id } = best;
    this.tried.add(id);
    const gen = this.gen;
    const seeker = this.seeker;
    const finder = new PhotoFinder({
      grabFrame: (w, ms): Promise<CameraFrame | null> => seeker.grabFrame(w, ms),
      sources: () => loadPrints(id, { dark: darkHour() }),
      found: (fix, print) => {
        if (this.finder?.finder === finder) this.finder = null;
        const tree = this.trees.get(id);
        if (gen !== this.gen || !tree) return;
        tree.fix = fix;
        tree.root.position.set(fix.pos[0], fix.pos[1], fix.pos[2]);
        tree.root.rotation.set(0, fix.yaw, 0);
        tree.root.setEnabled(true);
        this.onFixed?.({ title: tree.title, ownerName: tree.ownerName });
        void addCrowdPrint(id, print);
      },
    });
    this.finder = { id, finder };
    void finder.start().then(() => {
      // Nothing to look for (no prints): let the next tree have a turn.
      if (!finder.running) finder.stop();
    });
  }

  /** Stops looking (own tree search starts, or the camera closes). */
  stopSeeking(): void {
    this.finder?.finder.stop();
    this.finder = null;
  }

  setRealWorld(real: boolean): void {
    this.realWorld = real;
    for (const t of this.trees.values()) t.renderer.setRealWorld(real);
  }

  /** Leaving the camera: nothing of other players' trees stays in the scene. */
  clear(): void {
    this.gen++;
    this.lookedAt = null;
    this.stopSeeking();
    this.tried.clear();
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
    const tree: Tree = { ...slot, anchor, title, ownerName, fix: null };
    this.trees.set(id, tree);
    return tree;
  }

  private release(id: string, tree: Tree): void {
    if (this.finder?.id === id) this.stopSeeking();
    tree.renderer.sync([]);
    tree.root.setEnabled(false);
    this.trees.delete(id);
    this.pool.push({ root: tree.root, renderer: tree.renderer });
  }
}
