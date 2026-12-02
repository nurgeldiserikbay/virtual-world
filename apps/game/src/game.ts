import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { GlowLayer } from '@babylonjs/core/Layers/glowLayer';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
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
  type SpaceRepository,
  type SpaceSnapshot,
} from '@vw/shared';
import { ItemRenderer } from './render/itemRenderer';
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
  private readonly environment: Mesh[] = [];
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

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly manifest: ModuleManifest,
    private readonly repo: SpaceRepository & { reset?: () => void },
  ) {
    this.engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true, alpha: true, xrCompatible: true }, true);
    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.05, 0.11, 0.17, 1);
    this.scene.ambientColor = new Color3(0.3, 0.3, 0.35);

    const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), this.scene);
    hemi.intensity = 0.85;
    hemi.groundColor = new Color3(0.35, 0.38, 0.45);
    const sun = new DirectionalLight('sun', new Vector3(-0.4, -1, 0.3), this.scene);
    sun.intensity = 0.6;
    const glow = new GlowLayer('glow', this.scene, { blurKernelSize: 32 });
    glow.intensity = 0.55;

    this.root = new TransformNode('space-root', this.scene);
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
    this.buildEnvironment();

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
    await this.reload();
    if (await isArSupported()) $('btn-mode-ar').hidden = false;
  }

  // ---------- data ----------

  private async reload(): Promise<void> {
    this.snapshot = await this.repo.loadMySpace(this.manifest.id);
    this.coins = (await this.repo.wallet()).coins;
    this.inventory = await this.repo.inventory();
    this.renderer.sync(this.snapshot.placements);
    this.renderUi();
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
    this.scene.clearColor = real ? new Color4(0, 0, 0, 0) : new Color4(0.05, 0.11, 0.17, 1);
    for (const m of this.environment) m.setEnabled(!real);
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
    this.scene.clearColor = new Color4(0.05, 0.11, 0.17, 1);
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
  }

  private async setAnchorHere(): Promise<void> {
    if (!this.snapshot || this.busy) return;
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

  private startPlacing(def: ItemDef, moving: Placement | null = null): void {
    if (!this.mode) return;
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
          { itemDefId: c.itemDefId, parentId: c.parentId, slotIndex: c.slotIndex, pos: c.pos, rot: c.rot, scale: 1, status: 'placed', placedBy: 'guest' },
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
      this.toast(e instanceof RepoError && e.code === 'not_enough_coins' ? 'Не хватает монет' : 'Не получилось сохранить');
      console.error(e);
    } finally {
      this.busy = false;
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
      this.repo.reset?.();
      await this.reload();
      this.toast('Начинаем заново');
    };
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

  private renderUi(): void {
    const inGame = this.mode !== null;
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
      icon.textContent = iconOf(def);
      if (def.visual.kind === 'procedural' && def.visual.recipe === 'ball') icon.style.color = def.visual.color ?? '';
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
    if (this.tab === 'shop') {
      for (const def of this.manifest.catalog) {
        const owned = this.inventory[def.id] ?? 0;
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
    for (const p of stored) groups.set(p.itemDefId, [...(groups.get(p.itemDefId) ?? []), p]);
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

  // ---------- 3D environment (only in the plain 3D view) ----------

  private buildEnvironment(): void {
    const r = this.manifest.limits.radiusM;
    const ground = CreateDisc('ground', { radius: r + 4, tessellation: 64 }, this.scene);
    ground.rotation.x = Math.PI / 2;
    const gm = new StandardMaterial('ground-mat', this.scene);
    gm.diffuseColor = Color3.FromHexString('#c9d6e4');
    gm.specularColor = Color3.Black();
    ground.material = gm;
    ground.isPickable = false;
    ground.parent = this.root;
    ground.position.y = -0.002;

    const ring = CreateTorus('boundary', { diameter: r * 2, thickness: 0.06, tessellation: 96 }, this.scene);
    const rm = new StandardMaterial('boundary-mat', this.scene);
    rm.diffuseColor = Color3.FromHexString('#8fb3d9');
    rm.alpha = 0.6;
    ring.material = rm;
    ring.isPickable = false;
    ring.parent = this.root;

    const centre = CreateTorus('centre', { diameter: 0.6, thickness: 0.02, tessellation: 40 }, this.scene);
    const cm = new StandardMaterial('centre-mat', this.scene);
    cm.diffuseColor = Color3.FromHexString('#e8b04a');
    centre.material = cm;
    centre.isPickable = false;
    centre.parent = this.root;
    this.environment.push(ground, ring, centre);
  }
}
