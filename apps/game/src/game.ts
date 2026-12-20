import { isCameraStuck } from './modes/cameraOpen';
import { SteadyAim } from './interaction/steadyAim';
import { safeStart } from './bootGuard';
import { WallGrid } from './render/wallGrid';
import { dropMetrics, endMetrics, metrics, startMetrics } from './metrics';
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { GlowLayer } from '@babylonjs/core/Layers/glowLayer';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import {
  catalogLookup,
  itemName,
  isWrapItem,
  isWrapSlot,
  quatFromYaw,
  RepoError,
  ropePrice,
  ropeSpec,
  type DefLookup,
  type ItemDef,
  type ModuleManifest,
  type Placement,
  type Role,
  type SpaceRepository,
  type SpaceSnapshot,
  type SpaceVisibility, gpsPlace, isMagicItem, magicStateOf, MAGIC_COLORS, MAGIC_SIZES } from '@vw/shared';
import type { LocalRepo } from './data/localRepo';
import { auth, RemoteRepo, setSlowRequestHandler } from './data/remoteRepo';
import { openAuth } from './ui/authPanel';
import { capturePhoto, previewDataUrl, shareOrDownload, toBlob } from './ui/photo';
import { CommunityUi } from './ui/community';
import { watchRewardedAd } from './ads/monetag';
import type { ClientConfig } from './data/remoteRepo';
import { ItemRenderer } from './render/itemRenderer';
import { Environment } from './render/environment';
import { makeMaterialFactory, setOutlineStyle } from './render/recipes';
import { ToonPlugin } from './render/toon';
import { renderThumbnails } from './render/thumbnails';
import { PlacementController } from './interaction/placementController';
import { RopePlacer, sliderFromSlack, slackFromSlider } from './interaction/ropePlacer';
import { reportError, setTokenSource, track } from './telemetry';
import { setFpsSource, setInteracting } from './cameraJobs';
import { History, subtree, whereOf, type HistoryOps, type Where } from './interaction/history';
import { GpsTruthLimiter, gpsTruthSample } from './geo/gpsTruth';
import { QuestsUi } from './ui/quests';
import { canRecordVideo, recordClip } from './ui/video';
import { computeRootTransform, NO_MANUAL, playerOffset, type ManualAlignment } from './geo/alignment';
import { Compass, Gps, requestOrientationPermission } from './geo/sensors';
import type { ModeKind, ViewMode } from './modes/types';
import { View3D } from './modes/view3d';
import { MagicFx, magicSpecOf } from './render/magic';
import { Quality } from './render/quality';
import { coinAmount, icon, withCoins } from './ui/icons';
import { CameraGyroMode } from './modes/cameraGyro';
import { arRefused, deviceCapabilities, isArSupported, noteArRefused, sdkModeOf, viewLadder } from './modes/arSupport';
import { canTrustPose } from './modes/types';
import type { WebXrArMode } from './modes/webxrAr';
import type { ArMapMode } from './modes/arMap';
import type { ArMapHint } from './modes/arMapPose';
import { preloadSlam, requestMotionPermission, SlamMode } from './modes/slam';
import { hintText } from './ui/texts';
import { haptic, sfx } from './ui/sfx';
import { RoomFlow, type RoomArMode } from './room/roomFlow';
import { NearbyTrees, type CameraPose } from './nearbyTrees';
import type { RootPose } from './room/geometry';
import { lang, LANGS, setLang, t, type Key } from './i18n';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el as T;
};

const ROTATE_STEP = Math.PI / 12; // 15°

/** How far in front of the player the space's centre is put when they stand near it. */
const AHEAD_M = 2.2;
/** A wall is marked at its foot from no further than this. */
const MARK_MAX_M = 6;
/** One press of "wall nearer / farther". */
const WALL_STEP_M = 0.05;
/** Decorations on the tree that complete the beginner's guide. */
const DECOR_GOAL = 4;
const DEBUG = new URLSearchParams(location.search).has('debug');

const ROLE_KEYS: Record<Role, Key> = { owner: 'info.owner', editor: 'share.editor', contributor: 'share.contributor', viewer: 'share.viewer' };

/**
 * Wires everything together: scene, view mode, placement, data and the DOM UI.
 */
export class Game {
  private readonly engine: Engine;
  private readonly scene: Scene;
  private readonly root: TransformNode;
  private readonly renderer: ItemRenderer;
  /** Other players' public trees around, drawn in AR. */
  private readonly nearby: NearbyTrees;
  private nearbyTimer = 0;
  private nearbyAnnounced = false;
  private readonly controller: PlacementController;
  /** Undo and redo of what the player did to items in this space. */
  private readonly history = new History();
  /** Samples of this phone's real GPS error at trees found by the camera (see geo/gpsTruth.ts). */
  private readonly gpsTruth = new GpsTruthLimiter();
  private gpsTruthAt = 0;
  private readonly ropes: RopePlacer;
  private readonly room: RoomFlow;
  private readonly quests: QuestsUi;
  private readonly defs: DefLookup;
  private readonly environment: Environment;
  private thumbs = new Map<string, string>();
  private readonly compass = new Compass();
  private readonly gps = new Gps();
  private mode: ViewMode | null = null;
  private snapshot: SpaceSnapshot | null = null;
  private coins = 0;
  private inventory: Record<string, number> = {};
  private tab: 'shop' | 'storage' = 'shop';
  private manual: ManualAlignment = { ...NO_MANUAL };
  private aligned = false;
  /** AR floor height is final for this session (see the render loop). */
  private floorLocked = false;
  private floorSeenAt: number | null = null;
  /** Something was placed since the camera started: the scene must not move any more. */
  private placedThisSession = false;
  /** The scene root on its way to where the room search found it really is. */
  private rootGlide: { pos: Vector3; yaw: number } | null = null;
  /**
   * The scene root stands exactly in the real place this session: found by
   * the room photos or QR marker, or the tree was set up just now. Only then
   * may this phone vouch for where other trees stand from it.
   */
  private rootExact = false;
  private busy = false;
  private toastTimer = 0;
  /** Guest draft (LocalRepo) or the server (RemoteRepo). */
  private repo: SpaceRepository;
  /** Someone else's space opened by link; null — the player's own space. */
  private openSpaceId: string | null = null;
  private role: Role = 'owner';
  private presence: { userId: string; displayName: string }[] = [];
  private unsubscribe: (() => void) | null = null;
  private subscribedTo: string | null = null;
  private reloadQueued = false;
  /** A frozen 3D snapshot opened by link (read-only). */
  private viewingSnapshot: { id: string; title: string; authorName: string } | null = null;
  private readonly community: CommunityUi;
  private config: ClientConfig | null = null;
  /** Slowly circles the player's space behind the main menu. */
  private readonly menuCam: ArcRotateCamera;
  private arSupported = false;
  /** Minimum ms between frames (0 = every display frame). */
  private frameCap = 0;
  /** The shop's item row is shown (it folds away over the camera). */
  private drawerOpen = false;
  /** Shop filters. */
  private shopCat = 'all';
  private shopPrice: 'any' | 'low' | 'mid' | 'high' = 'any';
  private shopQuery = '';
  /** Session point the space's centre is put on when the player is near it. */
  private originAhead: { x: number; z: number } | null = null;
  /** The player put the space where they aimed: GPS no longer moves it this session. */
  private pinnedHere = false;
  private slamPlacement: { x: number; y: number; z: number; rotY: number; originAhead: { x: number; z: number } | null; pinned: boolean } | null =
    null;
  private glow!: GlowLayer;
  private magic!: MagicFx;
  private shownCoins: number | null = null;
  /** Items that just appeared and are still "popping" in. */
  private pops: { mesh: AbstractMesh; t: number }[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly manifest: ModuleManifest,
    private readonly guest: LocalRepo,
  ) {
    this.repo = guest;
    this.quests = new QuestsUi({
      remote: () => this.remote,
      login: (note) => this.login(note),
      setCoins: (coins) => {
        this.coins = coins;
        this.renderCoins();
      },
      sound: (name) => sfx.play(name),
      toast: (msg, sound) => this.toast(msg, sound),
    });
    this.community = new CommunityUi({
      remote: () => this.remote,
      foreignSpaceId: () =>
        this.openSpaceId && !this.viewingSnapshot && this.role !== 'owner' ? (this.snapshot?.space.id ?? null) : null,
      gps: this.gps,
      toast: (m) => this.toast(m),
      login: (note) => this.login(note),
      setCoins: (coins) => {
        this.coins = coins;
        this.renderCoins();
        // Throwing coins can finish a quest.
        void this.quests.refresh();
      },
      sound: (name) => sfx.play(name),
      openSpace: (id) => this.openSpace(id),
      openSnapshot: async (id) => {
        await this.openSnapshot(id);
        await this.reload();
      },
    });
    this.engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true, alpha: true, xrCompatible: true }, true);
    setFpsSource(() => this.engine.getFps());
    this.scene = new Scene(this.engine);
    // Light bulbs, stars and lanterns bloom softly. A smaller glow texture is
    // cheaper and, blurred, looks the same.
    const glow = new GlowLayer('glow', this.scene, { blurKernelSize: 48, mainTextureRatio: 0.35 });
    glow.intensity = 0.85;
    this.glow = glow;

    this.root = new TransformNode('space-root', this.scene);
    this.environment = new Environment(this.scene, this.root, makeMaterialFactory(this.scene), manifest.limits.radiusM);
    this.defs = catalogLookup([manifest]);
    this.renderer = new ItemRenderer(this.scene, this.root, this.defs);
    this.magic = new MagicFx(this.scene);
    this.renderer.magic = this.magic;
    // The sky's snow runs on the GPU too: nothing for the processor to do.
    if (!safeStart()) this.environment.useSnow((node) => this.magic.attach(node, { kind: 'snowfall', radius: 13, height: 9, count: 1500, flake: 2.4 }, 'sky-snow'));
    this.wallGrid = new WallGrid(this.scene);
    this.controller = new PlacementController({
      scene: this.scene,
      root: this.root,
      renderer: this.renderer,
      defs: this.defs,
      placements: () => this.snapshot?.placements ?? [],
      limits: () => ({ radiusM: this.snapshot?.space.radiusM ?? 20, maxItems: this.snapshot?.space.maxItems ?? 300 }),
      mode: () => this.mode,
    });
    this.controller.onChange = () => this.renderUi();
    this.history.onChange = () => this.renderUi();
    this.room = new RoomFlow(
      {
        root: this.root,
        ar: () => (this.mode?.kind === 'ar' ? (this.mode as unknown as RoomArMode) : null),
        space: () => this.snapshot?.space ?? null,
        repo: () => this.repo,
        canEdit: () => this.canSetAnchor,
        treeLocal: () => this.treeLocal(),
        sceneStands: () => (this.snapshot?.placements ?? []).some((p) => p.status === 'placed'),
        spaceSaved: (space) => {
          if (this.snapshot) this.snapshot = { ...this.snapshot, space };
          this.renderUi();
        },
        toast: (text, kind) => this.toast(text, kind),
        rootSettled: () => this.rootSettled(),
        glideRoot: (pos, yaw) => this.glideRoot(pos, yaw),
        rootFound: (via) => {
          metrics?.ownFound(via);
          this.rootExact = true;
          this.nearby.ownExact();
        },
        showRoot: (show) => this.root.setEnabled(show),
        findSkipped: () => this.align(false),
        saveGpsSpot: () => {
          if (this.gps.supported) void this.setAnchorHere(true);
        },
      },
      $('ui'),
    );
    this.ropes = new RopePlacer({
      scene: this.scene,
      root: this.root,
      renderer: this.renderer,
      defs: this.defs,
      mode: () => this.mode,
      placements: () => this.snapshot?.placements ?? [],
    });
    this.ropes.onChange = () => this.renderUi();
    this.controller.onSnap = () => haptic(6);

    this.menuCam = new ArcRotateCamera('menu-cam', -Math.PI / 2.3, 1.2, 9.5, new Vector3(0, 1.0, 0), this.scene);
    this.menuCam.minZ = 0.05;
    this.scene.activeCamera = this.menuCam;
    this.renderer.onInstance = (mesh) => {
      this.environment.castShadow(mesh);
      mesh.scaling.setAll(0.01);
      this.pops.push({ mesh, t: 0 });
    };
    this.nearby = new NearbyTrees(this.scene, this.defs, (mesh) => {
      this.environment.castShadow(mesh);
      mesh.scaling.setAll(0.01);
      this.pops.push({ mesh, t: 0 });
    });
    this.nearby.onLoaded = (found) => {
      this.placeNearby();
      if (found.length && !this.nearbyAnnounced) {
        this.nearbyAnnounced = true;
        this.toast(found.length === 1 ? t('nearby.one', { name: found[0]!.ownerName }) : t('nearby.many', { n: found.length }), 'reward');
      }
    };
    this.nearby.onFixed = (tree) => this.toast(t('nearby.fixed', { name: tree.ownerName }), 'reward');
    this.nearby.own = () => {
      const space = this.snapshot?.space;
      if (!space || this.viewingSnapshot || this.openSpaceId) return null;
      const g = this.rootGlide;
      const pose = this.rootExact
        ? g
          ? { x: g.pos.x, y: g.pos.y, z: g.pos.z, yaw: g.yaw }
          : { x: this.root.position.x, y: this.root.position.y, z: this.root.position.z, yaw: this.root.rotation.y }
        : null;
      const place = space.place ?? (space.anchor ? gpsPlace(space.id, space.anchor) : null);
      return { id: space.id, pose, place, anchor: space.anchor ?? null, storey: space.room?.storey ?? null };
    };
    this.nearby.linker = (a, b, pose) => void this.remote?.addLink(a, b, pose).catch(() => undefined);
    this.nearby.onRightHere = (tree) => this.toast(t('nearby.lookAround', { name: tree.ownerName }));
    // Nearby trees use the camera only when the player's own tree isn't being looked for.
    this.nearby.seeker = {
      canSeek: () => this.mode?.kind === 'ar' && !!(this.mode as unknown as RoomArMode).canSeeCamera && !this.room.finding,
      grabFrame: (w, ms) => (this.mode?.kind === 'ar' ? (this.mode as unknown as RoomArMode).grabFrame(w, ms) : Promise.resolve(null)),
    };

    this.scene.onBeforeRenderObservable.add(() => {
      const dt = this.engine.getDeltaTime() / 1000;
      metrics?.frame(this.engine.getDeltaTime());
      Quality.frame(this.engine.getDeltaTime(), this.frameCap);
      this.stepRootGlide(dt);
      this.nearby.update(dt);
      // In AR the floor height becomes known only after the first hit-tests.
      // It is followed while it settles, then locked: moving the floor later
      // would move everything the player has placed.
      if (this.mode?.kind === 'ar' && !this.floorLocked) {
        this.root.position.y = this.mode.floorY();
        this.nearby.setFloor(this.mode.floorY());
        // An estimated floor is followed but never locked: a real one may come.
        const m = this.mode as unknown as { floorMeasured?(): boolean; floorFound(): boolean };
        const found = m.floorMeasured ? m.floorMeasured() : m.floorFound();
        if (found) {
          metrics?.floorMeasured();
          this.floorSeenAt ??= performance.now();
          if (performance.now() - this.floorSeenAt > 2500) this.floorLocked = true;
        }
      }
      if (this.scene.activeCamera === this.menuCam) this.menuCam.alpha += dt * 0.12;
      this.environment.matchLight(this.mode?.light?.() ?? null, dt);
      if (this.ropes.state) this.ropes.update(Math.min(dt, 0.1));
      if (this.mode?.markWall && (this.ropes.state || this.controller.placing?.def.placement === 'wall')) {
        this.steadyAim.add(canTrustPose(this.mode) ? this.mode.floorPoint() : null, performance.now());
      }
      this.wallGrid.show(this.ropes.state ? this.ropes.wallAt() : this.controller.placing && this.mode?.surfaceHit ? this.controller.wallAt() : null);
      // Background camera work waits while the player places or hangs something.
      setInteracting(!!this.controller.placing || !!this.ropes.state);
      this.sampleGpsTruth();
      this.placeAtMarkerTick();
      this.hideUntrusted();
      this.renderGuideTick();
      if (DEBUG) this.renderDebug();
      if (this.pops.length) {
        for (const p of this.pops) {
          p.t = Math.min(1, p.t + dt / 0.38);
          // easeOutBack: a little overshoot, like a cartoon pop.
          const k = 1.9;
          const x = p.t - 1;
          p.mesh.scaling.setAll(Math.max(0.01, 1 + (k + 1) * x * x * x + k * x * x));
        }
        this.pops = this.pops.filter((p) => p.t < 1 && !p.mesh.isDisposed());
      }
    });
    this.startRenderLoop();
    this.applyDrawCost();
    Quality.onChange(() => this.applyDrawCost(true));
    this.frameCap = PHONE ? 1000 / 30 : 0;
    // Nothing reacts to the pointer just moving: don't pick meshes on every move.
    this.scene.skipPointerMovePicking = true;
    window.addEventListener('resize', () => this.engine.resize());
    // A hidden tab draws nothing (browsers slow it down anyway; this stops it).
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.engine.stopRenderLoop();
      else this.startRenderLoop();
    });
    this.bindUi();
  }

  /** Babylon scene, exposed for debugging in the console. */
  get babylonScene(): Scene {
    return this.scene;
  }

  /** `account`: the sign-in already under way (see main.ts). */
  async init(account: Promise<RemoteRepo | null> | null = null): Promise<void> {
    setTokenSource(() => this.remote?.token ?? null);
    // A save that hangs: the server is waking up. Say so, at most once a minute.
    let lastSlow = 0;
    setSlowRequestHandler(() => {
      if (Date.now() - lastSlow < 60_000) return;
      lastSlow = Date.now();
      this.toast(t('net.waking'));
    });
    const params = new URLSearchParams(location.search);
    const invite = params.get('invite');
    const sharedSpace = params.get('space');
    const snapshotId = params.get('snapshot');
    if (invite || sharedSpace || snapshotId) history.replaceState(null, '', location.pathname);

    RemoteRepo.config()
      .then((c) => {
        this.config = c;
        this.renderUi();
      })
      .catch(() => undefined);
    const token = auth.storedToken();
    if (token) {
      try {
        // The player's own space is asked for together with the account: one wait, not two.
        const remote = await (account ?? RemoteRepo.connect(token, invite || sharedSpace || snapshotId ? undefined : this.manifest.id));
        if (remote) this.repo = remote;
      } catch {
        this.toast(t('toast.offline'));
      }
    }
    if (snapshotId) {
      await this.openSnapshot(snapshotId);
    } else if (invite) {
      await this.acceptInvite(invite);
    } else if (sharedSpace) {
      this.openSpaceId = sharedSpace;
      if (this.repo.kind === 'local') this.repo = RemoteRepo.anonymous();
    }
    try {
      await this.reload();
    } catch (e) {
      this.handleLoadError(e);
    }
    this.arSupported = !arRefused() && (await isArSupported());
    // Download the AR code now: Chrome only starts AR within a few seconds of
    // the tap, and fetching it then can take longer on a slow connection.
    if (this.arSupported) void import('./modes/webxrAr').catch(() => undefined);
    // Other phones start with the tracking engine: 9 MB of code that takes
    // seconds to read. Once the menu is calm, unless the player saves data.
    else if (viewLadder(deviceCapabilities(false), armapWanted())[0] === 'slam' && !(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) {
      window.setTimeout(() => !this.mode && preloadSlam(), 1500);
    }
    this.renderUi();
    // Shop pictures are rendered with the game's own models (and cached), only
    // for what the shop shows: one picture per kind of tree, owned items too.
    const owned = new Set([...Object.keys(this.inventory), ...(this.snapshot?.placements ?? []).map((p) => p.itemDefId)]);
    const covers = new Set<string>();
    const wanted = this.manifest.catalog.filter((def) => {
      if ((def.retired || def.shopHidden) && !owned.has(def.id)) return false;
      const v = variantOf(def);
      if (!v) return true;
      if (covers.has(v.group)) return owned.has(def.id);
      covers.add(v.group);
      return true;
    }).map((def) => {
      const v = variantOf(def);
      return v && !owned.has(def.id) ? groupCover(this.manifest.catalog, v.group) : def;
    });
    // Drawing the pictures is heavy: on a phone it waits until the shop is
    // opened or the menu has been idle for a while, so the start stays smooth.
    let started = false;
    this.startThumbs = () => {
      if (started) return;
      started = true;
      void renderThumbnails(this.engine, [...new Map(wanted.map((d) => [d.id, d])).values()], 160, (id, url) => {
        this.thumbs.set(id, url);
        const img = document.querySelector<HTMLElement>(`#catalog .card[data-def="${id}"] .icon`);
        if (img) {
          const pic = document.createElement('img');
          pic.src = url;
          pic.alt = '';
          img.style.color = '';
          img.classList.remove('pending');
          img.replaceChildren(pic);
        }
      })
        .then(() => this.renderUi())
        .catch((e) => console.warn(e));
    };
    if (!PHONE) this.startThumbs();
    else window.setTimeout(() => this.startThumbs?.(), 7000);
  }

  // ---------- data ----------

  private async reload(): Promise<void> {
    await this.reloadScene();
    // What the player just did may have finished a daily quest.
    if (!this.viewingSnapshot) void this.quests.refresh();
  }

  private async reloadScene(): Promise<void> {
    if (this.viewingSnapshot && this.snapshot) {
      this.syncScene();
      this.resubscribe();
      this.renderUi();
      return;
    }
    // The space, the coins and the inventory at once: one wait for the server instead of three
    // (this runs after every change the player makes, not only at start).
    const anon = this.repo.kind === 'remote' && this.repo.userId === 'anon';
    const [snap, wallet, inventory] = await Promise.all([
      this.openSpaceId && this.repo.loadSpace ? this.repo.loadSpace(this.openSpaceId) : this.repo.loadMySpace(this.manifest.id),
      anon ? Promise.resolve({ coins: 0 }) : this.repo.wallet(),
      this.repo.inventory(),
    ]);
    // Another space (or someone else's): what was done in the last one can't be undone here.
    if (this.snapshot?.space.id !== snap.space.id) this.history.clear();
    this.snapshot = snap;
    this.role = snap.role;
    this.coins = wallet.coins;
    this.inventory = inventory;
    this.syncScene();
    if (this.controller.selectedId && !snap.placements.some((p) => p.id === this.controller.selectedId && p.status === 'placed')) {
      this.controller.select(null);
    }
    this.resubscribe();
    this.renderUi();
  }

  /**
   * Draws the space. Behind the menu an empty space shows a decorated example
   * tree instead, so a new player sees what they can build; it is never saved.
   */
  private syncScene(): void {
    const real = this.snapshot?.placements ?? [];
    const empty = !real.some((p) => p.status === 'placed');
    const showDemo = !this.mode && empty && !this.viewingSnapshot && !this.openSpaceId;
    this.renderer.sync(showDemo ? this.demoPlacements() : real);
    // Items may have moved: the shadows are redrawn once.
    this.environment.shadowsDirty(400);
  }

  private demoCache: Placement[] | null = null;

  private demoPlacements(): Placement[] {
    if (this.demoCache) return this.demoCache;
    const cat = this.manifest.catalog.filter((d) => d.visual.kind === 'procedural' && !d.retired && !d.shopHidden);
    const tree = cat.find((d) => d.id === this.manifest.centrepieceItemId) ?? cat.find((d) => (d.hangSlots?.length ?? 0) > 0);
    const out: Placement[] = [];
    const make = (def: ItemDef, pos: { x: number; y: number; z: number }, yaw = 0, parentId: string | null = null, slotIndex: number | null = null): string => {
      const id = `demo-${out.length}`;
      out.push({
        id,
        spaceId: 'demo',
        itemDefId: def.id,
        parentId,
        slotIndex,
        pos,
        rot: quatFromYaw(yaw),
        scale: 1,
        status: 'placed',
        placedBy: 'demo',
        version: 1,
        updatedAt: '',
      });
      return id;
    };
    if (tree) {
      const treeId = make(tree, { x: 0, y: 0, z: 0 });
      const hang = cat.filter((d) => d.placement === 'hang');
      const star = hang.find((d) => /star/.test(d.id));
      // Toys go on branches; one spiral of lights goes round the tree.
      const balls = hang.filter((d) => d !== star && !isWrapItem(d));
      const spiral = hang.find((d) => isWrapItem(d) && d.components?.light);
      const slots = tree.hangSlots!;
      if (star) make(star, { ...slots[0]! }, 0, treeId, 0);
      for (let i = 1; i < slots.length && balls.length; i += 2) {
        if (isWrapSlot(slots[i]!)) continue;
        make(balls[i % balls.length]!, { ...slots[i]! }, 0, treeId, i);
      }
      const wrap = slots.findIndex((s) => isWrapSlot(s));
      if (spiral && wrap >= 0) make(spiral, { ...slots[wrap]! }, 0, treeId, wrap);
    }
    // Around it: presents and decorations, not more trees or garlands.
    const floor = cat.filter((d) => d.placement === 'floor' && !d.hangSlots?.length && !d.components?.rope);
    const spots = [
      { x: 1.1, z: -0.9, yaw: 0.4 },
      { x: -1.2, z: -0.7, yaw: -0.3 },
      { x: 2.3, z: 0.4, yaw: -0.8 },
      { x: -2.2, z: 0.6, yaw: 0.9 },
      { x: 0.3, z: -1.6, yaw: 0.1 },
    ];
    spots.forEach((s, i) => {
      const d = floor[i];
      if (d) make(d, { x: s.x, y: 0, z: s.z }, s.yaw);
    });
    this.demoCache = out;
    return out;
  }

  /** Live updates from other players: reload the space when it changes. */
  private resubscribe(): void {
    const id = this.viewingSnapshot ? null : (this.snapshot?.space.id ?? null);
    if (id === this.subscribedTo) return;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.subscribedTo = id;
    this.presence = [];
    this.community.onSpaceOpened();
    if (!id || !this.repo.subscribe) return;
    this.unsubscribe = this.repo.subscribe(id, (e) => {
      if (e.type === 'presence') {
        this.presence = e.users;
        this.renderUi();
      } else if (e.type === 'tip') {
        // The owner hears it live; the others see the coins fly.
        if (this.role === 'owner') {
          this.toast(t('tip.received', { name: e.from, n: e.amount }), 'reward');
          void this.repo.wallet().then((w) => {
            this.coins = w.coins;
            this.renderCoins();
          });
        }
      } else if (e.type === 'deleted') {
        this.toast(t('toast.spaceDeleted'));
        this.openSpaceId = null;
        void this.reload().catch((err) => this.handleLoadError(err));
      } else {
        void this.queueReload();
      }
    });
  }

  /** Coalesces bursts of change events; never reloads in the middle of an action. */
  private async queueReload(): Promise<void> {
    if (this.reloadQueued) return;
    this.reloadQueued = true;
    await new Promise((r) => setTimeout(r, 150));
    while (this.busy) await new Promise((r) => setTimeout(r, 100));
    this.reloadQueued = false;
    await this.reload().catch(() => undefined);
  }

  private handleLoadError(e: unknown): void {
    console.error(e);
    const code = e instanceof RepoError ? e.code : '';
    this.toast(
      code === 'forbidden' || code === 'unauthorized'
        ? t('toast.noAccess')
        : code === 'not_found'
          ? t('toast.notFound')
          : t('toast.loadFailed'),
    );
    if (this.openSpaceId) {
      this.openSpaceId = null;
      if (this.repo instanceof RemoteRepo && !this.repo.token) this.repo = this.guest;
      void this.reload().catch(() => undefined);
    }
  }

  // ---------- snapshots & photos ----------

  private async openSnapshot(id: string): Promise<void> {
    try {
      const s = await RemoteRepo.getSnapshot(id);
      this.viewingSnapshot = { id: s.id, title: s.title, authorName: s.authorName };
      this.role = 'viewer';
      this.snapshot = {
        space: {
          id: `snapshot:${s.id}`,
          ownerId: '',
          module: s.module,
          title: s.title,
          anchor: null,
          room: null,
          radiusM: this.manifest.limits.radiusM,
          visibility: 'link',
          maxItems: this.manifest.limits.maxItems,
          version: 1,
        },
        placements: s.placements,
        role: 'viewer',
      };
    } catch {
      this.toast(t('toast.snapshotNotFound'));
    }
  }

  /** Opens a space from the leaderboard or a link. */
  private async openSpace(id: string): Promise<void> {
    this.viewingSnapshot = null;
    this.openSpaceId = id;
    if (this.repo.kind === 'local') this.repo = RemoteRepo.anonymous();
    try {
      await this.reload();
      this.toast(t('toast.opened', { title: this.snapshot?.space.title ?? '' }));
    } catch (e) {
      this.handleLoadError(e);
    }
  }

  private async watchAd(): Promise<void> {
    const r = this.remote;
    if (!r || !this.config || this.busy) return;
    this.busy = true;
    this.toast(t('toast.adLoading'));
    try {
      const res = await watchRewardedAd(r, this.config);
      if (res.ok) {
        this.coins = res.coins;
        this.renderUi();
        this.toast(t('toast.adReward', { n: res.reward }), 'reward');
        track('ad_reward', { reward: res.reward });
      } else {
        this.toast(
          res.reason === 'daily_limit'
            ? t('toast.adLimit')
            : res.reason === 'not_confirmed'
              ? t('toast.adNotConfirmed')
              : t('toast.adUnavailable'),
        );
      }
    } finally {
      this.busy = false;
      await this.reload().catch(() => undefined);
    }
  }

  private async closeSnapshot(): Promise<void> {
    this.viewingSnapshot = null;
    this.snapshot = null;
    this.openSpaceId = null;
    if (!this.remote) this.repo = this.guest;
    await this.reload().catch((e) => this.handleLoadError(e));
  }

  /** Renders a clean frame (no ghost, no selection) and returns the photo. */
  private async takePhoto(): Promise<HTMLCanvasElement | null> {
    const mode = this.mode;
    if (!mode) return null;
    this.controller.cancel();
    const selected = this.controller.selectedId;
    this.controller.select(null);
    // The camera view is drawn at reduced resolution for speed: a photo deserves
    // full sharpness, so for a couple of frames the canvas renders at up to 2.2×.
    const prevScale = this.engine.getHardwareScalingLevel();
    const sharp = 1 / Math.min(window.devicePixelRatio || 1, 2.2);
    const cap = this.frameCap;
    try {
      if (sharp < prevScale) {
        this.frameCap = 0;
        this.engine.setHardwareScalingLevel(sharp);
        await new Promise<void>((r) => {
          let n = 0;
          const o = this.engine.onEndFrameObservable.add(() => {
            if (++n >= 3) {
              this.engine.onEndFrameObservable.remove(o);
              r();
            }
          });
        });
      }
      this.scene.render();
      flash();
      return await capturePhoto({
        engine: this.engine,
        canvas: this.canvas,
        camera: mode.camera,
        mode: mode.kind,
        video: mode.kind === 'camera' || mode.kind === 'armap' ? $<HTMLVideoElement>('camera-bg') : null,
      });
    } finally {
      if (this.engine.getHardwareScalingLevel() !== prevScale) this.engine.setHardwareScalingLevel(prevScale);
      this.frameCap = cap;
      if (selected) this.controller.select(selected);
    }
  }

  private async savePhoto(): Promise<void> {
    const photo = await this.takePhoto();
    if (!photo) return;
    const result = await shareOrDownload(await toBlob(photo), `virtual-world-${Date.now()}.jpg`, t('photo.shareTitle'));
    track('photo', { result: String(result), mode: this.mode?.kind ?? null });
    if (result === 'downloaded') this.toast(t('photo.saved'));
    // Only native WebXR keeps the camera picture away from the page.
    if (this.mode?.kind === 'ar') this.toast(t('photo.cameraNote'));
  }

  private videoClip: Blob | null = null;

  /** Records a few seconds of what the player sees, then offers to share it. */
  private async recordVideo(): Promise<void> {
    const mode = this.mode;
    $('share-panel').hidden = true;
    // Native WebXR draws outside the page canvas: nothing to record there.
    if (!mode || mode.kind === 'ar' || !canRecordVideo()) {
      this.toast(t('video.unsupported'), 'error');
      return;
    }
    this.controller.cancel();
    this.controller.select(null);
    $('rec').hidden = false;
    sfx.play('start');
    try {
      this.videoClip = await recordClip({
        canvas: this.canvas,
        video: mode.kind === 'camera' || mode.kind === 'armap' ? $<HTMLVideoElement>('camera-bg') : null,
        seconds: 6,
        onTick: (left) => ($('rec-left').textContent = String(left)),
      });
    } catch (e) {
      reportError(e, 'video');
      this.toast(t('video.unsupported'), 'error');
      return;
    } finally {
      $('rec').hidden = true;
    }
    track('video', { mode: mode.kind, kb: Math.round(this.videoClip.size / 1024) });
    const preview = $<HTMLVideoElement>('video-preview');
    if (preview.src) URL.revokeObjectURL(preview.src);
    preview.src = URL.createObjectURL(this.videoClip);
    $('video-panel').hidden = false;
    sfx.play('reward');
  }

  private async sendVideo(): Promise<void> {
    if (!this.videoClip) return;
    const ext = this.videoClip.type.includes('mp4') ? 'mp4' : 'webm';
    const result = await shareOrDownload(this.videoClip, `virtual-world-${Date.now()}.${ext}`, t('photo.shareTitle'));
    track('share', { kind: 'video', result });
    if (result === 'downloaded') this.toast(t('photo.saved'));
  }

  private async shareSnapshot(): Promise<void> {
    if (!this.snapshot || this.viewingSnapshot) return;
    if (!this.remote && !(await this.login(t('snapshot.login')))) return;
    const photo = await this.takePhoto();
    try {
      const snap = await this.remote!.createSnapshot(this.snapshot.space.id, photo ? previewDataUrl(photo) : null);
      const url = `${location.origin}${location.pathname}?snapshot=${snap.id}`;
      track('share', { kind: '3d' });
      const input = $<HTMLInputElement>('snapshot-link');
      input.value = url;
      input.hidden = false;
      input.select();
      const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
      if (nav.share) await nav.share({ title: t('snapshot.shareTitle'), url }).catch(() => undefined);
      else await navigator.clipboard.writeText(url).then(() => this.toast(t('snapshot.copied'))).catch(() => undefined);
    } catch (e) {
      this.toast(this.errorText(e));
    }
  }

  // ---------- account ----------

  private get remote(): RemoteRepo | null {
    return this.repo instanceof RemoteRepo && this.repo.token ? this.repo : null;
  }

  private async login(note?: string): Promise<boolean> {
    const token = await openAuth(note);
    if (!token) return false;
    const remote = await RemoteRepo.connect(token);
    if (!remote) return false;
    this.repo = remote;
    this.subscribedTo = null;
    track('login');
    if (this.guest.hasDraft()) {
      try {
        const r = await remote.importGuest(this.guest.draft());
        this.guest.reset();
        this.toast(r.skipped ? t('toast.importedSkipped', { n: r.imported, skipped: r.skipped }) : t('toast.imported', { n: r.imported }));
      } catch (e) {
        // Already imported earlier: keep the account as is.
        if (!(e instanceof RepoError)) throw e;
        this.guest.reset();
      }
    } else {
      this.toast(t('toast.signedIn', { name: remote.me?.user.displayName ?? '' }));
    }
    await this.reload();
    return true;
  }

  private async logout(): Promise<void> {
    const r = this.remote;
    if (r?.token) await auth.logout(r.token);
    this.repo = this.guest;
    this.openSpaceId = null;
    this.subscribedTo = null;
    await this.reload();
    this.toast(t('toast.signedOut'));
  }

  private async acceptInvite(token: string): Promise<void> {
    if (!this.remote && !(await this.login(t('toast.inviteLogin')))) return;
    try {
      const r = await this.remote!.acceptInvite(token);
      this.openSpaceId = r.spaceId;
      this.toast(t('toast.inviteAccepted', { role: t(ROLE_KEYS[r.role]) }));
    } catch {
      this.toast(t('toast.inviteInvalid'));
    }
  }

  /** Whether the current player may move or store this placement. */
  private canChange(p: Placement): boolean {
    if (this.role === 'owner' || this.role === 'editor') return true;
    return this.role === 'contributor' && p.placedBy === this.repo.userId;
  }

  private get canPlace(): boolean {
    return this.role !== 'viewer' && this.repo.userId !== 'anon';
  }

  private def(id: string): ItemDef | undefined {
    return this.defs(id);
  }

  // ---------- modes ----------

  /**
   * A touch more cartoon in the 3D world; closer to real lighting, softer
   * outlines and firmer contact shadows over the camera picture.
   */
  private setRealWorldLook(real: boolean): void {
    this.environment.setRealWorld(real);
    ToonPlugin.realism = real ? 1 : 0.4;
    setOutlineStyle(this.scene, real);
    this.renderer.setRealWorld(real);
    this.magic.setRealWorld(real);
    // Over the camera the phone also runs tracking: fewer pixels and no glow
    // keep it smooth. A phone screen at ~1.3 pixels per point still looks sharp
    // over a camera picture; the 3D world gets up to 2.
    this.realLook = real;
    this.applyDrawCost();
    // Tracking in the page and the gyro camera run at a steady 30 fps; on a
    // phone the menu scene does too (it only turns slowly) to spare the battery.
    this.frameCap = (real && this.mode?.kind !== 'ar') || (!real && PHONE) ? 1000 / 30 : 0;
    document.body.classList.toggle('real', real);
    this.nearby.setRealWorld(real);
    // Over the camera the shop starts folded, so the room stays in view.
    this.drawerOpen = false;
  }

  private realLook = false;

  /**
   * Glow and resolution for the current view and quality tier; again whenever
   * the tier steps down. Over the camera a little softer and without glow (the
   * phone also runs tracking); the menu and the 3D world as the tier allows.
   */
  private applyDrawCost(midSession = false): void {
    const real = this.realLook;
    const tier = Quality.tier;
    this.glow.blurKernelSize = tier === 2 ? 48 : tier === 1 ? 32 : 16;
    this.glow.isEnabled = !real || tier >= 2;
    // Native AR draws into ARCore's own buffer: resizing the canvas mid-session would gain nothing.
    if (midSession && this.mode?.kind === 'ar') return;
    const dpr = window.devicePixelRatio || 1;
    const k = real ? Math.min(1.3, Quality.renderScale) : Quality.renderScale;
    this.engine.setHardwareScalingLevel(1 / Math.min(dpr, k));
  }

  private readonly wallGrid: WallGrid;
  private readonly steadyAim = new SteadyAim();
  private lastFrame = 0;
  private startThumbs: (() => void) | null = null;

  private startRenderLoop(): void {
    this.engine.stopRenderLoop();
    this.engine.runRenderLoop(() => {
      if (!this.scene.activeCamera) return;
      // The full-screen shop hides the 3D view: nothing to draw, the list
      // scrolls smoothly and the battery rests. (Not over the camera: AR
      // sessions expect a frame every time.)
      if (this.drawerOpen && !document.body.classList.contains('real')) return;
      const now = performance.now();
      // A frame budget a little under the cap absorbs the display's timing jitter.
      if (this.frameCap && now - this.lastFrame < this.frameCap - 4) return;
      // Camera in the page: one drawing per camera picture, never two on the same one.
      if (this.mode instanceof SlamMode && !this.mode.takeFrame()) return;
      this.lastFrame = now;
      this.scene.render();
      metrics?.drawn(performance.now() - now);
    });
  }

  /** The best real-world view this device offers, or null (desktop). */
  private realKind(): ModeKind | null {
    const best = viewLadder(deviceCapabilities(this.arSupported), false)[0]!;
    return best === '3d' ? null : best;
  }

  /**
   * One button for everyone. On a phone: real AR, else the camera with the
   * gyroscope; if the camera can't open, the player is told why instead of
   * being dropped into 3D silently. Computers get the 3D view.
   */
  private async play(): Promise<void> {
    // A second tap while the camera is starting (or already running) would
    // ask for a second AR session and take the camera from the first.
    if (this.starting || this.mode?.needsAnchor) return;
    this.starting = true;
    try {
      await this.playNow();
    } finally {
      this.starting = false;
    }
  }
  private starting = false;

  private async playNow(): Promise<void> {
    track('play_click');
    sfx.unlock();
    sfx.play('start');
    $('camera-panel').hidden = true;
    const ladder = this.viewingSnapshot ? (['3d'] as ModeKind[]) : viewLadder(deviceCapabilities(this.arSupported), armapWanted());
    if (ladder[0] === '3d') {
      await this.enter('3d');
      return;
    }
    await this.enterReal(ladder);
  }

  /**
   * Best real-world view first: native AR (ARCore phones), then world
   * tracking in the page (iPhone, Android without ARCore), then the camera
   * with the gyroscope only (see viewLadder). AR Map comes first when it is
   * switched on with ?armap=1; if it can't start, the usual order follows.
   */
  private async enterReal(ladder: readonly ModeKind[]): Promise<void> {
    if (ladder.includes('armap')) {
      const err = await this.enter('armap');
      if (!err) return;
      if (isCameraBlocked(err)) {
        this.showCameraHelp(err);
        return;
      }
    }
    if (ladder.includes('ar')) {
      const arErr = await this.enter('ar');
      if (!arErr) return;
      this.arFail = `${(arErr as { name?: string })?.name ?? '?'}: ${errText(arErr)}`.slice(0, 120);
      // AR glasses: the 3D view works with their pointer; AR stays on phones for now.
      if ((arErr as { name?: string })?.name === 'NoOverlayError') {
        this.toast(t('ar.headset'), undefined, 6000);
        await this.enter('3d');
        return;
      }
      // Chrome waited too long after the tap: a second tap starts AR at once
      // (its code is downloaded by now), better than the slow camera fallback.
      if (/user activation/i.test(String((arErr as Error)?.message ?? ''))) {
        this.toast(t('toast.tapAgain'));
        return;
      }
      // Another AR session still holds the camera: nothing else can open it now.
      if ((arErr as { name?: string })?.name === 'InvalidStateError') {
        this.toast(t('toast.tapAgain'));
        return;
      }
      // ARCore is missing or out of date: say how to get full AR, meanwhile
      // the camera in the page still works.
      // It will refuse again: the next days start with the page's own tracking.
      if ((arErr as { arcore?: boolean })?.arcore) {
        this.arcoreHint = true;
        this.arSupported = false;
        noteArRefused();
      }
      // ARCore lets go of the camera a moment after a failed start.
      await new Promise((r) => window.setTimeout(r, 600));
    }
    const slamErr = await this.enter('slam');
    if (!slamErr && this.arcoreHint) {
      this.arcoreHint = false;
      this.toast(t('ar.updateArcore'), undefined, 9000);
    }
    if (!slamErr) return;
    // The browser doesn't answer: the simpler camera mode would wait behind the same request.
    if (isCameraStuck(slamErr)) {
      this.showCameraHelp(slamErr);
      return;
    }
    // A blocked camera won't open in the simpler mode either.
    if (isCameraBlocked(slamErr)) {
      this.showCameraHelp(slamErr);
      return;
    }
    let err = await this.enter('camera');
    // Busy for a moment (the tracker or ARCore still letting go): once more.
    if (err && !isCameraBlocked(err) && !isCameraStuck(err)) {
      await new Promise((r) => window.setTimeout(r, 900));
      err = await this.enter('camera');
    }
    if (err) this.showCameraHelp(err);
  }
  private arcoreHint = false;
  private cameraStuck = false;
  /** Why native AR didn't start on this phone, for ?debug=1. */
  private arFail = '';

  /** Why the camera didn't open, and what the player can do about it. */
  private showCameraHelp(err: unknown): void {
    const cause = (err as { cause?: unknown })?.cause ?? err;
    const name = (cause as { name?: string })?.name ?? '';
    const app = inAppBrowser();
    $('camera-reason').textContent = app
      ? t('cam.inapp', { app })
      : name === 'NotAllowedError' || name === 'SecurityError'
        ? t('cam.denied')
        : isCameraStuck(err)
          ? t('cam.stuck')
          : t('cam.failed');
    this.cameraStuck = isCameraStuck(err);
    $('btn-camera-copy').hidden = !app;
    $('btn-arcore').hidden = !this.arcoreHint || !!app;
    this.arcoreHint = false;
    $('camera-panel').hidden = false;
    sfx.play('error');
  }

  /** Switches to a view; returns the error if it couldn't start, otherwise null. */
  private async enter(kind: ModeKind): Promise<unknown> {
    // Sessions in the real world are measured (see metrics.ts).
    if (kind === 'ar' || kind === 'slam' || kind === 'camera' || kind === 'armap') startMetrics(kind);
    try {
      if (kind !== '3d' && kind !== 'room') {
        // Must run inside the tap handler on iOS: both requests start together.
        const [ok] = await Promise.all([requestOrientationPermission(), kind === 'ar' ? true : requestMotionPermission()]);
        if (!ok && kind === 'camera') this.toast(t('sensors.denied'));
      }
      this.rememberSlamPlacement();
      this.room.flushBackground();
      this.mode?.dispose();
      this.mode = null;
      if (kind === '3d') {
        this.mode = new View3D(this.scene, this.canvas);
      } else if (kind === 'room') {
        const space = this.snapshot?.space;
        const room = space?.room;
        if (!space || !room?.photos.length) throw new Error('no room photos');
        const { RoomView } = await import('./modes/roomView');
        const view = await RoomView.create(this.scene, room.photos, (n) => this.repo.roomPhotoUrl(space.id, n, room.updatedAt));
        view.onPhoto = (i, total) => {
          $('room-nav-count').textContent = `${i + 1} / ${total}`;
        };
        view.onPhoto(0, view.count);
        this.mode = view;
      } else if (kind === 'slam') {
        this.toast(t('toast.startingCamera'));
        this.mode = await SlamMode.create(this.scene);
      } else if (kind === 'camera') {
        this.mode = await CameraGyroMode.create(this.scene, $<HTMLVideoElement>('camera-bg'));
      } else if (kind === 'armap') {
        // ar-map platform tracking (printed marker on the floor); its SDK is downloaded only here.
        this.toast(t('toast.startingCamera'));
        const { ArMapMode } = await import('./modes/arMap');
        const am = await ArMapMode.create(this.scene, $<HTMLVideoElement>('camera-bg'));
        am.onHint = (h) => {
          this.armapHint = h;
          this.renderGuide();
        };
        this.armapHint = 'armap.find';
        this.mode = am;
      } else {
        // WebXR code is only downloaded on phones that offer it.
        const { WebXrArMode } = await import('./modes/webxrAr');
        const ar = await WebXrArMode.create(this.scene, $('ui'), (e) => {
          // The full set failed on this phone: started again with the basic one.
          reportError(e, 'start-ar-extras');
          track('ar_extras_fail', { reason: errText(e) });
        });
        // Ending the session from the system UI takes the player back to the menu.
        ar.onEnded = () => {
          if (this.mode === ar) void this.exit();
        };
        this.mode = ar;
      }
    } catch (e) {
      console.error(e);
      if (kind === '3d') reportError(e, 'start-3d');
      track('mode_fail', { kind, reason: errText(e) });
      dropMetrics();
      if (kind === 'ar') reportError(e, 'start-ar');
      this.mode = null;
      this.scene.activeCamera = this.menuCam;
      if (kind === '3d' || kind === 'room') this.toast(t('toast.startFailed'));
      return e ?? new Error('failed');
    }
    this.mode.onTap = () => void this.handleTap();
    const started = this.mode;
    started.onCameraLost = () => {
      if (this.mode !== started) return;
      track('mode_fail', { kind, reason: 'camera lost' });
      void this.exit().then(() => this.showCameraHelp(new Error('camera lost')));
    };
    track('mode_start', { kind, sdk: sdkModeOf(kind) });
    this.syncScene();
    const real = this.mode.needsAnchor;
    this.setRealWorldLook(real || kind === 'room');
    if (kind === 'room') this.scene.clearColor = new Color4(0.07, 0.08, 0.13, 1);
    this.root.position.setAll(0);
    this.root.rotation.setAll(0);
    this.originAhead = null;
    this.pinnedHere = false;
    this.aligned = false;
    this.floorLocked = false;
    this.floorSeenAt = null;
    this.placedThisSession = false;
    this.rootExact = false;
    const mode0 = this.mode;
    this.manual = { ...NO_MANUAL };
    const back = this.mode instanceof SlamMode && this.mode.resumed ? this.slamPlacement : null;
    if (back) {
      // Same tracking session as before: the space goes back exactly where it was.
      this.root.position.set(back.x, back.y, back.z);
      this.root.rotation.set(0, back.rotY, 0);
      this.originAhead = back.originAhead;
      this.pinnedHere = back.pinned;
      this.aligned = true;
    }
    if (real) {
      this.compass.start();
      this.gps.start();
      this.startNearby();
      // Give the compass and GPS a moment, then line the space up.
      // Never after the player has put something down: that would move it.
      // The saved room brings the tree back exactly; otherwise offer to set it up.
      // No room scan up front: pictures of the room are taken quietly while decorating.
      if (kind === 'ar') {
        this.room.onEnterAr();
        this.room.startBackground();
      }
      // With AR Map the marker says where the space stands (placeAtMarkerTick).
      this.markerSeenAt = null;
      if (!back && kind !== 'armap') window.setTimeout(() => !this.placedThisSession && !this.room.active && this.mode === mode0 && this.align(false), 1500);
      // No modal over the camera: the tree's spot is saved with the first item.
      if (kind === 'camera') this.toast(t('scan.camera'));
    }
    $('start').hidden = true;
    this.renderUi();
    return null;
  }

  private async exit(): Promise<void> {
    endMetrics();
    // Leaving mid-glide: the root is where it was going.
    if (this.rootGlide) {
      this.root.position.copyFrom(this.rootGlide.pos);
      this.root.rotation.y = this.rootGlide.yaw;
      this.rootGlide = null;
    }
    this.room.flushBackground();
    this.room.cancel();
    this.root.setEnabled(true);
    this.ropes.cancel();
    this.controller.cancel();
    this.controller.select(null);
    this.rememberSlamPlacement();
    const m = this.mode;
    this.mode = null;
    m?.dispose();
    this.stopNearby();
    this.compass.dispose();
    this.gps.dispose();
    $('anchor-panel').hidden = true;
    for (const id of ['photo-panel', 'share-panel', 'rate-panel']) $(id).hidden = true;
    $('start').hidden = false;
    this.setRealWorldLook(false);
    this.root.position.setAll(0);
    this.root.rotation.setAll(0);
    this.scene.activeCamera = this.menuCam;
    this.syncScene();
    this.renderUi();
  }

  // ---------- anchor & alignment ----------

  /** AR Map: when the marker was first seen in this session. */
  private markerSeenAt: number | null = null;

  /**
   * AR Map: once the marker is found the space is put where it stood beside
   * this marker last time; the first time, on the marker, turned by the
   * compass. GPS has no say here: the marker is far more exact.
   */
  private placeAtMarkerTick(): void {
    const mode = this.mode;
    const space = this.snapshot?.space;
    if (mode?.kind !== 'armap' || this.aligned || !space || !canTrustPose(mode)) return;
    const now = performance.now();
    this.markerSeenAt ??= now;
    const saved = (mode as ArMapMode).anchors.load(space.id);
    // The compass may need a moment for its first reading.
    if (!saved && this.compass.heading() === null && now - this.markerSeenAt < 1500) return;
    this.originAhead = saved ? { x: saved.x, z: saved.z } : { x: 0, z: 0 };
    this.pinnedHere = true;
    if (saved) {
      this.root.position.set(saved.x, mode.floorY(), saved.z);
      this.root.rotation.set(0, saved.yaw, 0);
      this.aligned = true;
      this.placeNearby();
      this.renderUi();
    } else {
      this.align(false);
    }
  }

  /** AR Map: remembers where the space stands beside the marker. */
  private keepMarkerSpot(): void {
    const mode = this.mode;
    const space = this.snapshot?.space;
    if (mode?.kind !== 'armap' || !this.aligned || !space) return;
    (mode as ArMapMode).anchors.save(space.id, { x: this.root.position.x, z: this.root.position.z, yaw: this.root.rotation.y });
  }

  /**
   * While the phone doesn't know where it is, items would slide over the
   * camera picture with every move: nothing is drawn until it does again.
   * Their own places are never touched. Done on the camera, so it can't clash
   * with what hides single items or whole spaces for other reasons.
   */
  private hideUntrusted(): void {
    const mode = this.mode;
    if (!mode) return;
    metrics?.trackingState(mode.worldTracking?.() ?? 'tracking');
    const show = canTrustPose(mode) && (mode.kind !== 'armap' || this.aligned);
    const mask = show ? 0x0fffffff : 0;
    if (mode.camera.layerMask !== mask) mode.camera.layerMask = mask;
  }

  /** Lines the space up with the real world using the compass and GPS. */
  private align(announce: boolean): void {
    const mode = this.mode;
    if (!mode?.needsAnchor) return;
    const anchor = this.snapshot?.space.anchor ?? null;
    const heading = this.compass.heading();
    const forward = mode.camera.getDirection(Vector3.Forward());
    const camYaw = Math.atan2(forward.x, forward.z);
    const cam = mode.camera.globalPosition;
    const offset = anchor ? playerOffset(anchor, this.gps.last) : { x: 0, z: 0, distanceM: null };
    // GPS can't tell where exactly the player stands near the tree (metres of
    // error), and the space's centre on the player's feet puts the tree inside
    // them. So near the anchor, the centre goes a couple of metres in front of
    // where the phone looked first, and stays there for this session.
    let camPos = { x: cam.x, z: cam.z };
    if (this.pinnedHere && this.originAhead) {
      camPos = this.originAhead;
      offset.x = 0;
      offset.z = 0;
    } else if (offset.x === 0 && offset.z === 0) {
      if (!this.originAhead) {
        const len = Math.hypot(forward.x, forward.z) || 1;
        this.originAhead = { x: cam.x + (forward.x / len) * AHEAD_M, z: cam.z + (forward.z / len) * AHEAD_M };
      }
      camPos = this.originAhead;
    }
    const tr = computeRootTransform({
      camYaw,
      headingDeg: heading ?? camYaw * (180 / Math.PI),
      camPos,
      playerEnu: offset,
      floorY: mode.floorY(),
      manual: this.manual,
    });
    this.root.position.set(tr.x, tr.y, tr.z);
    this.root.rotation.set(0, tr.rotY, 0);
    this.aligned = true;
    this.keepMarkerSpot();
    this.placeNearby();
    // Someone else's tree opened by link: say where it is when it's out of sight.
    if (!announce && mode.kind !== 'armap' && anchor && this.role !== 'owner' && offset.distanceM !== null && offset.distanceM > 30) {
      this.toast(t('anchor.farOther', { m: Math.round(offset.distanceM) }));
    }
    if (announce) {
      this.toast(heading === null ? t('anchor.alignManual') : t('anchor.aligned'));
    }
    this.renderAnchorStatus();
    this.renderUi();
  }

  // ---------- other players' trees around ----------

  /** In the camera: look for public trees around, again as the player walks. */
  private startNearby(): void {
    this.stopNearby();
    if (this.viewingSnapshot) return;
    const tick = (): void => {
      if (!this.mode?.needsAnchor) return;
      void this.nearby.refresh(this.gps.last, this.snapshot?.space.id ?? null);
    };
    tick();
    this.nearbyTimer = window.setInterval(tick, 4000);
  }

  private stopNearby(): void {
    window.clearInterval(this.nearbyTimer);
    this.nearbyTimer = 0;
    this.nearbyAnnounced = false;
    this.nearby.clear();
  }

  private placeNearby(): void {
    const pose = this.cameraPose();
    if (pose) this.nearby.place(pose, this.gps.last);
  }

  /**
   * Every couple of seconds: if a tree stands exactly (found by the camera)
   * and the GPS has a fresh reading, how far off that reading is goes to the
   * server (an error vector, never a position). See geo/gpsTruth.ts.
   */
  private sampleGpsTruth(): void {
    const now = Date.now();
    if (now - this.gpsTruthAt < 2000) return;
    this.gpsTruthAt = now;
    const fix = this.gps.last;
    const pose = fix ? this.cameraPose() : null;
    if (!fix || !pose) return;
    const trees = this.nearby.exactTrees();
    const own = this.snapshot?.space.anchor;
    if (this.rootExact && own && this.snapshot) trees.push({ id: this.snapshot.space.id, anchor: own, origin: { x: this.root.position.x, z: this.root.position.z } });
    for (const tree of trees) {
      const s = gpsTruthSample({
        anchor: tree.anchor,
        gps: fix,
        treeOrigin: tree.origin,
        cam: pose.cam,
        camYaw: pose.camYaw,
        headingDeg: this.compass.heading(),
        now,
      });
      if (s && this.gpsTruth.allow(tree.id, now)) track('gps_truth', { space: tree.id, ...s });
    }
  }

  private cameraPose(): CameraPose | null {
    const mode = this.mode;
    if (!mode?.needsAnchor) return null;
    const forward = mode.camera.getDirection(Vector3.Forward());
    const camYaw = Math.atan2(forward.x, forward.z);
    const cam = mode.camera.globalPosition;
    return {
      camYaw,
      headingDeg: this.compass.heading() ?? camYaw * (180 / Math.PI),
      cam: { x: cam.x, z: cam.z },
      floorY: mode.floorY(),
    };
  }

  private nudge(action: string): void {
    const mode = this.mode;
    if (!mode || !canTrustPose(mode)) return;
    const before = this.rootPose();
    this.nudgeOnly(action);
    this.keepMarkerSpot();
    if (this.placedThisSession || this.snapshot?.space.room) {
      this.room.rootMoved(before);
      this.rootSettled();
    }
  }

  private nudgeOnly(action: string): void {
    const mode = this.mode;
    if (!mode) return;
    const f = mode.camera.getDirection(Vector3.Forward());
    const len = Math.hypot(f.x, f.z) || 1;
    const fx = f.x / len;
    const fz = f.z / len;
    const step = 0.25;
    if (action === 'yaw-' || action === 'yaw+') {
      const d = action === 'yaw+' ? 5 : -5;
      this.manual.yawDeg += d;
      this.root.rotation.y += (d * Math.PI) / 180;
      return;
    }
    // Right of the forward direction (x, z) is (z, -x) in this left-handed frame.
    const moves: Record<string, [number, number]> = {
      fwd: [fx, fz],
      back: [-fx, -fz],
      right: [fz, -fx],
      left: [-fz, fx],
    };
    const m = moves[action];
    if (!m) return;
    this.manual.dx += m[0] * step;
    this.manual.dz += m[1] * step;
    this.root.position.x += m[0] * step;
    this.root.position.z += m[1] * step;
  }

  private openAnchorPanel(): void {
    $('anchor-panel').hidden = false;
    this.renderAnchorStatus();
  }

  private renderAnchorStatus(): void {
    const anchor = this.snapshot?.space.anchor;
    const fix = this.gps.last;
    const heading = this.compass.heading();
    if (!anchor) {
      $('anchor-status').textContent = t('anchor.intro');
    } else {
      const off = playerOffset(anchor, fix);
      $('anchor-status').textContent =
        off.distanceM === null
          ? t('anchor.locating')
          : off.distanceM < 15
            ? t('anchor.near')
            : t('anchor.far', { m: Math.round(off.distanceM) });
    }
    const chip = (text: string, ok: boolean): HTMLSpanElement => {
      const c = document.createElement('span');
      c.className = ok ? 'ok' : 'wait';
      c.textContent = text;
      return c;
    };
    $('anchor-chips').replaceChildren(
      chip(fix ? t('anchor.acc', { m: Math.round(fix.accuracyM) }) : t('anchor.sats'), !!fix && fix.accuracyM < 25),
      chip(heading === null ? t('anchor.compassOff') : t('anchor.compassOn'), heading !== null),
    );
    $<HTMLButtonElement>('btn-anchor-align').hidden = !anchor;
    const set = $<HTMLButtonElement>('btn-anchor-set');
    set.hidden = !this.canSetAnchor;
    set.textContent = anchor ? t('anchor.move') : t('anchor.setNew');
  }

  private get canSetAnchor(): boolean {
    return this.role === 'owner' || this.role === 'editor';
  }

  /** Leaving world tracking: remember where the space sits in the engine's map of the room. */
  private rememberSlamPlacement(): void {
    if (!(this.mode instanceof SlamMode)) return;
    this.slamPlacement = {
      x: this.root.position.x,
      y: this.root.position.y,
      z: this.root.position.z,
      rotY: this.root.rotation.y,
      originAhead: this.originAhead,
      pinned: this.pinnedHere,
    };
  }

  /** Puts the whole space (the tree's spot) where the player aims on the floor. */
  private moveSpaceToAim(): void {
    const p = this.mode?.needsAnchor && canTrustPose(this.mode) ? this.mode.floorPoint() : null;
    if (!p) {
      this.toast(t('hint.aim_floor'), 'error');
      return;
    }
    const before = this.rootPose();
    this.originAhead = { x: p.x, z: p.z };
    this.pinnedHere = true;
    this.manual = { ...NO_MANUAL };
    this.align(false);
    this.room.rootMoved(before);
    this.rootSettled();
    $('anchor-panel').hidden = true;
    sfx.play('pop');
    haptic(15);
    this.toast(t('anchor.movedHere'));
  }

  private rootPose(): RootPose {
    return { pos: this.root.position.clone(), yaw: this.root.rotation.y };
  }

  /**
   * The space was put in its place on purpose (first item, room found,
   * moved by hand): the floor stops being re-measured and the root is pinned
   * to an AR anchor so it doesn't drift.
   */
  private glideRoot(pos: Vector3, yaw: number): void {
    // Not pinned while it moves, or the anchor would hold it back.
    (this.mode as unknown as { unpin?: () => void } | null)?.unpin?.();
    this.floorLocked = true;
    metrics?.glide(Vector3.Distance(this.root.position, pos));
    // From now on GPS must not line the scene up again: it is going to its exact spot.
    this.placedThisSession = true;
    this.rootGlide = { pos: pos.clone(), yaw };
  }

  /** Each frame: the root glides on, but waits while the player is placing or hanging something. */
  private stepRootGlide(dt: number): void {
    const g = this.rootGlide;
    if (!g || this.controller.placing || this.ropes.state) return;
    const root = this.root;
    const k = 1 - Math.exp(-5 * Math.min(dt, 0.1));
    Vector3.LerpToRef(root.position, g.pos, k, root.position);
    const turn = Math.atan2(Math.sin(g.yaw - root.rotation.y), Math.cos(g.yaw - root.rotation.y));
    root.rotation.y += turn * k;
    if (Vector3.Distance(root.position, g.pos) < 0.003 && Math.abs(turn) < 0.002) {
      root.position.copyFrom(g.pos);
      root.rotation.y = g.yaw;
      this.rootGlide = null;
      this.rootSettled();
    }
  }

  private rootSettled(): void {
    this.floorLocked = true;
    this.placedThisSession = true;
    this.keepMarkerSpot();
    const ar = this.mode as unknown as { pinNode?: (n: TransformNode) => void } | null;
    ar?.pinNode?.(this.root);
  }

  /** Where the main tree stands in the space's frame. */
  private treeLocal(): Vector3 | null {
    const trees = (this.snapshot?.placements ?? []).filter((p) => p.status === 'placed' && !p.parentId && this.defs(p.itemDefId)?.category === 'trees');
    const p = trees[0];
    return p ? new Vector3(p.pos.x, 0, p.pos.z) : null;
  }

  private async setAnchorHere(auto = false): Promise<void> {
    if (!this.snapshot || this.busy) return;
    if (this.role !== 'owner' && this.role !== 'editor') {
      this.toast(t('anchor.ownerOnly'));
      return;
    }
    if (!this.gps.supported) {
      this.toast(t('anchor.noGps'));
      return;
    }
    this.busy = true;
    const bar = $('anchor-progress');
    bar.hidden = false;
    const fill = bar.firstElementChild as HTMLElement;
    try {
      const avg = await this.gps.sample(6000, (p, acc) => {
        fill.style.width = `${Math.round(p * 100)}%`;
        $('anchor-status').textContent = t('anchor.saving', { acc: acc ? t('anchor.savingAcc', { m: Math.round(acc) }) : t('anchor.savingSats') });
      });
      if (!avg) {
        if (!auto) this.toast(t('anchor.notFound'), 'error');
        return;
      }
      const heading = this.compass.heading();
      const space = await this.repo.setAnchor(this.snapshot.space.id, {
        lat: avg.lat,
        lng: avg.lng,
        headingDeg: heading ?? 0,
        accuracyM: avg.accuracyM,
        createdAt: new Date().toISOString(),
      });
      this.snapshot = { ...this.snapshot, space };
      // The spot is only remembered for next time. Within a session the
      // phone's own tracking is far more precise than GPS and compass, so the
      // scene stays exactly where the player put it.
      this.toast(auto ? t('anchor.autoSaved') : t('anchor.saved'), 'reward');
      $('anchor-panel').hidden = true;
    } catch (e) {
      if (!auto) this.toast(this.errorText(e));
    } finally {
      bar.hidden = true;
      fill.style.width = '0';
      this.busy = false;
      this.renderAnchorStatus();
    }
  }

  // ---------- actions ----------

  private async handleTap(): Promise<void> {
    // Nothing is visible to tap on, and the aim points nowhere real.
    if (!canTrustPose(this.mode)) {
      this.nudgeGuide();
      return;
    }
    if (this.room.onTap()) return;
    if (this.room.active) return;
    if (this.ropes.state) {
      if (this.ropes.state.needWall) this.markWall();
      else this.attachRope();
      return;
    }
    if (this.controller.placing) {
      await this.confirmPlacing();
      return;
    }
    // Over the camera the crosshair aims, but a tap on an item means "this one".
    const id = (this.mode?.aimsWithCentre ? this.controller.pickAtPointer() : null) ?? this.controller.pickAtAim();
    const next = id === this.controller.selectedId ? null : id;
    if (next) {
      sfx.play('select');
      haptic(8);
      const node = this.renderer.nodeOf(next);
      if (node) {
        const at = node.getAbsolutePosition().clone();
        at.y += 0.15;
        this.magic.burst(at, '#cfe8ff');
      }
    }
    this.controller.select(next);
  }

  private async startPlacing(def: ItemDef, moving: Placement | null = null): Promise<void> {
    if (!this.mode) return;
    if (!this.renderer.isReady(def)) {
      this.toast(t('toast.unpacking'));
      await this.renderer.ensure(def, true);
      if (!this.mode) return;
    }
    if (!this.canPlace) {
      this.toast(this.repo.userId === 'anon' ? t('toast.loginToDecorate') : t('toast.viewOnly'), 'error');
      return;
    }
    if (!moving && this.coins < def.price && (this.inventory[def.id] ?? 0) === 0) {
      this.toast(t('toast.noCoins'), 'error');
      return;
    }
    sfx.play('tap');
    // The shop covers the screen: close it so the player sees where the item goes.
    this.drawerOpen = false;
    const spec = ropeSpec(def);
    if (spec) {
      this.controller.cancel();
      const had = (moving?.state as { length?: number } | undefined)?.length;
      if (moving && had) this.startRope(def, had, moving);
      else this.askRopeLength(def);
      return;
    }
    this.ropes.cancel();
    this.controller.start(def, moving);
  }

  private async confirmPlacing(): Promise<void> {
    const st = this.controller.placing;
    if (!st || !this.snapshot || this.busy) return;
    if (!st.valid || !st.candidate) {
      this.nudgeGuide();
      return;
    }
    this.busy = true;
    const c = st.candidate;
    // Where the item lands: a puff of golden stars greets it there.
    st.ghost.computeWorldMatrix(true);
    const landed = st.ghost.getAbsolutePosition().clone();
    landed.y += Math.min(0.6, st.ghost.getBoundingInfo().boundingBox.extendSizeWorld.y);
    // The first thing of the scene put down right here - a tree or anything else -
    // sets the scene's point: its spot is exact by definition.
    const firstItem = !st.moving && !(this.snapshot.placements ?? []).some((p) => p.status === 'placed') && !!this.mode?.needsAnchor;
    try {
      if (st.moving) {
        const to: Where = { pos: c.pos, rot: c.rot, parentId: c.parentId, slotIndex: c.slotIndex };
        await this.repo.move(this.snapshot.space.id, st.moving.id, to, st.moving.version);
        // A stored item put back is undone by putting it away again.
        this.history.push(st.moving.status === 'stored' ? { kind: 'place', id: st.moving.id, where: to } : { kind: 'move', id: st.moving.id, from: whereOf(st.moving), to });
        this.controller.cancel();
      } else {
        const placed = await this.repo.place(
          this.snapshot.space.id,
          { itemDefId: c.itemDefId, parentId: c.parentId, slotIndex: c.slotIndex, pos: c.pos, rot: c.rot, scale: 1, status: 'placed', placedBy: this.repo.userId },
          st.def.price,
        );
        this.history.push({ kind: 'place', id: placed.id, where: whereOf(placed) });
        track((st.def.hangSlots?.length ?? 0) > 0 ? 'tree_placed' : 'item_placed', { item: st.def.id, cat: st.def.category });
        if (!this.placedThisSession) this.rootSettled();
        if (firstItem) {
          this.rootExact = true;
          this.nearby.ownExact();
        }
        // Ornaments and small decor are usually placed in series.
        if (st.def.placement === 'floor') this.controller.cancel();
      }
      sfx.play('pop');
      haptic(18);
      this.magic.burst(landed, magicSpecOf(st.def)?.color ?? '#ffd27a');
      await this.reload();
      // The first item put down in the real world also pins the space to the map.
      if (this.mode?.needsAnchor && this.snapshot && !this.snapshot.space.anchor && this.canSetAnchor && this.gps.supported) {
        void this.setAnchorHere(true);
      }
      if (this.controller.placing && !this.controller.placing.moving && this.coins < st.def.price && (this.inventory[st.def.id] ?? 0) === 0) {
        this.controller.cancel();
      }
    } catch (e) {
      await this.onWriteError(e);
    } finally {
      this.busy = false;
    }
  }

  private errorText(e: unknown): string {
    if (!(e instanceof RepoError)) return t('err.save');
    switch (e.code) {
      case 'not_enough_coins': return t('toast.noCoins');
      case 'version_conflict': return t('err.version');
      case 'rejected': return hintText(e.reason) || t('err.rejected');
      case 'forbidden': return t('err.forbidden');
      case 'unauthorized': return t('err.unauthorized');
      case 'network': return t('err.network');
      default: return t('err.save');
    }
  }

  /** Shows the reason and, when our copy is stale, reloads the space. */
  private async onWriteError(e: unknown): Promise<void> {
    console.error(e);
    // Refusals the server explains are part of the game; anything else is a bug.
    if (!(e instanceof RepoError)) reportError(e, 'save');
    this.toast(this.errorText(e), 'error');
    if (e instanceof RepoError && (e.code === 'version_conflict' || e.code === 'rejected')) {
      if (e.code === 'version_conflict') this.controller.cancel();
      await this.reload().catch(() => undefined);
    }
  }

  /** Undo and redo replay moves and put-aways against the space as it is now. */
  private historyOps(): HistoryOps {
    const spaceId = this.snapshot!.space.id;
    const current = (id: string) => {
      const p = this.snapshot?.placements.find((x) => x.id === id);
      if (!p) throw new RepoError('not_found');
      return p;
    };
    return {
      move: async (id, where) => {
        await this.repo.move(spaceId, id, where, current(id).version);
        // The next step of the same undo needs the fresh versions.
        await this.reload();
      },
      store: async (id) => {
        await this.repo.store(spaceId, id);
        await this.reload();
      },
    };
  }

  private async undoRedo(dir: 'undo' | 'redo'): Promise<void> {
    if (!this.snapshot || this.busy || this.controller.placing || this.ropes.state) return;
    this.busy = true;
    this.controller.select(null);
    try {
      const ops = this.historyOps();
      if (dir === 'undo' ? await this.history.undo(ops) : await this.history.redo(ops)) {
        sfx.play(dir === 'undo' ? 'whoosh' : 'pop');
        haptic(12);
      }
    } catch (e) {
      await this.onWriteError(e);
    } finally {
      this.busy = false;
      this.renderUi();
    }
  }

  private async storeSelected(): Promise<void> {
    const id = this.controller.selectedId;
    if (!id || !this.snapshot || this.busy) return;
    this.busy = true;
    // What goes into storage with it (baubles on a tree), to bring it all back on undo.
    const items = subtree(this.snapshot.placements, id).map((p) => ({ id: p.id, where: whereOf(p) }));
    try {
      await this.repo.store(this.snapshot.space.id, id);
      if (items.length) this.history.push({ kind: 'store', items });
      this.controller.select(null);
      await this.reload();
      sfx.play('whoosh');
      this.toast(t('toast.stored'));
    } catch (e) {
      await this.onWriteError(e);
    } finally {
      this.busy = false;
    }
  }

  private moveSelected(): void {
    const p = this.snapshot?.placements.find((x) => x.id === this.controller.selectedId);
    const def = p ? this.def(p.itemDefId) : undefined;
    if (p && def) this.startPlacing(def, p);
  }

  // ---------- UI ----------

  private bindUi(): void {
    $('btn-play').onclick = () => void this.play();
    $('btn-exit').onclick = () => {
      sfx.play('tap');
      void this.exit();
    };
    $('btn-camera-retry').onclick = () => {
      // The unanswered request goes away only with the page.
      if (this.cameraStuck) location.reload();
      else void this.play();
    };
    $('btn-camera-3d').onclick = () => {
      $('camera-panel').hidden = true;
      void this.enter('3d');
    };
    $<HTMLInputElement>('shop-search').oninput = (e) => {
      this.shopQuery = (e.target as HTMLInputElement).value.trim().toLowerCase();
      this.renderCatalog((this.snapshot?.placements ?? []).filter((p) => p.status === 'stored'));
    };
    $('drawer-fold').onclick = () => {
      this.drawerOpen = !this.drawerOpen;
      sfx.play('tap');
      this.renderUi();
    };
    $('btn-camera-close').onclick = () => ($('camera-panel').hidden = true);
    $('btn-camera-copy').onclick = () =>
      void navigator.clipboard.writeText(location.href).then(() => this.toast(t('cam.copied'))).catch(() => undefined);
    $('btn-sound').onclick = () => {
      sfx.setMuted(!sfx.muted);
      sfx.play('tap');
      this.renderUi();
    };
    $('btn-reset').onclick = async () => {
      if (!confirm(t('toast.restartConfirm'))) return;
      this.guest.reset();
      await this.reload();
      this.toast(t('toast.restarted'));
    };
    $('btn-login').onclick = () => {
      sfx.play('tap');
      if (this.remote) $('profile-panel').hidden = false;
      else void this.login().catch((e) => this.toast(this.errorText(e), 'error'));
    };
    $('btn-profile-close').onclick = () => ($('profile-panel').hidden = true);
    $('btn-lang').onclick = () => {
      sfx.play('tap');
      this.renderLangs();
      $('lang-panel').hidden = false;
    };
    $('btn-lang-close').onclick = () => ($('lang-panel').hidden = true);
    $('btn-rope-close').onclick = () => ($('rope-panel').hidden = true);
    $('btn-video-close').onclick = () => ($('video-panel').hidden = true);
    $('btn-video-share').onclick = () => void this.sendVideo();
    $('btn-video-save').onclick = () => {
      if (!this.videoClip) return;
      const a = document.createElement('a');
      a.href = $<HTMLVideoElement>('video-preview').src;
      a.download = `virtual-world-${Date.now()}.${this.videoClip.type.includes('mp4') ? 'mp4' : 'webm'}`;
      a.click();
    };
    $('btn-logout').onclick = () => {
      $('profile-panel').hidden = true;
      void this.logout();
    };
    $('coins').onclick = () => {
      if (this.config?.ads.enabled && this.remote) void this.watchAd();
      else if (!this.remote) this.toast(t('toast.loginForCoins'));
    };
    document.querySelectorAll<HTMLButtonElement>('#ui button').forEach((b) =>
      b.addEventListener('pointerdown', () => sfx.unlock(), { passive: true }),
    );
    $('btn-my-space').onclick = () => void this.closeSnapshot();
    $('btn-photo').onclick = () => {
      $('photo-panel').hidden = false;
      $('snapshot-link').hidden = true;
    };
    $('btn-photo-close').onclick = () => ($('photo-panel').hidden = true);
    document.querySelectorAll<HTMLButtonElement>('[data-photo]').forEach((b) => {
      b.onclick = () => void (b.dataset.photo === 'save' ? this.savePhoto() : b.dataset.photo === 'video' ? this.recordVideo() : this.shareSnapshot());
    });
    $('btn-share').onclick = () => {
      $('share-panel').hidden = false;
      $('share-link').hidden = true;
      this.renderUi();
    };
    $('btn-share-close').onclick = () => ($('share-panel').hidden = true);
    document.querySelectorAll<HTMLButtonElement>('[data-visibility]').forEach((b) => {
      b.onclick = async () => {
        const r = this.remote;
        if (!r || !this.snapshot) return;
        try {
          const space = await r.setVisibility(this.snapshot.space.id, b.dataset.visibility as SpaceVisibility);
          this.snapshot = { ...this.snapshot, space };
          if (space.visibility !== 'private') this.showShareLink(`${location.origin}${location.pathname}?space=${space.id}`, t('share.viewLink'));
          this.renderUi();
        } catch (e) {
          this.toast(this.errorText(e));
        }
      };
    });
    document.querySelectorAll<HTMLButtonElement>('[data-invite]').forEach((b) => {
      b.onclick = async () => {
        const r = this.remote;
        if (!r || !this.snapshot) return;
        try {
          const role = b.dataset.invite as Exclude<Role, 'owner'>;
          const token = await r.createInvite(this.snapshot.space.id, role);
          this.showShareLink(`${location.origin}${location.pathname}?invite=${token}`, t('share.inviteLink', { role: t(ROLE_KEYS[role]) }));
        } catch (e) {
          this.toast(this.errorText(e));
        }
      };
    });
    $('btn-anchor').onclick = () => this.openAnchorPanel();
    $('btn-anchor-close').onclick = () => ($('anchor-panel').hidden = true);
    $('btn-anchor-set').onclick = () => void this.setAnchorHere();
    $('btn-anchor-here').onclick = () => this.moveSpaceToAim();
    $('btn-room-setup').onclick = () => {
      $('anchor-panel').hidden = true;
      this.room.startSetup();
    };
    $('btn-room-marker-link').onclick = () => {
      $('anchor-panel').hidden = true;
      this.room.startMarkerOnly();
    };
    $('btn-room-marker-get').onclick = () => void this.room.downloadMarker();
    $('btn-armap-print').onclick = () => {
      void import('./modes/arMap').then(({ printArMapMarker }) => printArMapMarker(t('armap.sheetTitle'), [t('armap.sheetLine1'), t('armap.sheetLine2')]));
    };
    $('btn-room-find').onclick = () => {
      $('anchor-panel').hidden = true;
      this.room.findManually();
    };
    $('btn-room-view').onclick = () => {
      sfx.unlock();
      sfx.play('start');
      void this.enter('room');
    };
    $('room-prev').onclick = () => (this.mode as unknown as { next?(s: number): void })?.next?.(-1);
    $('room-next').onclick = () => (this.mode as unknown as { next?(s: number): void })?.next?.(1);
    $('btn-anchor-align').onclick = () => {
      this.manual = { ...NO_MANUAL };
      this.align(true);
    };
    document.querySelectorAll<HTMLButtonElement>('[data-align]').forEach((b) => {
      b.onclick = () => this.nudge(b.dataset.align!);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
      b.onclick = () => {
        const tab = b.dataset.tab as 'shop' | 'storage';
        // Tapping the open tab folds the shop away; any tab opens it.
        this.drawerOpen = !(this.drawerOpen && this.tab === tab);
        this.tab = tab;
        if (this.drawerOpen && tab === 'shop') track('shop_open');
        sfx.play('tap');
        this.renderUi();
      };
    });
    this.gps.onError = (msg) => this.toast(msg);
    window.setInterval(() => {
      if (!$('anchor-panel').hidden && !this.busy) this.renderAnchorStatus();
    }, 1000);
  }

  private async showShareLink(url: string, title: string): Promise<void> {
    const input = $<HTMLInputElement>('share-link');
    input.value = url;
    input.hidden = false;
    input.select();
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
    try {
      if (nav.share) await nav.share({ title, url });
      else {
        await navigator.clipboard.writeText(url);
        this.toast(t('share.copied'));
      }
    } catch {
      /* the link stays visible in the field */
    }
  }

  private renderAccount(): void {
    const me = this.remote?.me;
    $('profile-name').textContent = me ? me.user.displayName : t('menu.guest');
    $('profile-sub').textContent = me ? t('menu.profile') : t('menu.signIn');
    if (me) $('avatar').textContent = (me.user.displayName.trim()[0] ?? '★').toUpperCase();
    else $('avatar').innerHTML = icon('user');
    $('avatar-big').textContent = me ? (me.user.displayName.trim()[0] ?? '★').toUpperCase() : '';
    $('profile-big-name').textContent = me?.user.displayName ?? '';
    $('account-status').hidden = !!me || !!this.viewingSnapshot || !!this.openSpaceId;
    $('btn-reset').hidden = this.repo !== this.guest || !this.guest.hasDraft();
    $('btn-my-space').hidden = !this.openSpaceId && !this.viewingSnapshot;
    $('sound-ico').innerHTML = icon(sfx.muted ? 'mute' : 'volume');
    const info = $('space-info');
    if (this.viewingSnapshot) {
      info.hidden = false;
      info.textContent = t('info.snapshot', { author: this.viewingSnapshot.authorName, title: this.viewingSnapshot.title });
    } else if (this.openSpaceId && this.snapshot) {
      info.hidden = false;
      info.textContent = t('info.space', { title: this.snapshot.space.title, how: t(`info.${this.role}` as Key) });
    } else {
      info.hidden = true;
    }
    const watching = !!this.viewingSnapshot || (!!this.openSpaceId && !this.canPlace);
    const real = this.realKind();
    const desktop = !real && !watching;
    $('play-label').textContent = watching ? t('menu.watch') : t('menu.play');
    // The game is played with the phone's camera; computers get the QR code only.
    $('btn-play').hidden = desktop && !this.viewingSnapshot;
    $('btn-room-view').hidden = !this.snapshot?.space.room?.photos.length || !!this.viewingSnapshot;
    $('play-icon').innerHTML = icon(watching || desktop ? 'play' : 'camera');
    $('desktop-ar').hidden = !desktop;
    if (desktop) void this.renderQr();
    document.querySelectorAll<HTMLButtonElement>('[data-visibility]').forEach((b) =>
      b.classList.toggle('selected', b.dataset.visibility === this.snapshot?.space.visibility),
    );
  }

  private renderLangs(): void {
    const list = $('lang-list');
    list.replaceChildren(
      ...LANGS.map((l) => {
        const b = document.createElement('button');
        b.className = `lang-btn${l.code === lang() ? ' selected' : ''}`;
        b.textContent = l.name;
        b.lang = l.code;
        b.onclick = async () => {
          sfx.play('select');
          await setLang(l.code, true);
          $('lang-panel').hidden = true;
          this.renderUi();
        };
        return b;
      }),
    );
  }

  private renderUi(): void {
    this.renderAccount();
    const inGame = this.mode !== null;
    const isOwnerOnline = !!this.remote && this.role === 'owner';
    $('btn-share').hidden = !(inGame && isOwnerOnline && !this.viewingSnapshot);
    $('btn-photo').hidden = !inGame;
    this.community.showButton(inGame);
    document.querySelector<HTMLButtonElement>('[data-photo=snapshot]')!.hidden = !!this.viewingSnapshot;
    if (!inGame) $('photo-panel').hidden = true;
    if (!isOwnerOnline) $('share-panel').hidden = true;
    const others = this.presence.filter((u) => u.userId !== this.repo.userId).length;
    $('presence').hidden = !(inGame && others > 0);
    $('presence').textContent = t('presence', { n: others + 1 });
    $('topbar').hidden = !inGame;
    $('side').hidden = !inGame;
    $('bottom').hidden = !inGame;
    $('crosshair').hidden = !(inGame && this.mode?.aimsWithCentre);

    const anchorBtn = $('btn-anchor');
    anchorBtn.hidden = !(inGame && this.mode?.needsAnchor);
    // Nudge the owner to mark the tree's place on the map.
    anchorBtn.classList.toggle('attn', !this.snapshot?.space.anchor && this.canSetAnchor);
    const roomView = inGame && this.mode?.kind === 'room';
    $('room-nav').hidden = !roomView;
    const many = (this.snapshot?.space.room?.photos.length ?? 0) > 1;
    $('room-prev').hidden = !many;
    $('room-next').hidden = !many;
    // Room tools: setting up the room and the QR marker need AR with the camera.
    const arCam = this.mode?.kind === 'ar' && !!(this.mode as unknown as { canSeeCamera?: boolean }).canSeeCamera;
    $('room-tools').hidden = !(this.canSetAnchor && this.mode?.kind === 'ar');
    $('btn-room-marker-link').hidden = !arCam;
    // The tree is looked for quietly on entering AR; by hand only if the player wants.
    $('btn-room-find').hidden = !(this.mode?.kind === 'ar' && this.room.canFindManually && !this.room.active);

    $('mode-label').textContent = this.spaceTitle();
    this.renderCoins();
    document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === this.tab));
    $('bottom').classList.toggle('collapsed', !this.drawerOpen);
    $('bottom').classList.toggle('full', this.drawerOpen);
    if (this.drawerOpen) this.startThumbs?.();
    $('drawer-fold').innerHTML = icon(this.drawerOpen ? 'close' : 'up');
    $('shop-tools').hidden = !(this.drawerOpen && this.tab === 'shop' && this.canPlace);
    const stored = (this.snapshot?.placements ?? []).filter((p) => p.status === 'stored');
    $('storage-count').textContent = stored.length ? String(stored.length) : '';
    this.renderActions();
    this.renderCatalog(stored);
    this.renderGuide();
  }

  private spaceTitle(): string {
    if (this.viewingSnapshot) return this.viewingSnapshot.title;
    if (this.openSpaceId && this.snapshot) return this.snapshot.space.title;
    return '';
  }

  /** Coin counters in the menu and the HUD, with a bump and a floating "+/-". */
  private renderCoins(): void {
    $('shop-coins').innerHTML = coinAmount(this.coins);
    for (const id of ['menu-coins', 'coins']) {
      const b = $(id).querySelector('b');
      if (b) b.textContent = String(this.coins);
    }
    $('coins-plus').hidden = !(this.config?.ads.enabled && this.remote);
    const prev = this.shownCoins;
    this.shownCoins = this.coins;
    if (prev === null || prev === this.coins || this.mode === null) return;
    const diff = this.coins - prev;
    const pill = $('coins');
    pill.classList.remove('bump');
    void pill.offsetWidth;
    pill.classList.add('bump');
    const fx = document.createElement('span');
    fx.className = diff > 0 ? 'gain' : 'minus';
    fx.textContent = diff > 0 ? `+${diff}` : `−${-diff}`;
    $('coin-fx').append(fx);
    window.setTimeout(() => fx.remove(), 1200);
    sfx.play(diff > 0 ? 'reward' : 'coin');
  }


  private lastDebug = 0;

  /** ?debug=1 shows what the tracking engine reports, to diagnose phones remotely. */
  private renderDebug(): void {
    const now = performance.now();
    if (now - this.lastDebug < 400) return;
    this.lastDebug = now;
    let el = document.getElementById('debug');
    if (!el) {
      el = document.createElement('pre');
      el.id = 'debug';
      el.style.cssText =
        'position:fixed;left:6px;top:70px;z-index:9;margin:0;padding:6px 8px;font:11px/1.35 monospace;color:#0f0;background:rgba(0,0,0,.7);border-radius:8px;pointer-events:none;white-space:pre';
      document.body.append(el);
    }
    const m = this.mode;
    const lines = [`mode:${m?.kind ?? 'menu'}${m ? ` ${sdkModeOf(m.kind)} ${canTrustPose(m) ? 'shown' : 'hidden'}` : ''} ar:${this.arSupported} ua:${navigator.userAgent.slice(0, 60)}`];
    if (m instanceof SlamMode) lines.push(m.debugInfo());
    if (this.arFail) lines.push(`arFail ${this.arFail}`);
    const info = (m as { debugInfo?: () => string } | null)?.debugInfo;
    if (m && !(m instanceof SlamMode) && info) lines.push(info.call(m));
    if (m) {
      const c = m.camera.globalPosition;
      lines.push(`root ${this.root.position.x.toFixed(2)} ${this.root.position.z.toFixed(2)} rot ${this.root.rotation.y.toFixed(2)}`);
      lines.push(`camG ${c.x.toFixed(2)} ${c.y.toFixed(2)} ${c.z.toFixed(2)} gps:${this.gps.last ? Math.round(this.gps.last.accuracyM) + 'm' : '-'} hdg:${this.compass.heading()?.toFixed(0) ?? '-'}`);
    }
    el.textContent = lines.join('\n');
  }


  private qrDone = false;

  /** On a computer the menu shows a QR code: AR is played on the phone. */
  private async renderQr(): Promise<void> {
    if (this.qrDone) return;
    this.qrDone = true;
    const { default: qrcode } = await import('qrcode-generator');
    const qr = qrcode(0, 'M');
    qr.addData(location.href);
    qr.make();
    $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  }


  private guideKey = '';
  private decorShown = 0;

  /** Scanning state changes without other UI events: check it every frame (cheap). */
  private renderGuideTick(): void {
    const m = this.mode;
    const scanning = !!m && (m.kind === 'ar' || m.kind === 'slam' || m.kind === 'armap') && !(m as unknown as { floorFound(): boolean }).floorFound();
    const tip = scanning && this.floorSearchSeconds() > 3.5;
    const lost = !scanning && m?.worldTracking?.() === 'lost';
    if (scanning !== this.wasScanning || tip !== this.wasTip || lost !== this.wasLost || (scanning && m?.kind === 'armap' && this.armapHint !== this.armapShown)) {
      this.wasScanning = scanning;
      this.wasTip = tip;
      this.wasLost = lost;
      this.renderGuide();
    }
  }
  private wasScanning = false;
  private wasTip = false;
  /** The phone lost the room after tracking it (any AR mode, ar-map's one tracking state). */
  private wasLost = false;
  /** AR Map: what the player is asked to do now, and what the guide shows. */
  private armapHint: ArMapHint = null;
  private armapShown: ArMapHint = null;

  private floorSearchSeconds(): number {
    const m = this.mode as unknown as { floorSearchSeconds?(): number } | null;
    return m?.floorSearchSeconds?.() ?? 0;
  }

  /**
   * One instruction at a time, at the top: find the floor (AR), put the tree,
   * decorate it. While placing it tells whether the spot is good and what to
   * press; the shop tab pulses when the next step starts there.
   */
  private renderGuide(): void {
    const el = $('guide');
    const m = this.mode;
    const shopTab = document.querySelector<HTMLElement>('[data-tab=shop]');
    shopTab?.classList.remove('attn');
    document.querySelectorAll<HTMLElement>('#catalog .card').forEach((c) => c.classList.remove('coach-target'));
    if (!m) {
      el.hidden = true;
      return;
    }
    const own = this.canPlace && !this.viewingSnapshot && (this.role === 'owner' || this.role === 'editor');
    const placed = (this.snapshot?.placements ?? []).filter((p) => p.status === 'placed');
    const hasTree = placed.some((p) => (this.def(p.itemDefId)?.hangSlots?.length ?? 0) > 0);
    const decor = placed.filter((p) => this.def(p.itemDefId)?.placement === 'hang').length;
    const scanning = !!m && (m.kind === 'ar' || m.kind === 'slam' || m.kind === 'armap') && !(m as unknown as { floorFound(): boolean }).floorFound();
    const real = m.needsAnchor;
    const st = this.controller.placing;
    const selected = this.controller.selectedId;

    // Celebrate once when the tree gets its first proper decorations.
    if (own && decor >= DECOR_GOAL && this.decorShown < DECOR_GOAL && this.decorShown > 0) {
      this.toast(t('guide.done'), 'reward');
      $('btn-photo').classList.add('attn');
      window.setTimeout(() => $('btn-photo').classList.remove('attn'), 9000);
    }
    this.decorShown = decor;

    let ico = '';
    let text = '';
    let sub = '';
    let tone: '' | 'good' | 'bad' = '';
    let target: string | null = null;
    const steps = real ? 3 : 2;
    let step = 0;
    const rs = this.ropes.state;
    this.armapShown = this.armapHint;
    if (scanning && m.kind === 'armap') {
      // AR Map starts from the printed marker on the floor.
      ico = 'target';
      text = t(this.armapHint ?? 'armap.find');
      sub = t('armap.printTip');
      step = 1;
    } else if (scanning) {
      ico = 'phone';
      text = t('scan.floor');
      if (this.wasTip) sub = t('scan.floorTip');
      step = 1;
    } else if (this.wasLost) {
      // Tracking dropped (dark, blank wall, fast move): placing would put things in the wrong spot.
      ico = 'phone';
      text = t(m.kind === 'armap' ? 'armap.lost' : 'track.lost');
      sub = t('track.lostTip');
      tone = 'bad';
    } else if (rs) {
      ico = rs.spec.kind === 'lights' ? 'bulb' : 'sparkles';
      const left = Math.max(0, rs.left).toFixed(1);
      if (rs.aim && !rs.valid && rs.left < 0) {
        text = t('rope.tooFar');
        tone = 'bad';
      } else {
        text = rs.needWall ? t('guide.showWall') : rs.points.length === 0 ? t('rope.first') : t('rope.next');
        tone = rs.valid ? 'good' : '';
      }
      sub = rs.points.length === 0 ? t('rope.left', { left: rs.length }) : rs.tail && rs.points.length >= 2 ? t('rope.tail', { left }) : t('rope.left', { left });
      // Aiming past a wall the phone doesn't know: say how to show it.
      if (rs.needWall) sub = t('guide.showWallTip');
      else if (rs.points.length >= 2 && this.ropes.hasWall && m.nudgeWall && rs.valid) sub = `${sub} · ${t('hint.wallCheck')}`;
      else if (m.markWall && (rs.on === null || rs.on === 'floor')) sub = t('hint.markWall');
    } else if (st) {
      const hang = st.def.placement === 'hang';
      if (st.valid) {
        tone = 'good';
        ico = 'check';
        text = hang ? t('guide.tapToHang') : t('guide.tapToPlace');
      } else {
        ico = hang ? 'tree' : 'target';
        const aimFloor = st.hint === 'aim_floor' || (real && st.hint === 'out_of_radius');
        text = hang ? t('guide.aimTree') : aimFloor ? t('guide.aimFloor') : hintText(st.hint) || t('hint.aimFree');
        tone = st.hint && !aimFloor && st.hint !== 'aim_tree' ? 'bad' : '';
        if (st.hint === 'aim_wall' && m.markWall) {
          text = t('guide.showWall');
          sub = t('guide.showWallTip');
          tone = '';
        }
      }
      if (hang) sub = t('guide.freeSlots', { n: this.controller.freeSlots() });
      step = hasTree || hang ? steps : steps - 1;
    } else if (selected) {
      ico = 'hand';
      text = t('guide.selected');
    } else if (own && !hasTree) {
      ico = 'tree';
      text = t('guide.pickTree');
      step = steps - 1;
      const tree = this.manifest.catalog.find((d) => (d.hangSlots?.length ?? 0) > 0 && !d.retired);
      const v = tree && variantOf(tree);
      target = (v ? groupCover(this.manifest.catalog, v.group).id : tree?.id) ?? null;
    } else if (own && decor < DECOR_GOAL) {
      ico = 'sparkles';
      text = t('guide.pickOrnament');
      step = steps;
      target = this.manifest.catalog.find((d) => d.placement === 'hang')?.id ?? null;
    }
    if (!text) {
      el.hidden = true;
      this.guideKey = '';
      return;
    }
    if (target) {
      if (!this.drawerOpen) shopTab?.classList.add('attn');
      document.querySelectorAll<HTMLElement>('#catalog .card').forEach((c) => c.classList.toggle('coach-target', c.dataset.def === target));
    }
    const stepsHtml =
      own && step
        ? Array.from({ length: steps }, (_, i) => `<i class="${i + 1 < step ? 'on' : i + 1 === step ? 'now' : ''}"></i>`).join('') +
          `<span>${t('guide.step', { n: step, total: steps })}</span>`
        : '';
    const key = [ico, text, sub, tone, stepsHtml].join('|');
    el.hidden = false;
    // A notice shown just before the guide appeared moves into it: one card, not two.
    const toastEl = $('toast');
    if (!toastEl.hidden) {
      const note = $('guide-note');
      note.textContent = toastEl.textContent;
      note.classList.toggle('bad', toastEl.classList.contains('bad'));
      note.hidden = false;
      toastEl.hidden = true;
      window.clearTimeout(this.toastTimer);
      this.toastTimer = window.setTimeout(() => (note.hidden = true), 2600);
    }
    if (key === this.guideKey) return;
    this.guideKey = key;
    el.className = `guide${tone ? ' ' + tone : ''}`;
    $('guide-steps').innerHTML = stepsHtml;
    const icoEl = $('guide-ico');
    icoEl.innerHTML = icon(ico);
    icoEl.classList.toggle('sweep', scanning);
    $('guide-text').textContent = text;
    $('guide-sub').textContent = sub;
    $('btn-armap-print').hidden = !(scanning && m.kind === 'armap');
  }

  /** A tap that can't place: the instruction at the top wiggles instead of a second message. */
  private nudgeGuide(): void {
    sfx.play('error');
    haptic(30);
    const el = $('guide');
    if (el.hidden) {
      this.toast(t('hint.cantPlace'));
      return;
    }
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
  }

  private renderActions(): void {
    const box = $('actions');
    box.replaceChildren();
    const add = (label: string, cls: string, fn: () => void, disabled = false, title = ''): void => {
      const b = document.createElement('button');
      b.className = `btn ${cls}`;
      // Symbol-only buttons get the matching line icon.
      const sym: Record<string, string> = { '✕': 'close', '↩︎': 'rotateLeft', '⟲': 'rotateLeft', '⟳': 'rotateRight', '↶': 'undo', '↷': 'redo' };
      if (sym[label]) b.innerHTML = icon(sym[label]!);
      else b.innerHTML = withCoins(label);
      b.disabled = disabled;
      if (title) b.setAttribute('aria-label', title);
      b.onclick = fn;
      box.append(b);
    };
    box.classList.toggle('rope', !!this.ropes.state);
    const rs = this.ropes.state;
    if (rs) {
      add('✕', 'round x', () => (this.noteGaveUp(), this.ropes.cancel()), false, t('act.cancel'));
      add('↩︎', 'round', () => this.ropes.undo(), rs.points.length === 0, t('rope.undo'));
      // Nothing to pin to yet: the one thing to do is to show the wall.
      if (rs.needWall) add(t('act.markWall'), 'btn-green btn-main', () => this.markWall());
      else add(t('rope.attach'), 'btn-blue btn-main', () => this.attachRope(), !rs.valid);
      if (rs.points.length >= 2) add(t('rope.done'), 'btn-green', () => void this.finishRope());
      if (this.mode?.markWall && !rs.needWall) add(t('act.markWall'), 'btn-gold', () => this.markWall());
      const row = document.createElement('div');
      row.className = 'rope-row';
      const label = document.createElement('span');
      label.textContent = t('rope.tight');
      const range = document.createElement('input');
      range.type = 'range';
      range.min = '0';
      range.max = '100';
      range.value = String(Math.round(sliderFromSlack(rs.next) * 100));
      range.setAttribute('aria-label', t('rope.slack'));
      range.oninput = () => this.ropes.setSlack(slackFromSlider(Number(range.value) / 100));
      const label2 = document.createElement('span');
      label2.textContent = t('rope.loose');
      row.append(label, range, label2);
      // The hanging end only matters once the garland is pinned somewhere.
      if (rs.points.length > 0) {
        const tail = document.createElement('button');
        tail.className = 'chip';
        tail.textContent = rs.tail ? t('rope.tailOff') : t('rope.tailOn');
        tail.onclick = () => this.ropes.toggleTail();
        row.append(tail);
      }
      if (this.ropes.hasWall && this.mode?.nudgeWall) box.append(this.wallRow());
      box.append(row);
      return;
    }
    const st = this.controller.placing;
    if (st) {
      const rotatable = st.def.placement !== 'hang';
      const owned = (this.inventory[st.def.id] ?? 0) > 0;
      add('✕', 'round x', () => (this.noteGaveUp(), this.controller.cancel()), false, st.moving ? t('act.cancel') : t('act.done'));
      if (rotatable) add('⟲', 'round', () => this.controller.rotate(-ROTATE_STEP), false, t('act.rotate'));
      const hang = st.def.placement === 'hang';
      const label = st.moving
        ? t('act.here')
        : owned
          ? t(hang ? 'act.hang' : 'act.place')
          : t(hang ? 'act.hangFor' : 'act.placeFor', { price: st.def.price });
      if (st.def.placement === 'wall' && st.hint === 'aim_wall' && this.mode?.markWall) {
        // The wall isn't seen: the player shows where it is.
        add(t('act.markWall'), 'btn-green btn-main', () => this.markWall());
        return;
      }
      add(label, 'btn-green btn-main', () => void this.confirmPlacing(), !st.valid);
      const thumb = this.thumbs.get(st.def.id);
      const main = box.lastElementChild as HTMLButtonElement;
      if (thumb) {
        // The picture already says "this item": the tick mark only takes room.
        main.innerHTML = withCoins(label.replace(/^✔\s*/, ''));
        const img = document.createElement('img');
        img.src = thumb;
        img.alt = '';
        main.prepend(img);
      }
      if (rotatable) add('⟳', 'round', () => this.controller.rotate(ROTATE_STEP), false, t('act.rotate'));
      if (st.def.placement === 'wall' && st.hint !== 'aim_wall' && this.mode?.nudgeWall) box.append(this.wallRow());
      return;
    }
    const selected = this.snapshot?.placements.find((p) => p.id === this.controller.selectedId);
    if (selected && !this.canChange(selected)) {
      add(this.role === 'viewer' ? t('act.viewOnly') : t('act.gift'), 'note', () => this.controller.select(null));
      return;
    }
    if (selected) {
      const def = this.def(selected.itemDefId);
      add('✕', 'round x', () => this.controller.select(null), false, t('common.close'));
      add(def?.placement === 'hang' || ropeSpec(def) ? t('act.rehang') : t('act.move'), 'btn-blue', () => this.moveSelected());
      if (isMagicItem(def)) add(t('act.magic'), 'btn-gold', () => this.openMagicPanel(selected.id));
      add(t('act.store'), 'btn-gold', () => void this.storeSelected());
      return;
    }
    // Nothing chosen: undo and redo of the last actions, when there are any.
    if (this.history.canUndo || this.history.canRedo) {
      add('↶', 'round', () => void this.undoRedo('undo'), !this.history.canUndo || this.busy, t('act.undo'));
      add('↷', 'round', () => void this.undoRedo('redo'), !this.history.canRedo || this.busy, t('act.redo'));
    }
  }

  /** Colour and size of a magic effect: changed in place, seen by everyone. */
  private openMagicPanel(id: string): void {
    const p = this.snapshot?.placements.find((x) => x.id === id);
    const def = p ? this.def(p.itemDefId) : undefined;
    const spec = def ? magicSpecOf(def) : null;
    if (!p || !def || !spec) return;
    const own = magicStateOf(def, p.state)?.magic ?? {};
    const color = (own.color ?? spec.color ?? '#ffffff').toLowerCase();
    const size = own.size ?? 1;
    const apply = async (patch: { color?: string; size?: number }): Promise<void> => {
      const cur = this.snapshot?.placements.find((x) => x.id === id);
      if (!cur || !this.snapshot || this.busy) return;
      this.busy = true;
      try {
        const now = magicStateOf(def, cur.state)?.magic ?? {};
        const state = { ...(cur.state ?? {}), magic: { ...now, ...patch } };
        await this.repo.move(this.snapshot.space.id, cur.id, { pos: cur.pos, rot: cur.rot, parentId: cur.parentId, slotIndex: cur.slotIndex, state }, cur.version);
        sfx.play('select');
        haptic(8);
        await this.reload();
        const node = this.renderer.nodeOf(id);
        if (node) {
          const at = node.getAbsolutePosition().clone();
          at.y += 0.4;
          this.magic.burst(at, patch.color ?? color);
        }
        this.openMagicPanel(id);
      } catch (e) {
        await this.onWriteError(e);
      } finally {
        this.busy = false;
      }
    };
    // The colour it was sold in comes first, then the shared palette.
    const colors = [...new Set([(spec.color ?? '#ffffff').toLowerCase(), ...MAGIC_COLORS])];
    $('magic-colors').replaceChildren(
      ...colors
        .filter((c) => c === (spec.color ?? '').toLowerCase() || (MAGIC_COLORS as readonly string[]).includes(c))
        .map((c) => {
          const b = document.createElement('button');
          b.className = `swatch${c === color ? ' on' : ''}`;
          b.style.setProperty('--c', c);
          b.setAttribute('aria-label', c);
          b.onclick = () => void apply({ color: c });
          return b;
        }),
    );
    // Glints follow the tree's own size: no size choice for them.
    $('magic-size-box').hidden = spec.kind === 'glints';
    const labels: Record<number, Key> = { 0.7: 'magic.small', 1: 'magic.medium', 1.4: 'magic.large' };
    $('magic-sizes').replaceChildren(
      ...MAGIC_SIZES.map((k) => {
        const b = document.createElement('button');
        b.className = `seg-btn${k === size ? ' active' : ''}`;
        b.textContent = t(labels[k]!);
        b.onclick = () => void apply({ size: k });
        return b;
      }),
    );
    $('btn-magic-close').onclick = () => ($('magic-panel').hidden = true);
    $('magic-panel').hidden = false;
  }

  private renderCatalog(stored: Placement[]): void {
    const box = $('catalog');
    box.replaceChildren();
    const activeDef = this.controller.placing && !this.controller.placing.moving ? this.controller.placing.def.id : null;
    const card = (def: ItemDef, price: string, priceCls: string, onClick: () => void, poor: boolean, withSize = true): HTMLButtonElement => {
      const b = document.createElement('button');
      b.className = `card${def.id === activeDef ? ' active' : ''}${poor ? ' poor' : ''}`;
      b.dataset.def = def.id;
      const icon = document.createElement('div');
      icon.className = 'icon';
      const thumb = this.thumbs.get(def.id);
      if (thumb) {
        const img = document.createElement('img');
        img.src = thumb;
        img.alt = '';
        icon.append(img);
      } else {
        // The picture is still being drawn: a soft shimmer holds its place.
        icon.classList.add('pending');
      }
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = withSize ? displayName(def) : itemName(def, lang());
      const tag = document.createElement('div');
      tag.className = `price ${priceCls}`;
      tag.innerHTML = withCoins(price);
      b.append(icon, name, tag);
      b.onclick = onClick;
      return b;
    };
    const empty = (text: string): void => {
      const e = document.createElement('div');
      e.className = 'empty';
      e.textContent = text;
      box.append(e);
    };
    if (!this.canPlace) {
      empty(
        this.viewingSnapshot
          ? t('shop.snapshot')
          : this.repo.userId === 'anon'
            ? t('shop.guest')
            : t('shop.viewOnly'),
      );
      return;
    }
    if (this.tab === 'shop') {
      if (this.config?.ads.enabled && this.remote) {
        const ad = document.createElement('button');
        ad.className = 'card ad-card';
        ad.innerHTML = `<div class="icon">${icon('film')}</div><div class="name"></div>`;
        ad.querySelector('.name')!.textContent = t('shop.freeCoins');
        const price = document.createElement('div');
        price.className = 'price owned';
        price.innerHTML = coinAmount(this.config.ads.reward, '+');
        ad.append(price);
        ad.onclick = () => void this.watchAd();
        box.append(ad);
      }
      this.renderShopFilters();
      const l = lang();
      let shown = 0;
      const groupsShown = new Set<string>();
      for (const def of this.manifest.catalog) {
        // Sizes of one kind share a card; the size is chosen after the tap.
        const v = variantOf(def);
        if (v) {
          if (groupsShown.has(v.group)) continue;
          groupsShown.add(v.group);
        }
        const owned = this.inventory[def.id] ?? 0;
        // Reward-only and retired items show up only when the player has one.
        if ((def.shopHidden || def.retired) && owned === 0) continue;
        if (this.drawerOpen) {
          if (this.shopCat !== 'all' && shopGroup(def) !== this.shopCat) continue;
          const price = shopPrice(def);
          if (this.shopPrice === 'low' && price > 25) continue;
          if (this.shopPrice === 'mid' && (price <= 25 || price > 100)) continue;
          if (this.shopPrice === 'high' && price <= 100) continue;
          if (this.shopQuery && !`${itemName(def, l)} ${def.name}`.toLowerCase().includes(this.shopQuery)) continue;
        }
        shown++;
        const poor = owned === 0 && this.coins < def.price;
        const group = v ? this.manifest.catalog.filter((d) => variantOf(d)?.group === v.group && !d.retired && !d.shopHidden) : [];
        if (v && group.length > 1) {
          const from = Math.min(...group.map((d) => d.price));
          box.append(card(groupCover(group, v.group), t('shop.from', { price: from }), '', () => this.askVariant(group), this.coins < from, false));
          continue;
        }
        box.append(card(def, owned > 0 ? t('shop.owned', { n: owned }) : priceLabel(def), owned > 0 ? 'owned' : '', () => void this.startPlacing(def), poor));
      }
      if (shown === 0) empty(t('shop.nothing'));
      return;
    }
    const mine = stored.filter((x) => this.canChange(x));
    if (mine.length === 0) {
      empty(t('shop.emptyStorage'));
      return;
    }
    const groups = new Map<string, Placement[]>();
    for (const p of mine) groups.set(p.itemDefId, [...(groups.get(p.itemDefId) ?? []), p]);
    for (const [defId, items] of groups) {
      const def = this.def(defId);
      if (def) box.append(card(def, `×${items.length}`, 'owned', () => void this.startPlacing(def, items[0]!), false));
    }
  }

  // ---------- garlands by the metre ----------

  /** Asks which length to buy, then starts hanging. */
  private askRopeLength(def: ItemDef): void {
    const spec = ropeSpec(def)!;
    const item = $('rope-item');
    item.replaceChildren();
    const thumb = this.thumbs.get(def.id);
    if (thumb) {
      const img = document.createElement('img');
      img.src = thumb;
      img.alt = '';
      item.append(img);
    }
    const name = document.createElement('b');
    name.textContent = itemName(def, lang());
    item.append(name);
    $('rope-title').textContent = t('rope.lengthTitle');
    $('rope-hint').textContent = t('rope.lengthHint');
    const box = $('rope-lengths');
    box.replaceChildren(
      ...spec.lengths.map((len) => {
        const price = ropePrice(def, len);
        const b = document.createElement('button');
        b.className = 'rope-len';
        b.disabled = this.coins < price && (this.inventory[def.id] ?? 0) === 0;
        b.innerHTML = '<b></b><span></span>';
        b.querySelector('b')!.textContent = t('rope.metres', { n: len });
        b.querySelector('span')!.innerHTML = coinAmount(price);
        b.onclick = () => {
          $('rope-panel').hidden = true;
          this.startRope(def, len, null);
        };
        return b;
      }),
    );
    $('rope-panel').hidden = false;
    this.renderUi();
  }

  /** Picks the height of a tree (or another item sold in sizes). */
  private askVariant(group: ItemDef[]): void {
    const sorted = [...group].sort((a, b) => (variantOf(a)?.value ?? 0) - (variantOf(b)?.value ?? 0));
    const first = groupCover(sorted, variantOf(sorted[0]!)!.group);
    const item = $('rope-item');
    item.replaceChildren();
    const thumb = this.thumbs.get(first.id);
    if (thumb) {
      const img = document.createElement('img');
      img.src = thumb;
      img.alt = '';
      item.append(img);
    }
    const name = document.createElement('b');
    name.textContent = itemName(first, lang());
    item.append(name);
    $('rope-title').textContent = t('tree.heightTitle');
    $('rope-hint').textContent = t('tree.heightHint');
    $('rope-lengths').replaceChildren(
      ...sorted.map((def) => {
        const b = document.createElement('button');
        b.className = 'rope-len';
        const owned = (this.inventory[def.id] ?? 0) > 0;
        b.disabled = !owned && this.coins < def.price;
        b.innerHTML = '<b></b><span></span>';
        b.querySelector('b')!.textContent = t('rope.metres', { n: formatSize(variantOf(def)!.value) });
        if (owned) b.querySelector('span')!.textContent = t('shop.owned', { n: this.inventory[def.id]! });
        else b.querySelector('span')!.innerHTML = coinAmount(def.price);
        b.onclick = () => {
          $('rope-panel').hidden = true;
          void this.startPlacing(def);
        };
        return b;
      }),
    );
    $('rope-panel').hidden = false;
    this.drawerOpen = false;
    this.renderUi();
  }

  private startRope(def: ItemDef, length: number, moving: Placement | null): void {
    this.controller.select(null);
    this.ropes.start(def, ropeSpec(def)!, length, moving);
    this.renderUi();
  }

  /** Closed without putting it up: what the phone saw then, to find out why (never where). */
  private noteGaveUp(): void {
    const rs = this.ropes.state;
    const st = this.controller.placing;
    const def = rs?.def ?? st?.def;
    if (!def || !this.mode?.needsAnchor) return;
    track('place_cancel', {
      item: def.id,
      mode: this.mode.kind,
      tracking: this.mode.worldTracking?.() ?? null,
      valid: rs?.valid ?? st?.valid ?? false,
      ...(rs ? { left: Math.round(rs.left * 10) / 10, len: rs.length, y: rs.aim ? Math.round(rs.aim.y * 10) / 10 : null } : {}),
      pts: this.mode.wallPoints?.() ?? null,
      ...(rs ? { on: rs.on, points: rs.points.length } : { hint: st?.hint ?? null }),
      ...(metrics?.wallCounts() ?? {}),
    });
  }

  /** Nearer / farther: the wall is put right by eye, best from the side. */
  private wallRow(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'rope-row wall-row';
    for (const [key, by] of [['wall.nearer', WALL_STEP_M], ['wall.farther', -WALL_STEP_M]] as const) {
      const b = document.createElement('button');
      b.className = 'chip';
      b.textContent = t(key);
      b.onclick = () => this.nudgeWall(by);
      row.append(b);
    }
    return row;
  }

  private nudgeWall(by: number): void {
    const at = this.ropes.state ? this.ropes.nudgeWall(by) : this.controller.wallAt();
    if (!at) return;
    this.mode?.nudgeWall?.(at.point, at.normal, by);
    metrics?.wallNudged(by);
    haptic(8);
  }

  /** "Wall here": the player aims at the foot of a wall the phone doesn't see. */
  private markWall(): void {
    const mode = this.mode;
    const p = mode && canTrustPose(mode) ? (this.steadyAim.take(performance.now()) ?? mode.floorPoint()) : null;
    // Almost level aim meets the floor far behind the wall.
    const far = mode && p && Vector3.Distance(p, mode.aimRay().origin) > MARK_MAX_M;
    if (!mode?.markWall || !p || far) {
      this.toast(t('hint.markWall'), 'error');
      return;
    }
    const r = mode.markWall(p);
    this.ropes.forgetWall();
    sfx.play('pop');
    haptic(15);
    this.toast(t(r === 'placed' ? 'toast.wallMarked' : 'toast.wallStraight'));
  }

  private attachRope(): void {
    if (this.ropes.attach()) {
      sfx.play('pop');
      haptic(12);
    } else {
      this.nudgeGuide();
    }
  }

  private async finishRope(): Promise<void> {
    const rs = this.ropes.state;
    const state = this.ropes.result();
    if (!rs || !state || !this.snapshot || this.busy) return;
    this.busy = true;
    const p0 = state.points[0]!;
    const where = { pos: { x: p0.x, y: 0, z: p0.z }, rot: quatFromYaw(0), parentId: null, slotIndex: null };
    try {
      if (rs.moving) {
        const to: Where = { ...where, state: state as unknown as Record<string, unknown> };
        await this.repo.move(this.snapshot.space.id, rs.moving.id, to, rs.moving.version);
        this.history.push(rs.moving.status === 'stored' ? { kind: 'place', id: rs.moving.id, where: to } : { kind: 'move', id: rs.moving.id, from: whereOf(rs.moving), to });
      } else {
        const placed = await this.repo.place(
          this.snapshot.space.id,
          { itemDefId: rs.def.id, ...where, scale: 1, status: 'placed', placedBy: this.repo.userId, state: state as unknown as Record<string, unknown> },
          ropePrice(rs.def, rs.length),
        );
        this.history.push({ kind: 'place', id: placed.id, where: whereOf(placed) });
        track('rope_hung', { item: rs.def.id, len: rs.length, points: state.points.length });
        if (!this.placedThisSession) this.rootSettled();
      }
      this.ropes.cancel();
      sfx.play('reward');
      haptic(18);
      await this.reload();
      if (this.mode?.needsAnchor && this.snapshot && !this.snapshot.space.anchor && this.canSetAnchor && this.gps.supported) {
        void this.setAnchorHere(true);
      }
    } catch (e) {
      await this.onWriteError(e);
    } finally {
      this.busy = false;
    }
  }

  /** Category and price chips of the full-screen shop. */
  private renderShopFilters(): void {
    const present = new Set(this.manifest.catalog.filter((d) => !d.shopHidden && !d.retired).map(shopGroup));
    const cats = ['all', ...SHOP_GROUPS.filter((g) => present.has(g))];
    const chips = (boxId: string, items: { key: string; label: string; on: boolean; pick: () => void }[]): void => {
      const box = $(boxId);
      box.replaceChildren(
        ...items.map((it) => {
          const b = document.createElement('button');
          b.className = `chip${it.on ? ' on' : ''}`;
          b.textContent = it.label;
          b.onclick = () => {
            sfx.play('tap');
            it.pick();
            this.renderCatalog((this.snapshot?.placements ?? []).filter((p) => p.status === 'stored'));
          };
          return b;
        }),
      );
    };
    chips(
      'shop-cats',
      cats.map((c) => ({ key: c, label: t(`cat.${c}` as Key), on: this.shopCat === c, pick: () => (this.shopCat = c) })),
    );
    chips(
      'shop-prices',
      (['any', 'low', 'mid', 'high'] as const).map((p) => ({ key: p, label: t(`shop.price.${p}`), on: this.shopPrice === p, pick: () => (this.shopPrice = p) })),
    );
  }

  private toast(msg: string, sound?: 'error' | 'reward', ms = 2600): void {
    if (sound) sfx.play(sound);
    // While the step guide is up, the notice goes into it: one card at the
    // top of the screen instead of two stacked bubbles over the view.
    const inGuide = !$('guide').hidden;
    const el = $(inGuide ? 'guide-note' : 'toast');
    $(inGuide ? 'toast' : 'guide-note').hidden = true;
    el.textContent = msg;
    el.classList.toggle('bad', sound === 'error');
    el.hidden = false;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (el.hidden = true), ms);
  }
}

/** Name of the app whose built-in browser is open (they usually don't give the camera), if any. */
function inAppBrowser(): string | null {
  const ua = navigator.userAgent;
  const apps: [RegExp, string][] = [
    [/Telegram/i, 'Telegram'],
    [/Instagram/i, 'Instagram'],
    [/FBAN|FBAV|FB_IAB/i, 'Facebook'],
    [/TikTok|BytedanceWebview|musical_ly/i, 'TikTok'],
    [/WhatsApp/i, 'WhatsApp'],
    [/VKAndroidApp|VKClient/i, 'VK'],
    [/Line\//i, 'LINE'],
  ];
  for (const [re, name] of apps) if (re.test(ua)) return name;
  return null;
}

/** The camera itself was refused (not just one AR technique failing). */
/**
 * AR Map (the ar-map platform's tracking with a printed marker) is switched on
 * per device with ?armap=1 and off with ?armap=0; the choice is remembered.
 */
function armapWanted(): boolean {
  try {
    const q = new URLSearchParams(location.search).get('armap');
    if (q === '1') localStorage.setItem('vw.armap', '1');
    else if (q === '0') localStorage.removeItem('vw.armap');
    return localStorage.getItem('vw.armap') === '1';
  } catch {
    return new URLSearchParams(location.search).get('armap') === '1';
  }
}

function isCameraBlocked(err: unknown): boolean {
  const e = ((err as { cause?: unknown })?.cause ?? err) as { name?: string };
  return e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
}

/** A white camera flash over the screen, with a shutter click. */
function flash(): void {
  sfx.play('select');
  haptic(20);
  const f = document.createElement('div');
  f.className = 'flash';
  document.body.append(f);
  window.setTimeout(() => f.remove(), 450);
}

/** Shop categories, in the order the chips show them. */
const SHOP_GROUPS = ['trees', 'ornaments', 'garlands', 'magic', 'tinsel', 'gifts', 'decor', 'furniture', 'other'] as const;

/** The shop category of an item: garlands and tinsel get their own, whatever is stored. */
function shopGroup(def: ItemDef): string {
  const rope = def.components?.rope as { kind?: string } | undefined;
  if (rope) return rope.kind === 'lights' ? 'garlands' : 'tinsel';
  const recipe = def.visual.kind === 'procedural' ? def.visual.recipe : '';
  if (recipe === 'garland' || recipe === 'spiral') return 'garlands';
  if (recipe === 'tinsel' || recipe === 'mishura' || recipe === 'spiralMishura') return 'tinsel';
  return (SHOP_GROUPS as readonly string[]).includes(def.category) ? def.category : 'other';
}

/** Lowest price of an item (garlands sold by the metre start at their shortest length). */
function shopPrice(def: ItemDef): number {
  const rope = def.components?.rope as { lengths?: number[]; pricePerM?: number } | undefined;
  if (rope?.lengths?.length && rope.pricePerM) return Math.ceil(rope.pricePerM * Math.min(...rope.lengths));
  return def.price;
}

function priceLabel(def: ItemDef): string {
  const rope = def.components?.rope as { pricePerM?: number } | undefined;
  return rope?.pricePerM ? t('shop.perMetre', { price: rope.pricePerM }) : `🪙 ${def.price}`;
}

/** Size variant of an item (e.g. the height of a tree), if it is sold in sizes. */
function variantOf(def: ItemDef): { group: string; value: number; unit?: string } | null {
  const v = def.components?.variant as { group?: string; value?: number; unit?: string } | undefined;
  return v?.group && typeof v.value === 'number' ? { group: v.group, value: v.value, ...(v.unit ? { unit: v.unit } : {}) } : null;
}

function formatSize(n: number): string {
  return n.toLocaleString(lang(), { maximumFractionDigits: 2 });
}

/** The item's name, with its size when it comes in several. */
function displayName(def: ItemDef): string {
  const v = variantOf(def);
  const name = itemName(def, lang());
  return v ? `${name} · ${t('rope.metres', { n: formatSize(v.value) })}` : name;
}

/** The size shown on a kind's shop card: the one closest to a usual room tree. */
function groupCover(defs: readonly ItemDef[], group: string): ItemDef {
  const members = defs.filter((d) => variantOf(d)?.group === group);
  return members.reduce((best, d) => (Math.abs(variantOf(d)!.value - 1.8) < Math.abs(variantOf(best)!.value - 1.8) ? d : best), members[0]!);
}

/** A touch screen phone or tablet (not a laptop with a touch screen and a mouse). */
const PHONE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Short error description for telemetry: name and message. */
function errText(e: unknown): string {
  const err = e as { name?: string; message?: string } | null;
  return `${err?.name ?? 'Error'}: ${err?.message ?? String(e)}`.slice(0, 160);
}
