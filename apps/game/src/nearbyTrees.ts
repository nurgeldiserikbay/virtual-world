import type { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { cellsAround, compose, distanceMeters, invert, relative, type Anchor, type DefLookup, type GeoSample, type Placement, type Pose, type Space } from '@vw/shared';
import { ItemRenderer } from './render/itemRenderer';
import { RemoteRepo } from './data/remoteRepo';
import { computeRootTransform, NO_MANUAL, playerOffset } from './geo/alignment';
import type { CameraFrame } from './modes/types';
import { darkHour, PhotoFinder } from './room/photoFinder';
import { addCrowdPrint, loadPrints, worthSharing, type KindedPrint } from './room/printStore';
import type { RootFix } from './room/relocMath';

/** A trusted link from a tree: where tree `to` stands in this tree's frame (see shared/links.ts). */
export interface TreeLink {
  to: string;
  pose: Pose;
}

type CellTree = Space & { ownerName: string; placements: Placement[]; links?: TreeLink[] };

/** The player's own tree, as the nearby trees need it. */
export interface OwnTree {
  id: string;
  /** Where its frame stands in the scene, when that is known exactly (found or just set up); else null. */
  pose: Pose | null;
  anchor: Anchor | null;
  /** Floor it was set up on, if the owner said. */
  storey: number | null;
}

/** Within this distance of the player's own tree, its floor counts as the player's floor. */
const SAME_BUILDING_M = 40;

/** At most this many trees around are drawn, the nearest. */
const MAX_TREES = 8;
/** Trees around are asked for again this often even when the player stands still (others decorate too). */
const REFRESH_MS = 60_000;
/** A tree this close (by GPS) is looked for in the camera by its place prints. */
const SEEK_WITHIN_M = 60;
/** After a search that didn't find a tree, wait this long before trying it again… */
const RETRY_AFTER_MS = 3 * 60_000;
/** …or less, once the player has moved this far (a new view of the place). */
const RETRY_MOVED_M = 8;
const RETRY_MOVED_AFTER_MS = 30_000;

/** A tree drawn by GPS is moved only when its spot changed by more than this (no jitter). */
const STEADY_M = 1;
const STEADY_RAD = (5 * Math.PI) / 180;
/** How fast a tree glides to a new spot (1/s): about a second to arrive. */
const GLIDE = 4;

interface Spot {
  x: number;
  y: number;
  z: number;
  rotY: number;
}

interface Tree {
  root: TransformNode;
  renderer: ItemRenderer;
  anchor: Anchor;
  title: string;
  ownerName: string;
  /** Found in the camera by its place prints: stands exactly there, GPS no longer moves it. */
  fix: RootFix | null;
  /** How the exact spot was found: by this phone's camera, or through a trusted link to another tree. */
  fixedBy: 'camera' | 'link' | null;
  /** Trusted links of this tree. */
  links: TreeLink[];
  /** Where the tree stands now (null: not drawn). */
  at: Spot | null;
  /** Where it is gliding to. */
  to: Spot | null;
  /** The player was told this tree is right here and needs a look around. */
  hinted: boolean;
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
  /** The cell the player was in at the last look, and when. */
  private lookedCell: string | null = null;
  private lookedAtMs = 0;
  private loading = false;
  private gen = 0;
  private realWorld = false;
  /** New trees arrived (to place them and tell the player). */
  onLoaded: ((found: { title: string; ownerName: string; distanceM: number }[]) => void) | null = null;
  /** A tree was found by its place prints and now stands exactly. */
  onFixed: ((tree: { title: string; ownerName: string }) => void) | null = null;
  /**
   * A tree is right where the player stands (closer than GPS can tell apart):
   * it is not drawn until the camera finds it, so the player is asked to look around.
   */
  onRightHere: ((tree: { title: string; ownerName: string }) => void) | null = null;
  /** Set by the game: the player's own tree (for links and the floor). */
  own: (() => OwnTree | null) | null = null;
  /** Set by the game: sends what this phone saw of two trees at once (signed-in players only). */
  linker: ((a: string, b: string, poseOfBInA: Pose) => void) | null = null;
  /** Links of the player's own tree, from the cell answer. */
  private ownLinks: TreeLink[] = [];
  /** Pairs already sent this session. */
  private readonly linked = new Set<string>();
  /** Set by the game: lets nearby trees use the camera. */
  seeker: NearbySeeker | null = null;
  private finder: { id: string; finder: PhotoFinder } | null = null;
  /** When and where each tree was last looked for in the camera. */
  private readonly tried = new Map<string, { atMs: number; where: GeoSample }>();
  /** Clock, replaceable in tests. */
  now: () => number = () => performance.now();

  constructor(
    private readonly scene: Scene,
    private readonly defs: DefLookup,
    private readonly onInstance: (mesh: AbstractMesh) => void,
  ) {}

  get count(): number {
    return this.trees.size;
  }

  /**
   * Looks for trees around the fix: the player's map cell and the eight
   * around it (GPS may be tens of metres off). Asked again when the player
   * walks into another cell, or every minute anyway. Each cell's answer is
   * the same for everyone there, so the edge keeps it for the next player.
   */
  async refresh(fix: GeoSample | null, excludeSpaceId: string | null): Promise<void> {
    if (!fix || this.loading) return;
    const cells = cellsAround(fix.lat, fix.lng);
    if (this.lookedCell === cells[0] && this.now() - this.lookedAtMs < REFRESH_MS) {
      // Nothing new to ask, but a tree not found yet may be worth another look.
      this.seek(fix);
      return;
    }
    this.loading = true;
    const gen = this.gen;
    try {
      const answers = await Promise.allSettled(cells.map((c) => RemoteRepo.cellTrees(c)));
      if (gen !== this.gen) return;
      const ok = answers.filter((a): a is PromiseFulfilledResult<CellTree[]> => a.status === 'fulfilled');
      if (!ok.length) return;
      this.lookedCell = cells[0]!;
      this.lookedAtMs = this.now();
      // One tree once, even if two cells' answers (cached at different times) both hold it.
      const all = [...new Map(ok.flatMap((a) => a.value).map((s) => [s.id, s] as const)).values()];
      const own = this.own?.() ?? null;
      const mine = own ? all.find((s) => s.id === own.id) : undefined;
      if (mine) this.ownLinks = mine.links ?? [];
      // In the same building as the player's own tree, trees set up on another floor are above or below: not here.
      const floor = own?.storey != null && own.anchor && distanceMeters(own.anchor, fix) < SAME_BUILDING_M ? own.storey : null;
      const keep = all
        .filter((s) => s.id !== excludeSpaceId && s.anchor && s.placements.length)
        .filter((s) => floor === null || s.room?.storey == null || s.room.storey === floor)
        .map((s) => ({ ...s, distanceM: distanceMeters(s.anchor!, fix) }))
        .sort((a, b) => a.distanceM - b.distanceM)
        .slice(0, MAX_TREES);
      const found: { title: string; ownerName: string; distanceM: number }[] = [];
      // A cell that didn't answer may still hold trees on screen: drop trees only after a full answer.
      const complete = ok.length === cells.length;
      for (const [id, tree] of this.trees) {
        if (complete && !keep.some((s) => s.id === id)) this.release(id, tree);
      }
      for (const s of keep) {
        const tree = this.trees.get(s.id) ?? this.take(s.id, s.anchor!, s.title, s.ownerName);
        // The tree was moved to another spot: what was found no longer holds.
        if (tree.fix && (tree.anchor.lat !== s.anchor!.lat || tree.anchor.lng !== s.anchor!.lng)) {
          tree.fix = null;
          tree.fixedBy = null;
        }
        tree.anchor = s.anchor!;
        tree.links = s.links ?? [];
        tree.renderer.sync(s.placements as Placement[]);
        found.push({ title: s.title, ownerName: s.ownerName, distanceM: s.distanceM });
      }
      this.onLoaded?.(found);
      // New trees or new links: some may now stand exactly through a tree already found.
      this.spread();
    } catch {
      // No server or no network: the player's own space still works.
    } finally {
      this.loading = false;
    }
  }

  /**
   * Puts every tree where it belongs as seen from where the camera is now.
   * A tree found by its prints stands exactly. Others stand on their GPS spot,
   * which is only roughly right: they are not moved for small GPS changes and
   * glide (never jump) for big ones. A tree closer than GPS can tell is not
   * drawn at all: any spot would be a guess, and several such trees would pile
   * up in one place. It appears once the camera finds it.
   */
  place(pose: CameraPose, fix: GeoSample | null): void {
    for (const tree of this.trees.values()) {
      if (tree.fix) {
        this.moveTo(tree, { x: tree.fix.pos[0], y: tree.fix.pos[1], z: tree.fix.pos[2], rotY: tree.fix.yaw }, true);
        continue;
      }
      const off = playerOffset(tree.anchor, fix);
      if (off.x === 0 && off.z === 0) {
        this.hide(tree);
        if (!tree.hinted && off.distanceM !== null) {
          tree.hinted = true;
          this.onRightHere?.({ title: tree.title, ownerName: tree.ownerName });
        }
        continue;
      }
      const tr = computeRootTransform({
        camYaw: pose.camYaw,
        headingDeg: pose.headingDeg,
        camPos: pose.cam,
        playerEnu: off,
        floorY: pose.floorY,
        manual: NO_MANUAL,
      });
      this.moveTo(tree, { x: tr.x, y: tr.y, z: tr.z, rotY: tr.rotY }, false);
    }
    this.seek(fix);
  }

  /** Each frame: trees on their way to a new spot glide on. */
  update(dt: number): void {
    const k = 1 - Math.exp(-GLIDE * Math.min(dt, 0.1));
    for (const tree of this.trees.values()) {
      const { at, to } = tree;
      if (!at || !to) continue;
      at.x += (to.x - at.x) * k;
      at.y += (to.y - at.y) * k;
      at.z += (to.z - at.z) * k;
      at.rotY += turn(at.rotY, to.rotY) * k;
      if (Math.hypot(to.x - at.x, to.y - at.y, to.z - at.z) < 0.005 && Math.abs(turn(at.rotY, to.rotY)) < 0.002) {
        Object.assign(at, to);
        tree.to = null;
      }
      this.apply(tree);
    }
  }

  private moveTo(tree: Tree, spot: Spot, exact: boolean): void {
    if (!tree.at) {
      // First time drawn: it appears right there.
      tree.at = { ...spot };
      tree.to = null;
      tree.root.setEnabled(true);
      this.apply(tree);
      return;
    }
    const goal = tree.to ?? tree.at;
    const same = Math.hypot(spot.x - goal.x, spot.z - goal.z) < (exact ? 0.002 : STEADY_M) && Math.abs(turn(goal.rotY, spot.rotY)) < (exact ? 0.001 : STEADY_RAD);
    // A rough spot that barely changed: stay put. The floor height is always followed.
    if (same) {
      goal.y = spot.y;
      if (!tree.to && tree.at.y !== spot.y) tree.to = { ...tree.at, y: spot.y };
      return;
    }
    tree.to = { ...spot };
  }

  private hide(tree: Tree): void {
    tree.at = null;
    tree.to = null;
    tree.root.setEnabled(false);
  }

  private apply(tree: Tree): void {
    const a = tree.at!;
    tree.root.position.set(a.x, a.y, a.z);
    tree.root.rotation.set(0, a.rotY, 0);
  }

  /** AR finds the floor only after a moment: the trees follow it until then. */
  setFloor(y: number): void {
    for (const t of this.trees.values()) {
      if (t.fix || !t.at) continue;
      t.at.y = y;
      if (t.to) t.to.y = y;
      t.root.position.y = y;
    }
  }

  /**
   * The nearest tree within reach that has place prints is looked for in the
   * camera, quietly, one at a time: once found it stands exactly where its
   * owner put it, and what this phone saw is added to its prints.
   */
  private seek(here: GeoSample | null): void {
    // A search that ended without an answer (gave up, or nothing to look for)
    // frees the camera; the wait before trying that tree again starts now.
    if (this.finder?.finder.over) {
      const last = this.tried.get(this.finder.id);
      if (last) last.atMs = this.now();
      this.finder = null;
    }
    if (this.finder || !here || !this.seeker?.canSeek()) return;
    let best: { id: string; tree: Tree; d: number } | null = null;
    for (const [id, tree] of this.trees) {
      if (tree.fix || !this.mayTry(id, here)) continue;
      const d = distanceMeters(tree.anchor, here);
      if (d <= SEEK_WITHIN_M && (!best || d < best.d)) best = { id, tree, d };
    }
    if (!best) return;
    const { id } = best;
    this.tried.set(id, { atMs: this.now(), where: here });
    const gen = this.gen;
    const seeker = this.seeker;
    let sources: KindedPrint[] = [];
    const finder = new PhotoFinder({
      grabFrame: (w, ms): Promise<CameraFrame | null> => seeker.grabFrame(w, ms),
      sources: async () => (sources = await loadPrints(id, { dark: darkHour() })),
      found: (fix, print, match) => {
        if (this.finder?.finder === finder) this.finder = null;
        const tree = this.trees.get(id);
        if (gen !== this.gen || !tree) return;
        tree.fix = fix;
        tree.fixedBy = 'camera';
        // From its rough GPS spot it glides onto the exact one (or appears there).
        this.moveTo(tree, { x: fix.pos[0], y: fix.pos[1], z: fix.pos[2], rotY: fix.yaw }, true);
        this.onFixed?.({ title: tree.title, ownerName: tree.ownerName });
        this.exact(id);
        if (worthSharing(match, sources[match.source]?.kind === 'owner')) void addCrowdPrint(id, print);
      },
    });
    this.finder = { id, finder };
    void finder.start().then(() => {
      // Nothing to look for (no prints): let the next tree have a turn.
      if (!finder.running) finder.stop();
    });
  }

  /**
   * A tree not found last time is tried again after a while, sooner if the
   * player has walked to see the place from elsewhere.
   */
  private mayTry(id: string, here: GeoSample): boolean {
    const last = this.tried.get(id);
    if (!last) return true;
    const waited = this.now() - last.atMs;
    if (waited >= RETRY_AFTER_MS) return true;
    return waited >= RETRY_MOVED_AFTER_MS && distanceMeters(last.where, here) >= RETRY_MOVED_M;
  }

  /** The player's own tree now stands exactly (found by the camera or QR, or just set up). */
  ownExact(): void {
    const own = this.own?.();
    if (own?.pose) this.exact(own.id);
  }

  // ---------- trees seen together ----------

  /**
   * Tree `id` was just put exactly by this phone itself (camera, QR, or the
   * player's own fresh tree): tell the server where it stands from every other
   * tree this phone has exactly right now, then let trusted links place the rest.
   * Trees placed only through a link are never reported: a link must not vouch for itself.
   */
  private exact(id: string): void {
    const seen = this.seenExactly();
    const here = seen.get(id);
    if (here && this.linker) {
      for (const [other, pose] of seen) {
        if (other === id) continue;
        const key = id < other ? `${id}|${other}` : `${other}|${id}`;
        if (this.linked.has(key)) continue;
        this.linked.add(key);
        this.linker(other, id, relative(pose, here));
      }
    }
    this.spread();
  }

  /** Trees this phone has put exactly by itself, with where they stand in the scene. */
  private seenExactly(): Map<string, Pose> {
    const out = new Map<string, Pose>();
    const own = this.own?.();
    if (own?.pose) out.set(own.id, own.pose);
    for (const [id, t] of this.trees) if (t.fix && t.fixedBy === 'camera') out.set(id, poseOf(t.fix));
    return out;
  }

  /** Every tree with a trusted link to a tree that stands exactly goes exactly where the link says. */
  private spread(): void {
    const own = this.own?.();
    const known = new Map<string, Pose>();
    if (own?.pose) known.set(own.id, own.pose);
    for (const [id, t] of this.trees) if (t.fix) known.set(id, poseOf(t.fix));
    let changed = true;
    while (changed) {
      changed = false;
      for (const [id, t] of this.trees) {
        if (known.has(id)) continue;
        let at: Pose | null = null;
        // This tree's own links: `to` stands at link.pose in this tree's frame.
        for (const l of t.links) {
          const e = known.get(l.to);
          if (e) at = compose(e, invert(l.pose));
        }
        // The player's own tree's links: this tree stands at link.pose in the own frame.
        if (!at && own?.pose && known.has(own.id)) {
          const l = this.ownLinks.find((x) => x.to === id);
          if (l) at = compose(own.pose, l.pose);
        }
        if (!at) continue;
        t.fix = { pos: [at.x, at.y, at.z], yaw: at.yaw };
        t.fixedBy = 'link';
        known.set(id, at);
        changed = true;
        this.moveTo(t, { x: at.x, y: at.y, z: at.z, rotY: at.yaw }, true);
        t.root.setEnabled(true);
        this.onFixed?.({ title: t.title, ownerName: t.ownerName });
      }
    }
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
    this.lookedCell = null;
    this.stopSeeking();
    this.tried.clear();
    this.linked.clear();
    this.ownLinks = [];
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
    const tree: Tree = { ...slot, anchor, title, ownerName, fix: null, fixedBy: null, links: [], at: null, to: null, hinted: false };
    this.trees.set(id, tree);
    return tree;
  }

  private release(id: string, tree: Tree): void {
    if (this.finder?.id === id) this.stopSeeking();
    tree.renderer.sync([]);
    this.hide(tree);
    this.trees.delete(id);
    this.pool.push({ root: tree.root, renderer: tree.renderer });
  }
}

/** Shortest turn from angle a to angle b, radians. */
function turn(a: number, b: number): number {
  return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

function poseOf(f: RootFix): Pose {
  return { x: f.pos[0], y: f.pos[1], z: f.pos[2], yaw: f.yaw };
}
