import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { GlowLayer } from '@babylonjs/core/Layers/glowLayer';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import {
  canPlace,
  catalogLookup,
  quatFromYaw,
  RepoError,
  yawFromQuat,
  type DefLookup,
  type ItemDef,
  type ModuleManifest,
  type Placement,
  type Role,
  type SpaceRepository,
  type SpaceSnapshot,
  type SpaceVisibility,
} from '@vw/shared';
import type { LocalRepo } from './data/localRepo';
import { auth, RemoteRepo } from './data/remoteRepo';
import { openAuth } from './ui/authPanel';
import { capturePhoto, previewDataUrl, shareOrDownload, toBlob } from './ui/photo';
import { CommunityUi } from './ui/community';
import { watchRewardedAd } from './ads/monetag';
import type { ClientConfig } from './data/remoteRepo';
import { ItemRenderer } from './render/itemRenderer';
import { Environment } from './render/environment';
import { makeMaterialFactory } from './render/recipes';
import { renderThumbnails } from './render/thumbnails';
import { PlacementController } from './interaction/placementController';
import { computeRootTransform, NO_MANUAL, playerOffset, type ManualAlignment } from './geo/alignment';
import { Compass, Gps, requestOrientationPermission } from './geo/sensors';
import type { ModeKind, ViewMode } from './modes/types';
import { View3D } from './modes/view3d';
import { CameraGyroMode } from './modes/cameraGyro';
import { isArSupported, WebXrArMode } from './modes/webxrAr';
import { hintText, iconOf, MODE_LABELS } from './ui/texts';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el as T;
};

const ROTATE_STEP = Math.PI / 12; // 15°

const ROLE_LABELS: Record<Role, string> = { owner: 'владелец', editor: 'редактор', contributor: 'дарящий', viewer: 'зритель' };

/**
 * Wires everything together: scene, view mode, placement, data and the DOM UI.
 */
export class Game {
  private readonly engine: Engine;
  private readonly scene: Scene;
  private readonly root: TransformNode;
  private readonly renderer: ItemRenderer;
  private readonly controller: PlacementController;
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

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly manifest: ModuleManifest,
    private readonly guest: LocalRepo,
  ) {
    this.repo = guest;
    this.community = new CommunityUi({
      remote: () => this.remote,
      foreignSpaceId: () =>
        this.openSpaceId && !this.viewingSnapshot && this.role !== 'owner' ? (this.snapshot?.space.id ?? null) : null,
      gps: this.gps,
      toast: (m) => this.toast(m),
      login: (note) => this.login(note),
      openSpace: (id) => this.openSpace(id),
      openSnapshot: async (id) => {
        await this.openSnapshot(id);
        await this.reload();
      },
    });
    this.engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true, alpha: true, xrCompatible: true }, true);
    this.scene = new Scene(this.engine);
    const glow = new GlowLayer('glow', this.scene, { blurKernelSize: 32 });
    glow.intensity = 0.6;

    this.root = new TransformNode('space-root', this.scene);
    this.environment = new Environment(this.scene, this.root, makeMaterialFactory(this.scene), manifest.limits.radiusM);
    this.defs = catalogLookup([manifest]);
    this.renderer = new ItemRenderer(this.scene, this.root, this.defs);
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

    this.scene.onBeforeRenderObservable.add(() => {
      // In AR the floor height becomes known only after the first hit-tests.
      if (this.mode?.kind === 'ar') this.root.position.y = this.mode.floorY();
    });
    this.engine.runRenderLoop(() => {
      // No camera on the start screen: nothing to draw yet.
      if (this.scene.activeCamera) this.scene.render();
    });
    window.addEventListener('resize', () => this.engine.resize());
    this.bindUi();
  }

  /** Babylon scene, exposed for debugging in the console. */
  get babylonScene(): Scene {
    return this.scene;
  }

  async init(): Promise<void> {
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
        const remote = await RemoteRepo.connect(token);
        if (remote) this.repo = remote;
      } catch {
        this.toast('Сервер недоступен — работаем в гостевом режиме');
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
    if (await isArSupported()) $('btn-mode-ar').hidden = false;
    // Uploaded models are fetched in the background, so placing them is instant.
    for (const def of this.manifest.catalog) if (def.visual.kind === 'glb' && !def.retired) void this.renderer.ensure(def);
    // Shop pictures are rendered with the game's own models.
    void renderThumbnails(this.engine, this.manifest.catalog)
      .then((t) => {
        this.thumbs = t;
        this.renderUi();
      })
      .catch((e) => console.warn(e));
  }

  // ---------- data ----------

  private async reload(): Promise<void> {
    if (this.viewingSnapshot && this.snapshot) {
      this.renderer.sync(this.snapshot.placements);
      this.resubscribe();
      this.renderUi();
      return;
    }
    const snap =
      this.openSpaceId && this.repo.loadSpace ? await this.repo.loadSpace(this.openSpaceId) : await this.repo.loadMySpace(this.manifest.id);
    this.snapshot = snap;
    this.role = snap.role;
    this.coins = this.repo.kind === 'remote' && this.repo.userId === 'anon' ? 0 : (await this.repo.wallet()).coins;
    this.inventory = await this.repo.inventory();
    this.renderer.sync(snap.placements);
    if (this.controller.selectedId && !snap.placements.some((p) => p.id === this.controller.selectedId && p.status === 'placed')) {
      this.controller.select(null);
    }
    this.resubscribe();
    this.renderUi();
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
      } else if (e.type === 'deleted') {
        this.toast('Владелец удалил это пространство');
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
        ? 'Нет доступа к этому пространству'
        : code === 'not_found'
          ? 'Пространство не найдено'
          : 'Не удалось загрузить пространство',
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
          radiusM: this.manifest.limits.radiusM,
          visibility: 'link',
          maxItems: this.manifest.limits.maxItems,
          version: 1,
        },
        placements: s.placements,
        role: 'viewer',
      };
    } catch {
      this.toast('3D-макет не найден');
    }
  }

  /** Opens a space from the leaderboard or a link. */
  private async openSpace(id: string): Promise<void> {
    this.viewingSnapshot = null;
    this.openSpaceId = id;
    if (this.repo.kind === 'local') this.repo = RemoteRepo.anonymous();
    try {
      await this.reload();
      this.toast(`Открыто: «${this.snapshot?.space.title ?? ''}»`);
    } catch (e) {
      this.handleLoadError(e);
    }
  }

  private async watchAd(): Promise<void> {
    const r = this.remote;
    if (!r || !this.config || this.busy) return;
    this.busy = true;
    this.toast('Загружаем рекламу…');
    try {
      const res = await watchRewardedAd(r, this.config);
      if (res.ok) {
        this.coins = res.coins;
        this.renderUi();
        this.toast(`+${res.reward} 🪙 за просмотр`);
      } else {
        this.toast(
          res.reason === 'daily_limit'
            ? 'На сегодня реклама закончилась — приходите завтра'
            : res.reason === 'not_confirmed'
              ? 'Просмотр не подтвердился — монеты не начислены'
              : 'Реклама сейчас недоступна',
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
    try {
      this.scene.render();
      return await capturePhoto({
        engine: this.engine,
        canvas: this.canvas,
        camera: mode.camera,
        mode: mode.kind,
        video: mode.kind === 'camera' ? $<HTMLVideoElement>('camera-bg') : null,
      });
    } finally {
      if (selected) this.controller.select(selected);
    }
  }

  private async savePhoto(): Promise<void> {
    const photo = await this.takePhoto();
    if (!photo) return;
    const result = await shareOrDownload(await toBlob(photo), `virtual-world-${Date.now()}.jpg`, 'Моя ёлка');
    if (result === 'downloaded') this.toast('Фото сохранено');
    if (this.mode?.kind === 'ar') this.toast('В AR фон камеры недоступен браузеру — для фото с фоном сделайте скриншот телефона');
  }

  private async shareSnapshot(): Promise<void> {
    if (!this.snapshot || this.viewingSnapshot) return;
    if (!this.remote && !(await this.login('Войдите, чтобы делиться 3D-макетом'))) return;
    const photo = await this.takePhoto();
    try {
      const snap = await this.remote!.createSnapshot(this.snapshot.space.id, photo ? previewDataUrl(photo) : null);
      const url = `${location.origin}${location.pathname}?snapshot=${snap.id}`;
      const input = $<HTMLInputElement>('snapshot-link');
      input.value = url;
      input.hidden = false;
      input.select();
      const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
      if (nav.share) await nav.share({ title: '3D-макет моей ёлки', url }).catch(() => undefined);
      else await navigator.clipboard.writeText(url).then(() => this.toast('Ссылка на 3D-макет скопирована')).catch(() => undefined);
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
    if (this.guest.hasDraft()) {
      try {
        const r = await remote.importGuest(this.guest.draft());
        this.guest.reset();
        this.toast(r.skipped ? `Черновик перенесён: ${r.imported} предм., не поместилось: ${r.skipped}` : `Черновик перенесён: ${r.imported} предм.`);
      } catch (e) {
        // Already imported earlier: keep the account as is.
        if (!(e instanceof RepoError)) throw e;
        this.guest.reset();
      }
    } else {
      this.toast(`Вы вошли как ${remote.me?.user.displayName ?? ''}`);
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
    this.toast('Вы вышли. Снова гостевой режим');
  }

  private async acceptInvite(token: string): Promise<void> {
    if (!this.remote && !(await this.login('Войдите или зарегистрируйтесь, чтобы принять приглашение'))) return;
    try {
      const r = await this.remote!.acceptInvite(token);
      this.openSpaceId = r.spaceId;
      this.toast(`Приглашение принято: ${ROLE_LABELS[r.role]}`);
    } catch {
      this.toast('Приглашение недействительно или истекло');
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

  private async enter(kind: ModeKind): Promise<void> {
    try {
      if (kind !== '3d') {
        // Must run inside the tap handler on iOS.
        const ok = await requestOrientationPermission();
        if (!ok && kind === 'camera') this.toast('Нет доступа к датчикам — выравнивайте сцену вручную');
      }
      this.mode?.dispose();
      this.mode = null;
      if (kind === '3d') {
        this.mode = new View3D(this.scene, this.canvas);
      } else if (kind === 'camera') {
        this.mode = await CameraGyroMode.create(this.scene, $<HTMLVideoElement>('camera-bg'));
      } else {
        const ar = await WebXrArMode.create(this.scene, $('ui'));
        ar.onEnded = () => void this.exit();
        this.mode = ar;
      }
    } catch (e) {
      console.error(e);
      this.toast(e instanceof Error ? e.message : 'Не удалось запустить режим');
      this.mode = null;
      return;
    }
    this.mode.onTap = () => void this.handleTap();
    const real = this.mode.needsAnchor;
    this.environment.setRealWorld(real);
    this.root.position.setAll(0);
    this.root.rotation.setAll(0);
    this.aligned = false;
    this.manual = { ...NO_MANUAL };
    if (real) {
      this.compass.start();
      this.gps.start();
      // Give the compass and GPS a moment, then line the space up.
      window.setTimeout(() => this.align(false), 1500);
      if (!this.snapshot?.space.anchor) this.openAnchorPanel();
    }
    $('start').hidden = true;
    this.renderUi();
  }

  private async exit(): Promise<void> {
    this.controller.cancel();
    this.controller.select(null);
    const m = this.mode;
    this.mode = null;
    m?.dispose();
    this.compass.dispose();
    this.gps.dispose();
    $('anchor-panel').hidden = true;
    $('start').hidden = false;
    this.environment.setRealWorld(false);
    this.renderUi();
  }

  // ---------- anchor & alignment ----------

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
    const t = computeRootTransform({
      camYaw,
      headingDeg: heading ?? camYaw * (180 / Math.PI),
      camPos: { x: cam.x, z: cam.z },
      playerEnu: offset,
      floorY: mode.floorY(),
      manual: this.manual,
    });
    this.root.position.set(t.x, t.y, t.z);
    this.root.rotation.set(0, t.rotY, 0);
    this.aligned = true;
    if (announce) {
      this.toast(heading === null ? 'Компас недоступен — подстройте поворот вручную' : 'Сцена выровнена по компасу');
    }
    this.renderAnchorStatus();
    this.renderUi();
  }

  private nudge(action: string): void {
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
    const parts: string[] = [];
    if (!anchor) {
      parts.push('Якоря ещё нет. Встаньте в центр своего места, направьте телефон туда, где будет ёлка, и нажмите «Поставить якорь здесь».');
    } else {
      const off = playerOffset(anchor, fix);
      parts.push(off.distanceM === null ? 'Якорь стоит. Ждём GPS…' : `Якорь стоит. До него ≈ ${Math.round(off.distanceM)} м.`);
    }
    parts.push(fix ? `GPS ±${Math.round(fix.accuracyM)} м.` : 'GPS: нет данных.');
    parts.push(heading === null ? 'Компас: нет данных.' : `Компас: ${Math.round(heading)}°.`);
    $('anchor-status').textContent = parts.join(' ');
    $<HTMLButtonElement>('btn-anchor-align').disabled = !anchor;
    $<HTMLButtonElement>('btn-anchor-set').hidden = this.role !== 'owner' && this.role !== 'editor';
  }

  private async setAnchorHere(): Promise<void> {
    if (!this.snapshot || this.busy) return;
    if (this.role !== 'owner' && this.role !== 'editor') {
      this.toast('Якорь ставит владелец или редактор');
      return;
    }
    if (!this.gps.supported) {
      this.toast('GPS недоступен на этом устройстве');
      return;
    }
    this.busy = true;
    const bar = $('anchor-progress');
    bar.hidden = false;
    const fill = bar.firstElementChild as HTMLElement;
    try {
      const avg = await this.gps.sample(6000, (p, acc) => {
        fill.style.width = `${Math.round(p * 100)}%`;
        $('anchor-status').textContent = `Определяем точку… ${acc ? `точность ±${Math.round(acc)} м` : 'ждём GPS'}`;
      });
      if (!avg) {
        this.toast('Не удалось получить координаты');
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
      this.manual = { ...NO_MANUAL };
      this.align(false);
      this.toast(`Якорь поставлен (±${Math.round(avg.accuracyM)} м)`);
    } catch (e) {
      this.toast(this.errorText(e));
    } finally {
      bar.hidden = true;
      fill.style.width = '0';
      this.busy = false;
      this.renderAnchorStatus();
    }
  }

  // ---------- actions ----------

  private async handleTap(): Promise<void> {
    if (this.controller.placing) {
      await this.confirmPlacing();
      return;
    }
    const id = this.controller.pickAtAim();
    this.controller.select(id === this.controller.selectedId ? null : id);
  }

  private async startPlacing(def: ItemDef, moving: Placement | null = null): Promise<void> {
    if (!this.mode) return;
    if (!this.renderer.isReady(def)) {
      this.toast('Загружаем модель…');
      await this.renderer.ensure(def);
      if (!this.mode) return;
    }
    if (!this.canPlace) {
      this.toast(this.repo.userId === 'anon' ? 'Войдите, чтобы украшать' : 'У вас доступ только на просмотр');
      return;
    }
    if (!moving && this.coins < def.price && (this.inventory[def.id] ?? 0) === 0) {
      this.toast('Не хватает монет');
      return;
    }
    this.controller.start(def, moving);
  }

  private async confirmPlacing(): Promise<void> {
    const st = this.controller.placing;
    if (!st || !this.snapshot || this.busy) return;
    if (!st.valid || !st.candidate) {
      this.toast(hintText(st.hint) || 'Сюда поставить нельзя');
      return;
    }
    this.busy = true;
    const c = st.candidate;
    try {
      if (st.moving) {
        await this.repo.move(this.snapshot.space.id, st.moving.id, { pos: c.pos, rot: c.rot, parentId: c.parentId, slotIndex: c.slotIndex }, st.moving.version);
        this.controller.cancel();
      } else {
        await this.repo.place(
          this.snapshot.space.id,
          { itemDefId: c.itemDefId, parentId: c.parentId, slotIndex: c.slotIndex, pos: c.pos, rot: c.rot, scale: 1, status: 'placed', placedBy: this.repo.userId },
          st.def.price,
        );
        // Ornaments and small decor are usually placed in series.
        if (st.def.placement === 'floor') this.controller.cancel();
      }
      await this.reload();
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
    if (!(e instanceof RepoError)) return 'Не получилось сохранить';
    switch (e.code) {
      case 'not_enough_coins': return 'Не хватает монет';
      case 'version_conflict': return 'Этот предмет только что изменил другой игрок';
      case 'rejected': return hintText(e.reason) || 'Сервер не принял изменение';
      case 'forbidden': return 'Нет прав на это действие';
      case 'unauthorized': return 'Войдите заново';
      case 'network': return 'Нет связи с сервером';
      default: return 'Не получилось сохранить';
    }
  }

  /** Shows the reason and, when our copy is stale, reloads the space. */
  private async onWriteError(e: unknown): Promise<void> {
    console.error(e);
    this.toast(this.errorText(e));
    if (e instanceof RepoError && (e.code === 'version_conflict' || e.code === 'rejected')) {
      if (e.code === 'version_conflict') this.controller.cancel();
      await this.reload().catch(() => undefined);
    }
  }

  private async rotateSelected(delta: number): Promise<void> {
    const id = this.controller.selectedId;
    const p = this.snapshot?.placements.find((x) => x.id === id);
    if (!p || !this.snapshot || this.busy) return;
    const def = this.def(p.itemDefId);
    if (!def || def.placement === 'hang') return;
    const rot = quatFromYaw(yawFromQuat(p.rot) + delta);
    const check = canPlace({
      candidate: { itemDefId: p.itemDefId, parentId: p.parentId, slotIndex: p.slotIndex, pos: p.pos, rot },
      movingId: p.id,
      placements: this.snapshot.placements,
      defs: this.defs,
      limits: { radiusM: this.snapshot.space.radiusM, maxItems: this.snapshot.space.maxItems },
    });
    if (!check.ok) {
      this.toast(hintText(check.reason));
      return;
    }
    this.busy = true;
    try {
      await this.repo.move(this.snapshot.space.id, p.id, { pos: p.pos, rot, parentId: p.parentId, slotIndex: p.slotIndex }, p.version);
      await this.reload();
      this.controller.select(p.id);
    } catch (e) {
      await this.onWriteError(e);
    } finally {
      this.busy = false;
    }
  }

  private async storeSelected(): Promise<void> {
    const id = this.controller.selectedId;
    if (!id || !this.snapshot || this.busy) return;
    this.busy = true;
    try {
      await this.repo.store(this.snapshot.space.id, id);
      this.controller.select(null);
      await this.reload();
      this.toast('Убрано на склад');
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
    $('btn-mode-ar').onclick = () => void this.enter('ar');
    $('btn-mode-camera').onclick = () => void this.enter('camera');
    $('btn-mode-3d').onclick = () => void this.enter('3d');
    $('btn-exit').onclick = () => void this.exit();
    $('btn-reset').onclick = async () => {
      if (!confirm('Удалить временную расстановку и начать заново?')) return;
      this.guest.reset();
      await this.reload();
      this.toast('Начинаем заново');
    };
    $('btn-login').onclick = () => void this.login().catch((e) => this.toast(this.errorText(e)));
    $('btn-logout').onclick = () => void this.logout();
    $('btn-my-space').onclick = () => void this.closeSnapshot();
    $('btn-photo').onclick = () => {
      $('photo-panel').hidden = false;
      $('snapshot-link').hidden = true;
    };
    $('btn-photo-close').onclick = () => ($('photo-panel').hidden = true);
    document.querySelectorAll<HTMLButtonElement>('[data-photo]').forEach((b) => {
      b.onclick = () => void (b.dataset.photo === 'save' ? this.savePhoto() : this.shareSnapshot());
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
          if (space.visibility !== 'private') this.showShareLink(`${location.origin}${location.pathname}?space=${space.id}`, 'Ссылка на просмотр');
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
          this.showShareLink(`${location.origin}${location.pathname}?invite=${token}`, `Приглашение: ${ROLE_LABELS[role]}`);
        } catch (e) {
          this.toast(this.errorText(e));
        }
      };
    });
    $('btn-anchor').onclick = () => this.openAnchorPanel();
    $('btn-anchor-close').onclick = () => ($('anchor-panel').hidden = true);
    $('btn-anchor-set').onclick = () => void this.setAnchorHere();
    $('btn-anchor-align').onclick = () => {
      this.manual = { ...NO_MANUAL };
      this.align(true);
    };
    document.querySelectorAll<HTMLButtonElement>('[data-align]').forEach((b) => {
      b.onclick = () => this.nudge(b.dataset.align!);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
      b.onclick = () => {
        this.tab = b.dataset.tab as 'shop' | 'storage';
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
        this.toast('Ссылка скопирована');
      }
    } catch {
      /* the link stays visible in the field */
    }
  }

  private renderAccount(): void {
    const r = this.remote;
    const me = r?.me;
    $('account-status').textContent = me
      ? `Вы вошли как ${me.user.displayName}. Всё сохраняется в аккаунте.`
      : 'Гостевой режим: расстановка временная и пропадёт, когда закроешь вкладку.';
    $('btn-login').hidden = !!me;
    $('btn-logout').hidden = !me;
    $('btn-reset').hidden = this.repo !== this.guest;
    $('btn-my-space').hidden = !this.openSpaceId && !this.viewingSnapshot;
    const info = $('space-info');
    if (this.viewingSnapshot) {
      info.hidden = false;
      info.textContent = `3D-макет «${this.viewingSnapshot.title}» от ${this.viewingSnapshot.authorName}. Только просмотр — покрутите его в 3D или поставьте вокруг себя в AR.`;
    } else if (this.openSpaceId && this.snapshot) {
      info.hidden = false;
      info.textContent = `Открыто пространство «${this.snapshot.space.title}». Ваша роль: ${ROLE_LABELS[this.role]}.`;
    } else {
      info.hidden = true;
    }
    document.querySelectorAll<HTMLButtonElement>('[data-visibility]').forEach((b) =>
      b.classList.toggle('selected', b.dataset.visibility === this.snapshot?.space.visibility),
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
    $('presence').textContent = `👥 ${others + 1}`;
    $('topbar').hidden = !inGame;
    $('bottom').hidden = !inGame;
    $('crosshair').hidden = !(inGame && this.mode?.aimsWithCentre);
    $('btn-anchor').hidden = !(inGame && this.mode?.needsAnchor);
    $('mode-label').textContent = this.mode ? MODE_LABELS[this.mode.kind] + (this.mode.needsAnchor && !this.aligned ? ' · ⏳' : '') : '';
    $('coins').textContent = `🪙 ${this.coins}`;
    document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === this.tab));
    const stored = (this.snapshot?.placements ?? []).filter((p) => p.status === 'stored');
    $('storage-count').textContent = stored.length ? `(${stored.length})` : '';
    this.renderHint();
    this.renderActions();
    this.renderCatalog(stored);
  }

  private renderHint(): void {
    const el = $('hint');
    const st = this.controller.placing;
    if (!st) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.classList.toggle('bad', !st.valid);
    const how = this.mode?.aimsWithCentre ? 'Коснитесь экрана или нажмите «Поставить»' : 'Кликните, чтобы поставить';
    el.textContent = st.valid ? `${st.def.name}: ${how}` : hintText(st.hint) || 'Наведите на место';
  }

  private renderActions(): void {
    const box = $('actions');
    box.replaceChildren();
    const add = (label: string, cls: string, fn: () => void, disabled = false): void => {
      const b = document.createElement('button');
      b.className = `btn ${cls}`;
      b.textContent = label;
      b.disabled = disabled;
      b.onclick = fn;
      box.append(b);
    };
    const st = this.controller.placing;
    if (st) {
      const rotatable = st.def.placement !== 'hang';
      if (rotatable) add('⟲', '', () => this.controller.rotate(-ROTATE_STEP));
      add(st.moving ? 'Сюда' : `Поставить · ${st.def.price}`, 'btn-ok', () => void this.confirmPlacing(), !st.valid);
      if (rotatable) add('⟳', '', () => this.controller.rotate(ROTATE_STEP));
      add(st.moving ? 'Отмена' : 'Готово', '', () => this.controller.cancel());
      return;
    }
    const selected = this.snapshot?.placements.find((p) => p.id === this.controller.selectedId);
    if (selected && !this.canChange(selected)) {
      add(`Нельзя менять: ${this.role === 'viewer' ? 'вы зритель' : 'это чужой предмет'}`, '', () => this.controller.select(null));
      return;
    }
    if (selected) {
      const def = this.def(selected.itemDefId);
      add('Переместить', '', () => this.moveSelected());
      if (def && def.placement !== 'hang') {
        add('⟲', '', () => void this.rotateSelected(-ROTATE_STEP));
        add('⟳', '', () => void this.rotateSelected(ROTATE_STEP));
      }
      add('На склад', 'btn-danger', () => void this.storeSelected());
      add('✕', '', () => this.controller.select(null));
    }
  }

  private renderCatalog(stored: Placement[]): void {
    const box = $('catalog');
    box.replaceChildren();
    const activeDef = this.controller.placing && !this.controller.placing.moving ? this.controller.placing.def.id : null;
    const card = (def: ItemDef, sub: string, onClick: () => void, disabled: boolean): HTMLButtonElement => {
      const b = document.createElement('button');
      b.className = `card${def.id === activeDef ? ' active' : ''}`;
      b.disabled = disabled;
      const icon = document.createElement('div');
      icon.className = 'icon';
      const thumb = this.thumbs.get(def.id);
      if (thumb) {
        const img = document.createElement('img');
        img.src = thumb;
        img.alt = '';
        icon.append(img);
      } else {
        icon.textContent = iconOf(def);
        if (def.visual.kind === 'procedural' && def.visual.recipe === 'ball') icon.style.color = def.visual.color ?? '';
      }
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = def.name;
      const price = document.createElement('div');
      price.className = 'price';
      price.textContent = sub;
      b.append(icon, name, price);
      b.onclick = onClick;
      return b;
    };
    if (!this.canPlace) {
      const e = document.createElement('div');
      e.className = 'empty';
      e.textContent = this.viewingSnapshot
        ? 'Это 3D-макет: только просмотр. Нажмите «Моё пространство» на главном экране, чтобы украсить своё.'
        : this.repo.userId === 'anon'
          ? 'Режим просмотра. Войдите, чтобы украшать своё пространство.'
          : 'У вас доступ только на просмотр.';
      box.append(e);
      return;
    }
    if (this.tab === 'shop') {
      if (this.config?.ads.enabled && this.remote) {
        const ad = document.createElement('button');
        ad.className = 'card ad-card';
        ad.innerHTML = '<div class="icon">🎬</div><div class="name">Смотреть рекламу</div>';
        const price = document.createElement('div');
        price.className = 'price';
        price.textContent = `+${this.config.ads.reward} 🪙`;
        ad.append(price);
        ad.onclick = () => void this.watchAd();
        box.append(ad);
      }
      for (const def of this.manifest.catalog) {
        const owned = this.inventory[def.id] ?? 0;
        // Reward-only and retired items show up only when the player has one.
        if ((def.shopHidden || def.retired) && owned === 0) continue;
        const sub = owned > 0 ? `есть ×${owned}` : `🪙 ${def.price}`;
        box.append(card(def, sub, () => this.startPlacing(def), owned === 0 && this.coins < def.price));
      }
      return;
    }
    if (stored.length === 0) {
      const e = document.createElement('div');
      e.className = 'empty';
      e.textContent = 'Склад пуст. Выберите предмет в сцене и нажмите «На склад».';
      box.append(e);
      return;
    }
    const groups = new Map<string, Placement[]>();
    for (const p of stored.filter((x) => this.canChange(x))) groups.set(p.itemDefId, [...(groups.get(p.itemDefId) ?? []), p]);
    for (const [defId, items] of groups) {
      const def = this.def(defId);
      if (def) box.append(card(def, `×${items.length}`, () => this.startPlacing(def, items[0]!), false));
    }
  }

  private toast(msg: string): void {
    const el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (el.hidden = true), 2600);
  }
}
