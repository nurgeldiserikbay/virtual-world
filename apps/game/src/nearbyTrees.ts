import { metrics } from './metrics';
import type { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { cellsAround, compose, distanceMeters, gpsPlace, invert, relative, type Anchor, type DefLookup, type GeoSample, type Placement, type Pose, type ScenePlace, type Space } from '@vw/shared';
import { ItemRenderer } from './render/itemRenderer';
import { RemoteRepo } from './data/remoteRepo';
import { cellsToAsk } from './geo/cellIndex';
import { computeRootTransform, NO_MANUAL, playerOffset } from './geo/alignment';
import type { CameraFrame } from './modes/types';
import { darkHour, PhotoFinder } from './room/photoFinder';
import { addCrowdPrint, confirmByAgreement, loadPrints, MAX_SOURCES, worthSharing, type KindedPrint } from './room/printStore';
import { localPoseToWorld, worldPoseToLocal, type RootFix } from './room/relocMath';
import type { PrintIn } from './room/relocEngine';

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
  /** Where it stands in its cell and island, when it has an anchor. */
  place: ScenePlace | null;
  anchor: Anchor | null;
  /** Floor it was set up on, if the owner said. */
  storey: number | null;
}

/** Most scenes of one island whose prints one search looks through (nearest first). */
const ISLAND_SEARCH_SCENES = 4;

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
  id: string;
  root: TransformNode;
  renderer: ItemRenderer;
  anchor: Anchor;
  title: string;
  ownerName: string;
  /** Found in the camera by its place prints: stands exactly there, GPS no longer moves it. */
  fix: RootFix | null;
  /** How the exact spot was found: by this phone's camera, or through a trusted link to another tree. */
  fixedBy: 'island' | null;
  /** Where the scene stands in its map cell and island (see shared/cells.ts). */
  place: ScenePlace | null;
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
  /** The own scene's place as the server has it now (it may have been stitched since the game loaded). */
  private ownPlace: ScenePlace | null = null;
  /** Islands that stand exactly now: where each island's frame is in the scene. */
  private readonly islands = new Map<string, Pose>();
  /** Scenes this phone saw exactly itself (not through their island), where they stand. */
  private readonly direct = new Map<string, Pose>();
  /** Pairs already sent this session. */
  private readonly linked = new Set<string>();
  /** Set by the game: lets nearby trees use the camera. */
  seeker: NearbySeeker | null = null;
  private finder: { id: string; finder: PhotoFinder; since: number } | null = null;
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
      // Only the cells that hold trees: the region's answer says which.
      const ask = await cellsToAsk(cells);
      if (gen !== this.gen) return;
      const answers = await Promise.allSettled(
        ask.map(async (c) => {
          const t0 = performance.now();
          try {
            const r = await RemoteRepo.cellTrees(c);
            metrics?.cell(performance.now() - t0, true);
            return r;
          } catch (e) {
            metrics?.cell(0, false);
            throw e;
          }
        }),
      );
      if (gen !== this.gen) return;
      const ok = answers.filter((a): a is PromiseFulfilledResult<CellTree[]> => a.status === 'fulfilled');
      if (ask.length && !ok.length) return;
      this.lookedCell = cells[0]!;
      this.lookedAtMs = this.now();
      // One tree once, even if two cells' answers (cached at different times) both hold it.
      const all = [...new Map(ok.flatMap((a) => a.value).map((s) => [s.id, s] as const)).values()];
      const own = this.own?.() ?? null;
      const mine = own ? all.find((s) => s.id === own.id) : undefined;
      if (mine?.place) this.ownPlace = mine.place;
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
      const complete = ok.length === ask.length;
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
        // Stitched into another island, or moved: what was known no longer holds.
        if (tree.place && s.place && (tree.place.island !== s.place.island || !samePose(tree.place.islandPose, s.place.islandPose))) {
          tree.fix = null;
          tree.fixedBy = null;
        }
        tree.anchor = s.anchor!;
        tree.place = s.place ?? null;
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
  /** Trees standing exactly now (found by the camera or through a trusted link): where their origin is in the session. */
  exactTrees(): { id: string; anchor: Anchor; origin: { x: number; z: number } }[] {
    const out: { id: string; anchor: Anchor; origin: { x: number; z: number } }[] = [];
    for (const t of this.trees.values()) {
      if ((!t.fix && !t.fixedBy) || !t.at || t.to) continue;
      out.push({ id: t.id, anchor: t.anchor, origin: { x: t.at.x, z: t.at.z } });
    }
    return out;
  }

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
   * The nearest island within reach that isn't placed yet is looked for in
   * the camera, quietly, one at a time. An island is one scene, or several
   * stitched together: their prints are all searched at once, turned into the
   * island's frame, and one find puts every scene of the island exactly.
   */
  private seek(here: GeoSample | null): void {
    // A search that ended without an answer (gave up, or nothing to look for)
    // frees the camera; the wait before trying that island again starts now.
    if (this.finder?.finder.over) {
      const last = this.tried.get(this.finder.id);
      if (last) last.atMs = this.now();
      metrics?.searchEnded(false, this.now() - this.finder.since);
      this.finder = null;
    }
    if (this.finder || !here || !this.seeker?.canSeek()) return;
    let best: { island: string; d: number } | null = null;
    for (const tree of this.trees.values()) {
      const island = placeOf(tree).island;
      if (tree.fix || this.islands.has(island) || !this.mayTry(island, here)) continue;
      const d = distanceMeters(tree.anchor, here);
      if (d <= SEEK_WITHIN_M && (!best || d < best.d)) best = { island, d };
    }
    if (!best) return;
    const { island } = best;
    this.tried.set(island, { atMs: this.now(), where: here });
    // Its scenes, nearest first: a few of them give the prints.
    const members = [...this.trees.entries()]
      .filter(([, t]) => placeOf(t).island === island)
      .sort((a, b) => distanceMeters(a[1].anchor, here) - distanceMeters(b[1].anchor, here))
      .slice(0, ISLAND_SEARCH_SCENES);
    const gen = this.gen;
    const seeker = this.seeker;
    /** Which scene each source came from, in order. */
    let from: { scene: string; kind: KindedPrint['kind']; islandPose: Pose; n: number; trusted: boolean }[] = [];
    const finder = new PhotoFinder({
      grabFrame: (w, ms): Promise<CameraFrame | null> => seeker.grabFrame(w, ms),
      sources: async () => {
        const per = Math.max(2, Math.floor(MAX_SOURCES / members.length));
        const lists = await Promise.all(members.map(([id]) => loadPrints(id, { dark: darkHour(), max: per })));
        const out: PrintIn[] = [];
        from = [];
        lists.forEach((prints, i) => {
          const [id, tree] = members[i]!;
          const ip = placeOf(tree).islandPose;
          for (const p of prints) {
            // The print was seen in its scene's frame: put it into the island's.
            out.push({ ...p, pose: localPoseToWorld({ pos: [ip.x, ip.y, ip.z], yaw: ip.yaw }, p.pose) });
            from.push({ scene: id, kind: p.kind, islandPose: ip, n: p.n, trusted: p.trusted });
          }
        });
        return out;
      },
      found: (fix, print, match) => {
        if (this.finder?.finder === finder) {
          metrics?.searchEnded(true, this.now() - this.finder.since);
          this.finder = null;
        }
        if (gen !== this.gen) return;
        // The fix is where the island's frame stands in the scene.
        this.islands.set(island, poseOf(fix));
        const src = from[match.source];
        // Two agreeing answers, one from a trusted print, one from a passer-by's: that print proved right.
        const other = from[match.agreed];
        if (src && other && src.scene === other.scene) confirmByAgreement(src.scene, src, other);
        if (src) {
          // That scene was seen directly by this camera: it may vouch for links to other islands.
          this.direct.set(src.scene, compose(poseOf(fix), src.islandPose));
          // What the camera saw becomes a print of that scene, in that scene's frame.
          const ip = src.islandPose;
          if (worthSharing(match, src.kind === 'owner')) {
            void print().then((p) => {
              if (metrics) metrics.printsShared++;
              return addCrowdPrint(src.scene, { ...p, pose: worldPoseToLocal({ pos: [ip.x, ip.y, ip.z], yaw: ip.yaw }, p.pose) });
            });
          }
        }
        this.spread();
        if (src) this.report(src.scene);
      },
    }, { job: 'nearby' });
    this.finder = { id: island, finder, since: this.now() };
    void finder.start().then(() => {
      // Nothing to look for (no prints): let the next island have a turn.
      if (!finder.running) finder.stop();
    });
  }

  /**
   * An island not found last time is tried again after a while, sooner if the
   * player has walked to see the place from elsewhere.
   */
  private mayTry(island: string, here: GeoSample): boolean {
    const last = this.tried.get(island);
    if (!last) return true;
    const waited = this.now() - last.atMs;
    if (waited >= RETRY_AFTER_MS) return true;
    return waited >= RETRY_MOVED_AFTER_MS && distanceMeters(last.where, here) >= RETRY_MOVED_M;
  }

  /** The player's own scene now stands exactly (found by the camera or QR, or just set up). */
  ownExact(): void {
    const own = this.own?.();
    if (!own?.pose) return;
    this.direct.set(own.id, own.pose);
    const place = this.ownPlace ?? own.place;
    if (place) this.islands.set(place.island, compose(own.pose, invert(place.islandPose)));
    this.spread();
    this.report(own.id);
  }

  // ---------- islands and links ----------

  /**
   * Scene `id` was just seen exactly by this phone itself: tell the server
   * where it stands from every scene of ANOTHER island this phone has seen
   * exactly too. That is how islands get stitched. Scenes placed only through
   * their island are never reported: they were not seen.
   */
  private report(id: string): void {
    const here = this.direct.get(id);
    if (!here || !this.linker) return;
    const islandOf = (sid: string): string => {
      const own = this.own?.();
      if (own && sid === own.id) return (this.ownPlace ?? own.place)?.island ?? own.id;
      const t = this.trees.get(sid);
      return t ? placeOf(t).island : sid;
    };
    for (const [other, pose] of this.direct) {
      if (other === id || islandOf(other) === islandOf(id)) continue;
      const key = id < other ? `${id}|${other}` : `${other}|${id}`;
      if (this.linked.has(key)) continue;
      this.linked.add(key);
      this.linker(other, id, relative(pose, here));
      if (metrics) metrics.links++;
    }
  }

  /** Every scene of an island that stands exactly goes where the island says. */
  private spread(): void {
    for (const t of this.trees.values()) {
      if (t.fix) continue;
      const place = placeOf(t);
      const frame = this.islands.get(place.island);
      if (!frame) continue;
      const at = compose(frame, place.islandPose);
      t.fix = { pos: [at.x, at.y, at.z], yaw: at.yaw };
      t.fixedBy = 'island';
      if (metrics) metrics.viaIsland++;
      this.moveTo(t, { x: at.x, y: at.y, z: at.z, rotY: at.yaw }, true);
      this.onFixed?.({ title: t.title, ownerName: t.ownerName });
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
    this.islands.clear();
    this.direct.clear();
    this.ownPlace = null;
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
    const tree: Tree = { ...slot, id, anchor, title, ownerName, fix: null, fixedBy: null, place: null, at: null, to: null, hinted: false };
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

/** A tree's place; one with none yet (older server) is a lone island at its GPS anchor. */
function placeOf(t: { id: string; place: ScenePlace | null; anchor: Anchor }): ScenePlace {
  return t.place ?? gpsPlace(t.id, t.anchor);
}

function samePose(a: Pose, b: Pose): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z && a.yaw === b.yaw;
}
