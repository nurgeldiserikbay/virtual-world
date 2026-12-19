import { metrics } from '../metrics';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { ROOM_MAX_PHOTOS, type RoomPhoto, type RoomSetup, type Space, type SpaceRepository } from '@vw/shared';
import { t, type Key } from '../i18n';
import type { CameraFrame } from '../modes/types';
import {
  averageMarker,
  heading,
  markerPose,
  matrixPose,
  pixelRay,
  pointToLocal,
  poseMatrix,
  rayPlane,
  rootFromMarker,
  rootFromTwoPoints,
  rootMatrix,
  worldToLocal,
  type RootPose,
} from './geometry';
import { findQr, markerSheet, markerUrl, spaceFromMarker } from './qr';
import { darkHour, PhotoFinder, photosToSources } from './photoFinder';
import { withoutMovers } from './movers';
import { addCrowdPrint, confirmByAgreement, listPrints, loadPrints, MAX_SOURCES, putOwnerPrint, worthSharing, type SourceTrust } from './printStore';
import { photoIntrinsics } from './relocMath';
import type { SourceIn } from './relocEngine';
import { cameraJob } from '../cameraJobs';
import { icon } from '../ui/icons';

/** What the room flow needs from the AR mode. */
export interface RoomArMode {
  readonly camera: Camera;
  readonly canSeeCamera: boolean;
  floorPoint(): Vector3 | null;
  floorFound(): boolean;
  grabFrame(maxWidth?: number, timeoutMs?: number): Promise<CameraFrame | null>;
  surfaceAlong(origin: Vector3, dir: Vector3): Promise<{ point: Vector3; normal: Vector3 } | null>;
}

/** What it needs from the game. */
export interface RoomHost {
  readonly root: TransformNode;
  ar(): RoomArMode | null;
  space(): Space | null;
  repo(): SpaceRepository;
  canEdit(): boolean;
  /** Where the main tree stands in the space's frame, if there is one. */
  treeLocal(): Vector3 | null;
  /** Something stands in the scene (a tree or anything else): its frame means a real spot now. */
  sceneStands(): boolean;
  spaceSaved(space: Space): void;
  toast(text: string, kind?: 'error' | 'reward'): void;
  /** The root was put somewhere on purpose: stop following the floor, re-attach to an AR anchor. */
  rootSettled(): void;
  /**
   * Moves the root to where it really belongs, gliding, once the player isn't
   * in the middle of placing something; then settles it.
   */
  glideRoot(pos: Vector3, yaw: number): void;
  /** The tree was found exactly in the real place, by its photos or the QR marker. */
  rootFound(via: 'photo' | 'marker' | 'taps'): void;
  showRoot(show: boolean): void;
  /** The player gave up finding the room: line the tree up by GPS instead. */
  findSkipped(): void;
  /** Remember the GPS spot too (for "trees nearby"). */
  saveGpsSpot(): void;
}

type Step = 'scan' | 'spot' | 'landmark' | 'home' | 'marker' | 'marker-scan' | 'saving' | 'find' | 'find-a' | 'find-b';

interface Shot {
  blob: Blob;
  world: Matrix;
  fovY: number;
  aspect: number;
  light?: number;
  /** Which way the camera looked (for spreading the shots around the room). */
  yaw: number;
}

const SECTORS = 12;
const SECTORS_NEEDED = 8;

/**
 * Room setup and finding the tree again. One sheet at the bottom of the AR
 * screen walks the player through the steps; taps on the scene go here while
 * a step waits for one.
 */
export class RoomFlow {
  private step: Step | null = null;
  private readonly el: HTMLElement;
  private timer = 0;
  // Setup state.
  private covered = new Set<number>();
  private shots: Shot[] = [];
  private hint: Shot | null = null;
  private spotWorld: Vector3 | null = null;
  private refs: RoomSetup['refs'] = null;
  private markerLocal: Matrix | null = null;
  private home: RoomSetup['home'] = 'flat';
  private storey = 1;
  private grabbing = false;
  // Finding state.
  private sightings: Matrix[] = [];
  private tapA: Vector3 | null = null;
  private hintUrl: string | null = null;
  private saveTimer = 0;
  /** Looks for the tree's spot in the saved room photos, quietly. */
  private finder: PhotoFinder | null = null;
  /** Watching for the QR marker in the background (no screen shown). */
  private quietTimer = 0;
  /** Pictures taken quietly while the player decorates. */
  private bg: { timer: number; covered: Set<number>; shots: Shot[]; saving: boolean } | null = null;

  constructor(
    private readonly host: RoomHost,
    parent: HTMLElement,
  ) {
    this.el = document.createElement('section');
    this.el.className = 'room-sheet';
    this.el.hidden = true;
    this.el.setAttribute('data-ui-block', '');
    parent.appendChild(this.el);
  }

  get active(): boolean {
    return this.step !== null;
  }

  /** Steps that wait for a tap on the floor. */
  get wantsTap(): boolean {
    return this.step === 'spot' || this.step === 'landmark' || this.step === 'find-a' || this.step === 'find-b';
  }

  // ---------- entry points ----------

  /**
   * On entering AR the tree is looked for quietly, never with a screen in the
   * way: the room photos and (if there is one) the printed QR marker are
   * matched with the camera while the player already plays. GPS puts the tree
   * roughly in place meanwhile; once found it glides onto its exact spot.
   * Finding by two taps stays in the tree's place panel ({@link findManually}).
   * Returns true when a flow took over the screen (never, now).
   */
  onEnterAr(): boolean {
    const room = this.host.space()?.room;
    this.startPhotoFind();
    this.stopQuiet();
    if (room?.marker && this.host.ar()?.canSeeCamera) {
      this.sightings = [];
      this.quietTimer = window.setInterval(() => void this.markerTick(), 700);
    }
    return false;
  }

  /** The player asked to find the tree by hand (the marker or two taps). */
  findManually(): void {
    this.stopQuiet();
    this.startFind();
  }

  /** A room the tree can be found in by hand: a marker, or the owner's two reference spots. */
  get canFindManually(): boolean {
    const room = this.host.space()?.room;
    return !!room && (!!room.marker || (!!room.refs && this.host.canEdit()));
  }

  private stopQuiet(): void {
    window.clearInterval(this.quietTimer);
    this.quietTimer = 0;
  }

  // ---------- finding the tree by the room photos ----------

  /**
   * With room photos saved, the tree finds its spot by itself: while the
   * player looks around, live camera frames are matched with the photos.
   * Meanwhile GPS (or the marker / two taps, if set up) keeps working.
   */
  private startPhotoFind(): void {
    this.stopPhotoFind();
    const space = this.host.space();
    const room = space?.room;
    const ar = this.host.ar();
    if (!space || !ar?.canSeeCamera) return;
    const repo = this.host.repo();
    const remote = repo.kind === 'remote';
    const photos = room?.photos ?? [];
    // Room photos the owner's phone has not turned into place prints yet.
    let missing: number[] = [];
    /** Sources before this index are the owner's room photos; after it, passers-by's prints. */
    let ownerSources = 0;
    /** Whether each source can be relied on (owner photos yes; passer-by prints once confirmed). */
    let trust: SourceTrust[] = [];
    let sourcePhotos: { n: number; w: number; h: number; fovY: number; pose: { pos: [number, number, number]; rot: [number, number, number, number] } }[] = [];
    const finder = new PhotoFinder(
      {
        grabFrame: (w, ms) => this.host.ar()?.grabFrame(w, ms) ?? Promise.resolve(null),
        sources: async () => {
          const pics = await photosToSources(photos, async (n) => {
            const url = await repo.roomPhotoUrl(space.id, n, room!.updatedAt);
            try {
              return await (await fetch(url)).blob();
            } finally {
              URL.revokeObjectURL(url);
            }
          });
          ownerSources = pics.length;
          sourcePhotos = pics.map((p) => ({ n: p.n, w: p.w, h: p.h, fovY: p.fovY, pose: p.pose as (typeof sourcePhotos)[number]['pose'] }));
          if (!remote) return pics;
          const list = await listPrints(space.id);
          const have = new Set(list.filter((p) => p.kind === 'owner').map((p) => p.n));
          missing = this.host.canEdit() ? pics.map((p) => p.n).filter((n) => !have.has(n)) : [];
          // Photos cover the owner prints; the rest is what passers-by added.
          const crowd = await loadPrints(space.id, { skip: new Set(pics.map((p) => p.n)), dark: darkHour(), max: Math.max(0, MAX_SOURCES - pics.length) });
          trust = [...pics.map(() => ({ trusted: true })), ...crowd.map((c) => ({ trusted: c.trusted, n: c.n }))];
          return [...pics, ...crowd] as SourceIn[];
        },
        sourceFeatures: (feats) => {
          // The owner's phone already picked the features out of the photos: store them as prints.
          if (!this.host.canEdit()) return;
          sourcePhotos.forEach((p, i) => {
            const f = feats[i];
            if (!f || !missing.includes(p.n)) return;
            const ph = photos.find((x) => x.n === p.n);
            const print = {
              pose: p.pose,
              k: photoIntrinsics(p.w, p.h, p.fovY),
              w: p.w,
              h: p.h,
              pts: f.pts,
              desc: f.desc,
              at: room!.updatedAt,
              ...(ph?.light !== undefined ? { light: ph.light } : {}),
            };
            // People and pets in the room photo are left out of the print.
            void this.photoBitmap(space.id, p.n, room!.updatedAt)
              .then((bmp) => (bmp ? withoutMovers(bmp, print).finally(() => bmp.close()) : print))
              .then((clean) => putOwnerPrint(space.id, p.n, clean));
          });
        },
        found: (fix, print, match) => {
          if (this.finder !== finder || this.host.space()?.id !== space.id) return;
          this.finder = null;
          this.place({ pos: new Vector3(fix.pos[0], fix.pos[1], fix.pos[2]), yaw: fix.yaw }, 'room.photoFound', 'photo');
          if (remote) confirmByAgreement(space.id, trust[match.source], trust[match.agreed]);
          if (remote && worthSharing(match, match.source < ownerSources)) {
            void print().then((p) => {
              if (metrics) metrics.printsShared++;
              return addCrowdPrint(space.id, p);
            });
          }
        },
      },
      // Exporting copies the photos' pixels once more: only when prints are worth making.
      { exportSources: remote && this.host.canEdit() && photos.length > 0 },
    );
    this.finder = finder;
    void finder.start();
  }

  /** A saved room photo as a picture, or null. */
  private async photoBitmap(spaceId: string, n: number, updatedAt: string): Promise<ImageBitmap | null> {
    try {
      const url = await this.host.repo().roomPhotoUrl(spaceId, n, updatedAt);
      try {
        return await createImageBitmap(await (await fetch(url)).blob());
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      return null;
    }
  }

  /** The tree of this space is being looked for in the camera now. */
  get finding(): boolean {
    return this.finder !== null;
  }

  stopPhotoFind(): void {
    this.finder?.stop();
    this.finder = null;
  }

  // ---------- quiet room photos ----------

  /**
   * In AR the owner is never stopped for a room scan: while they decorate,
   * pictures of the room are taken now and then from different directions
   * and saved with the space once the tree stands. Friends then see the tree
   * in the real room on the site. Precise return (two spots or a QR marker)
   * stays an option in the tree's place panel.
   */
  startBackground(): void {
    this.stopBackground();
    const space = this.host.space();
    const ar = this.host.ar();
    if (!space || !ar?.canSeeCamera || !this.host.canEdit() || space.room?.photos.length) return;
    this.bg = { timer: window.setInterval(() => void this.bgTick(), 600), covered: new Set(), shots: [], saving: false };
  }

  /** Leaving AR (or enough pictures): save what was taken, once something stands in the scene. */
  flushBackground(): void {
    const bg = this.bg;
    if (!bg || bg.saving) return;
    window.clearInterval(bg.timer);
    const space = this.host.space();
    if (!space || bg.shots.length < 3 || !this.host.sceneStands() || space.room?.photos.length) {
      this.bg = null;
      return;
    }
    bg.saving = true;
    // Positions relative to the space are taken now, while the scene is still where it stands.
    const root = this.rootPose();
    const shots = bg.shots.slice(0, ROOM_MAX_PHOTOS);
    const room: RoomSetup = {
      home: space.room?.home ?? 'flat',
      storey: space.room?.storey ?? null,
      refs: space.room?.refs ?? null,
      marker: space.room?.marker ?? null,
      photos: shots.map((s, n) => ({
        n,
        pose: matrixPose(worldToLocal(s.world, root)),
        fovY: s.fovY,
        aspect: s.aspect,
        ...(s.light !== undefined ? { light: Math.max(0, Math.min(1, s.light)) } : {}),
      })),
      hintPhoto: null,
      updatedAt: new Date().toISOString(),
    };
    const repo = this.host.repo();
    void (async () => {
      try {
        for (let i = 0; i < shots.length; i++) await repo.putRoomPhoto(space.id, i, shots[i]!.blob);
        this.host.spaceSaved(await repo.setRoom(space.id, room));
        this.host.toast(t('room.bgSaved'), 'reward');
      } catch {
        // Quietly: it is tried again next time in AR.
      } finally {
        if (this.bg === bg) this.bg = null;
      }
    })();
  }

  stopBackground(): void {
    if (this.bg) window.clearInterval(this.bg.timer);
    this.bg = null;
  }

  private async bgTick(): Promise<void> {
    const bg = this.bg;
    const ar = this.host.ar();
    if (!bg || !ar || bg.saving || this.step || this.grabbing) return;
    const f = ar.camera.getDirection(Vector3.Forward());
    if (!ar.floorFound() || Math.abs(f.y) > 0.6) return;
    const yaw = heading(f.x, f.z);
    const sector = Math.floor(((yaw + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS;
    if (bg.covered.has(sector)) return;
    this.grabbing = true;
    try {
      // A smaller picture: the player is busy decorating, the phone shouldn't stutter.
      const shot = await this.grabShot(yaw, 960);
      if (!shot || this.bg !== bg) return;
      bg.covered.add(sector);
      bg.shots.push(shot);
    } finally {
      this.grabbing = false;
    }
    if (bg.covered.size >= SECTORS_NEEDED || bg.shots.length >= ROOM_MAX_PHOTOS) {
      // Enough of the room: save as soon as something stands in the scene.
      if (this.host.sceneStands()) this.flushBackground();
      else window.clearInterval(bg.timer);
    }
  }

  startSetup(): void {
    this.stopBackground();
    this.stopPhotoFind();
    this.reset();
    const room = this.host.space()?.room;
    if (room) {
      this.home = room.home;
      this.storey = room.storey ?? 1;
    }
    this.go('scan');
  }

  /** Links a printed marker to the room as it stands now. */
  startMarkerOnly(): void {
    this.stopPhotoFind();
    if (!this.host.space()?.room) {
      this.startSetup();
      return;
    }
    this.reset();
    this.go('marker-scan');
  }

  /** Downloads / shares the printable marker sheet. */
  async downloadMarker(): Promise<void> {
    const space = this.host.space();
    if (!space) return;
    const canvas = await markerSheet(markerUrl(space.id), t('room.sheetTitle'), [t('room.sheetLine1'), t('room.sheetLine2'), t('room.sheetLine3')]);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return;
    const file = new File([blob], 'tree-marker.png', { type: 'image/png' });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    try {
      if (nav.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: t('room.sheetTitle') });
        return;
      }
    } catch {
      /* cancelled: fall back to a download */
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tree-marker.png';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  /** Tap on the scene. Returns true when the flow used it. */
  onTap(): boolean {
    if (!this.wantsTap) return false;
    const p = this.host.ar()?.floorPoint();
    if (!p) {
      this.host.toast(t('room.scanFloor'), 'error');
      return true;
    }
    if (this.step === 'spot') this.markSpot(p);
    else if (this.step === 'landmark') void this.markLandmark(p);
    else if (this.step === 'find-a') {
      this.tapA = p;
      this.go('find-b');
    } else if (this.step === 'find-b') this.finishTaps(p);
    return true;
  }

  /**
   * The root was moved by hand (nudged, "tree here"): the real-world points
   * didn't move, so their coordinates in the space's frame change.
   */
  rootMoved(before: RootPose): void {
    // Put somewhere by hand on purpose: the photos must not move it back.
    this.stopPhotoFind();
    const space = this.host.space();
    const room = space?.room;
    if (!room || !this.host.canEdit() || this.active) return;
    const now = this.rootPose();
    const fix = (m: Matrix) => worldToLocal(m.multiply(rootMatrix(before)), now);
    const fixPoint = (v: { x: number; y: number; z: number }) => pointToLocal(Vector3.TransformCoordinates(new Vector3(v.x, v.y, v.z), rootMatrix(before)), now);
    const next: RoomSetup = {
      ...room,
      refs: room.refs ? { a: fixPoint(room.refs.a), b: fixPoint(room.refs.b) } : null,
      marker: room.marker ? matrixPose(fix(poseMatrix(room.marker))) : null,
      photos: room.photos.map((p) => ({ ...p, pose: matrixPose(fix(poseMatrix(p.pose))) })),
      updatedAt: new Date().toISOString(),
    };
    this.host.spaceSaved({ ...space, room: next });
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      void this.host
        .repo()
        .setRoom(space.id, next)
        .then((s) => this.host.spaceSaved(s))
        .catch(() => undefined);
    }, 1500);
  }

  cancel(): void {
    this.stopPhotoFind();
    this.stopQuiet();
    const finding = this.step?.startsWith('find');
    this.close();
    if (finding) this.host.showRoot(true);
  }

  // ---------- setup ----------

  private reset(): void {
    this.covered.clear();
    this.shots = [];
    this.hint = null;
    this.spotWorld = null;
    this.refs = null;
    this.markerLocal = null;
    this.sightings = [];
    this.tapA = null;
  }

  private scanTick(): void {
    const ar = this.host.ar();
    if (!ar || this.step !== 'scan') return;
    const f = ar.camera.getDirection(Vector3.Forward());
    const yaw = heading(f.x, f.z);
    const level = Math.abs(f.y) < 0.6;
    if (ar.floorFound() && level) {
      const sector = Math.floor(((yaw + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS;
      const fresh = !this.covered.has(sector);
      this.covered.add(sector);
      if (fresh && ar.canSeeCamera && this.shots.length < ROOM_MAX_PHOTOS - 1 && !this.grabbing) void this.takeShot(yaw);
    }
    this.render();
  }

  /** One camera picture with where it was taken from. */
  private async grabShot(yaw: number, maxWidth = 1280): Promise<Shot | null> {
    const ar = this.host.ar();
    if (!ar) return null;
    // A room photo must be taken: it waits for the camera gate instead of skipping.
    const frame = await cameraJob('room-photo', () => ar.grabFrame(maxWidth), { wait: true });
    if (!frame) return null;
    const blob = await new Promise<Blob | null>((r) => frame.canvas.toBlob(r, 'image/jpeg', 0.82));
    if (!blob) return null;
    return {
      blob,
      world: Matrix.Compose(Vector3.One(), frame.rotation, frame.position),
      fovY: frame.fovY,
      aspect: frame.canvas.width / frame.canvas.height,
      light: frame.light,
      yaw,
    };
  }

  private async takeShot(yaw: number): Promise<Shot | null> {
    this.grabbing = true;
    try {
      const shot = await this.grabShot(yaw);
      if (!shot) return null;
      // Keep the shots spread around: skip one too close to another.
      if (this.step === 'scan' && this.shots.some((s) => Math.abs(Math.atan2(Math.sin(s.yaw - yaw), Math.cos(s.yaw - yaw))) < 0.35)) return null;
      if (this.step === 'scan') this.shots.push(shot);
      return shot;
    } finally {
      this.grabbing = false;
    }
  }

  private markSpot(p: Vector3): void {
    const root = this.host.root;
    // The tree (if any) moves to the tapped spot; the space keeps its turn.
    const tree = this.host.treeLocal() ?? Vector3.Zero();
    const turned = Vector3.TransformCoordinates(tree, Matrix.RotationY(root.rotation.y));
    root.position.set(p.x - turned.x, p.y, p.z - turned.z);
    this.spotWorld = p;
    this.host.rootSettled();
    this.go('landmark');
  }

  private async markLandmark(p: Vector3): Promise<void> {
    const a = this.spotWorld;
    if (!a) return;
    const d = Math.hypot(p.x - a.x, p.z - a.z);
    if (d < 0.5 || d > 6) {
      this.host.toast(t('room.landmarkFar'), 'error');
      return;
    }
    const root = this.rootPose();
    this.refs = { a: pointToLocal(a, root), b: pointToLocal(new Vector3(p.x, a.y, p.z), root) };
    // The picture from here shows the landmark: a hint for next time.
    if (this.host.ar()?.canSeeCamera) {
      const f = this.host.ar()!.camera.getDirection(Vector3.Forward());
      this.hint = await this.takeShot(heading(f.x, f.z));
    }
    this.go('home');
  }

  private async save(): Promise<void> {
    const space = this.host.space();
    if (!space) return;
    this.go('saving');
    const root = this.rootPose();
    const shots = [...this.shots];
    if (this.hint) shots.push(this.hint);
    const photos: RoomPhoto[] = shots.slice(0, ROOM_MAX_PHOTOS).map((s, n) => ({
      n,
      pose: matrixPose(worldToLocal(s.world, root)),
      fovY: s.fovY,
      aspect: s.aspect,
      ...(s.light !== undefined ? { light: Math.max(0, Math.min(1, s.light)) } : {}),
    }));
    const room: RoomSetup = {
      home: this.home,
      storey: this.home === 'flat' ? this.storey : null,
      refs: this.refs,
      marker: this.markerLocal ? matrixPose(this.markerLocal) : (space.room?.marker ?? null),
      photos,
      hintPhoto: this.hint && shots.length <= ROOM_MAX_PHOTOS ? shots.length - 1 : null,
      updatedAt: new Date().toISOString(),
    };
    const repo = this.host.repo();
    try {
      for (let i = 0; i < photos.length; i++) await repo.putRoomPhoto(space.id, i, shots[i]!.blob);
      const saved = await repo.setRoom(space.id, room);
      this.host.spaceSaved(saved);
      this.host.saveGpsSpot();
      this.host.toast(t('room.saved'), 'reward');
      this.close();
    } catch {
      this.host.toast(t('room.saveFailed'), 'error');
      this.go('marker');
    }
  }

  // ---------- markers ----------

  private async markerTick(): Promise<void> {
    const ar = this.host.ar();
    const space = this.host.space();
    const quiet = this.quietTimer !== 0 && this.step === null;
    if (!ar || !space || this.grabbing || !(this.step === 'marker-scan' || this.step === 'find' || quiet)) return;
    this.grabbing = true;
    try {
      const read = await cameraJob('qr', async () => {
        const f = await ar.grabFrame(1280);
        return f ? { frame: f, qr: await findQr(f.canvas) } : null;
      });
      if (!read) return;
      const { frame, qr } = read;
      if (!qr) return;
      const id = spaceFromMarker(qr.text);
      if (id !== space.id) {
        if (id && !quiet) this.host.toast(t('room.markerWrong'), 'error');
        return;
      }
      const m = await this.measureMarker(frame, qr.corners);
      if (!m) return;
      // Several close sightings, averaged: one picture can be a few cm off.
      const last = this.sightings[this.sightings.length - 1];
      if (last && Vector3.Distance(last.getTranslation(), m.getTranslation()) > 0.05) this.sightings = [];
      this.sightings.push(m);
      this.render();
      if (this.sightings.length >= 3) this.markerSeen(averageMarker(this.sightings));
    } finally {
      this.grabbing = false;
    }
  }

  private async measureMarker(frame: CameraFrame, corners: { x: number; y: number }[]): Promise<Matrix | null> {
    const ar = this.host.ar();
    if (!ar) return null;
    const cx = corners.reduce((s, c) => s + c.x, 0) / 4;
    const cy = corners.reduce((s, c) => s + c.y, 0) / 4;
    const mid = pixelRay(frame, cx, cy);
    const hit = await ar.surfaceAlong(mid.origin, mid.dir);
    if (!hit) return null;
    const n = hit.normal.clone();
    if (Vector3.Dot(n, frame.position.subtract(hit.point)) < 0) n.scaleInPlace(-1);
    const pts: Vector3[] = [];
    for (const c of corners) {
      const r = pixelRay(frame, c.x, c.y);
      const p = rayPlane(r.origin, r.dir, hit.point, n);
      if (!p) return null;
      pts.push(p);
    }
    const { matrix, size } = markerPose(pts, n);
    return size > 0.04 && size < 0.6 ? matrix : null;
  }

  private markerSeen(world: Matrix): void {
    this.sightings = [];
    if (this.step === 'marker-scan') {
      this.markerLocal = worldToLocal(world, this.rootPose());
      this.host.toast(t('room.markerOk'), 'reward');
      if (this.shots.length || this.refs) void this.save();
      else void this.saveMarkerOnly();
      return;
    }
    const room = this.host.space()?.room;
    if (!room?.marker) return;
    const r = rootFromMarker(poseMatrix(room.marker), world);
    this.place(r);
  }

  private async saveMarkerOnly(): Promise<void> {
    const space = this.host.space();
    if (!space?.room || !this.markerLocal) return;
    const room: RoomSetup = { ...space.room, marker: matrixPose(this.markerLocal), updatedAt: new Date().toISOString() };
    try {
      this.host.spaceSaved(await this.host.repo().setRoom(space.id, room));
    } catch {
      this.host.toast(t('room.saveFailed'), 'error');
    }
    this.close();
  }

  // ---------- finding the tree again ----------

  private startFind(): void {
    this.reset();
    this.host.showRoot(false);
    const room = this.host.space()?.room;
    const marker = !!room?.marker && !!this.host.ar()?.canSeeCamera;
    this.loadHint();
    this.go(marker ? 'find' : 'find-a');
  }

  private loadHint(): void {
    const space = this.host.space();
    const room = space?.room;
    if (this.hintUrl || !space || !room || room.hintPhoto === null) return;
    void this.host
      .repo()
      .roomPhotoUrl(space.id, room.hintPhoto, room.updatedAt)
      .then((url) => {
        this.hintUrl = url;
        this.render();
      })
      .catch(() => undefined);
  }

  private finishTaps(B: Vector3): void {
    const refs = this.host.space()?.room?.refs;
    const A = this.tapA;
    if (!refs || !A) return;
    const r = rootFromTwoPoints(refs.a, refs.b, A, B);
    if (Math.abs(r.stretch - 1) > 0.25) {
      this.host.toast(t('room.mismatch', { pct: Math.round(Math.abs(r.stretch - 1) * 100) }), 'error');
      this.tapA = null;
      this.go('find-a');
      return;
    }
    this.place(r, 'room.found', 'taps');
  }

  private place(r: RootPose, msg: Key = 'room.found', via: 'photo' | 'marker' | 'taps' = 'marker'): void {
    // Found: the other searches are no longer needed.
    this.stopQuiet();
    if (msg === 'room.found') this.stopPhotoFind();
    const root = this.host.root;
    if (root.isEnabled()) {
      // Already on screen (the player may be decorating): no jump, it glides there.
      this.host.glideRoot(r.pos, r.yaw);
    } else {
      root.position.copyFrom(r.pos);
      root.rotation.y = r.yaw;
      this.host.showRoot(true);
      this.host.rootSettled();
    }
    this.host.rootFound(via);
    this.host.toast(t(msg), 'reward');
    if (this.step?.startsWith('find')) this.close();
  }

  // ---------- sheet ----------

  private go(step: Step): void {
    this.step = step;
    document.body.classList.add('room-flow');
    window.clearInterval(this.timer);
    if (step === 'scan') this.timer = window.setInterval(() => this.scanTick(), 200);
    if (step === 'marker-scan' || step === 'find') this.timer = window.setInterval(() => void this.markerTick(), 350);
    this.render();
  }

  private close(): void {
    window.clearInterval(this.timer);
    this.step = null;
    document.body.classList.remove('room-flow');
    this.el.hidden = true;
    this.el.replaceChildren();
  }

  private rootPose(): RootPose {
    return { pos: this.host.root.position.clone(), yaw: this.host.root.rotation.y };
  }

  private render(): void {
    const step = this.step;
    if (!step) return;
    this.el.hidden = false;
    const parts: HTMLElement[] = [];
    const title = (k: Key) => parts.push(h('div', 'room-title', t(k)));
    const text = (k: Key, vars?: Record<string, string | number>) => parts.push(h('p', 'room-text', t(k, vars)));
    const buttons = (...bs: HTMLElement[]) => parts.push(h('div', 'room-buttons', ...bs));
    const ar = this.host.ar();

    switch (step) {
      case 'scan': {
        title('room.scanTitle');
        text(ar?.floorFound() ? 'room.scan' : 'room.scanFloor');
        if (ar && !ar.canSeeCamera) text('room.scanNoPhotos');
        const done = Math.min(1, this.covered.size / SECTORS_NEEDED);
        parts.push(ring(this.covered, SECTORS), progress(done));
        if (ar?.canSeeCamera) {
          const count = h('div', 'room-count', String(this.shots.length));
          count.insertAdjacentHTML('afterbegin', icon('camera'));
          parts.push(count);
        }
        buttons(btn(t('room.next'), 'btn-green', () => this.go('spot'), done < 0.5), btn(t('room.cancel'), 'btn-white', () => this.close()));
        break;
      }
      case 'spot':
        title('room.spotTitle');
        text('room.spot');
        buttons(btn(t('room.cancel'), 'btn-white', () => this.close()));
        break;
      case 'landmark':
        title('room.landmarkTitle');
        text('room.landmark');
        buttons(btn(t('room.back'), 'btn-white', () => this.go('spot')));
        break;
      case 'home': {
        title('room.homeTitle');
        text('room.home');
        const pick = (v: RoomSetup['home'], k: Key) =>
          btn(t(k), this.home === v ? 'btn-blue' : 'btn-white', () => {
            this.home = v;
            this.render();
          });
        parts.push(h('div', 'room-choice', pick('flat', 'room.flat'), pick('house', 'room.house'), pick('outside', 'room.outside')));
        if (this.home === 'flat') {
          parts.push(
            h(
              'div',
              'room-stepper',
              btn('−', 'btn-white key', () => {
                this.storey = Math.max(1, this.storey - 1);
                this.render();
              }),
              h('span', 'room-storey', t('room.storey', { n: this.storey })),
              btn('+', 'btn-white key', () => {
                this.storey = Math.min(150, this.storey + 1);
                this.render();
              }),
            ),
          );
        }
        buttons(btn(t('room.next'), 'btn-green', () => this.go('marker')));
        break;
      }
      case 'marker':
        title('room.markerTitle');
        text('room.marker');
        buttons(
          btn(t('room.markerMake'), 'btn-gold', () => void this.downloadMarker()),
          ...(ar?.canSeeCamera ? [btn(t('room.markerScan'), 'btn-blue', () => this.go('marker-scan'))] : []),
          btn(t('room.finish'), 'btn-green', () => void this.save()),
        );
        break;
      case 'marker-scan':
        title('room.markerTitle');
        text('room.markerLook');
        parts.push(progress(this.sightings.length / 3));
        buttons(btn(t('room.back'), 'btn-white', () => (this.shots.length || this.refs ? this.go('marker') : this.close())));
        break;
      case 'saving':
        title('room.savingTitle');
        text('room.saving');
        break;
      case 'find':
      case 'find-a':
      case 'find-b': {
        title('room.findTitle');
        text(step === 'find' ? 'room.findMarker' : step === 'find-a' ? 'room.findTapA' : 'room.findTapB');
        if (step === 'find') parts.push(progress(this.sightings.length / 3));
        if (step !== 'find' && this.hintUrl) {
          const img = document.createElement('img');
          img.className = 'room-hint';
          img.src = this.hintUrl;
          img.alt = '';
          parts.push(img, h('p', 'room-small', t('room.findHint')));
        }
        const refs = !!this.host.space()?.room?.refs;
        buttons(
          ...(step === 'find' && refs ? [btn(t('room.useTaps'), 'btn-blue', () => this.go('find-a'))] : []),
          btn(t('room.skip'), 'btn-white', () => {
            this.cancel();
            this.host.findSkipped();
          }),
        );
        break;
      }
    }
    this.el.replaceChildren(...parts);
  }
}

function h(tag: string, cls: string, ...children: (string | HTMLElement)[]): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) e.append(c);
  return e;
}

function btn(label: string, cls: string, onClick: () => void, disabled = false): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = `btn ${cls}`;
  b.textContent = label;
  b.disabled = disabled;
  b.onclick = onClick;
  return b;
}

function progress(f: number): HTMLElement {
  const bar = h('div', 'progress');
  const fill = h('div', '');
  fill.style.width = `${Math.round(Math.max(0, Math.min(1, f)) * 100)}%`;
  bar.append(fill);
  return bar;
}

/** Twelve dots around a circle: the directions already looked at. */
function ring(covered: Set<number>, n: number): HTMLElement {
  const r = h('div', 'room-ring');
  for (let i = 0; i < n; i++) {
    const d = h('i', covered.has(i) ? 'on' : '');
    const a = (i / n) * 2 * Math.PI;
    d.style.left = `${50 + Math.sin(a) * 42}%`;
    d.style.top = `${50 - Math.cos(a) * 42}%`;
    r.append(d);
  }
  return r;
}
