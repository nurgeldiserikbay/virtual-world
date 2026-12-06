import { t } from '../i18n';
import {
  RepoError,
  type Anchor,
  type RoomSetup,
  ROOM_MAX_PHOTOS,
  type ModuleManifest,
  type Placement,
  type Space,
  type SpaceRepository,
  type SpaceSnapshot,
  type Wallet,
  type MovePatch,
} from '@vw/shared';

/** Starting coins for a guest (and the cap carried over on sign-up). */
export const GUEST_START_COINS = 1000;

interface GuestState {
  space: Space;
  placements: Placement[];
  coins: number;
  inventory: Record<string, number>;
}

function uid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Guest mode: everything lives in sessionStorage — it survives a page reload but
 * disappears when the tab is closed. On sign-up the draft is sent to the server
 * as is (see the architecture doc, "guest mode").
 */
export class LocalRepo implements SpaceRepository {
  readonly kind = 'local' as const;
  readonly userId = 'guest';
  private state: GuestState | null = null;

  constructor(
    private readonly manifests: ModuleManifest[],
    private readonly storage: Storage = sessionStorage,
    private readonly key = 'vw:guest:v1',
  ) {}

  private load(moduleId: string): GuestState {
    if (this.state) return this.state;
    const raw = this.storage.getItem(this.key);
    if (raw) {
      try {
        this.state = JSON.parse(raw) as GuestState;
        return this.state;
      } catch {
        /* corrupted draft — start over */
      }
    }
    const manifest = this.manifests.find((m) => m.id === moduleId);
    this.state = {
      space: {
        id: uid(),
        ownerId: 'guest',
        module: moduleId,
        title: t('space.default'),
        anchor: null,
        room: null,
        radiusM: manifest?.limits.radiusM ?? 20,
        visibility: 'private',
        maxItems: manifest?.limits.maxItems ?? 300,
        version: 1,
      },
      placements: [],
      coins: GUEST_START_COINS,
      inventory: {},
    };
    this.save();
    return this.state;
  }

  private save(): void {
    if (this.state) this.storage.setItem(this.key, JSON.stringify(this.state));
  }

  private require(): GuestState {
    if (!this.state) throw new RepoError('not_found', 'space not loaded');
    return this.state;
  }

  async loadMySpace(moduleId: string): Promise<SpaceSnapshot> {
    const s = this.load(moduleId);
    return { space: structuredClone(s.space), placements: structuredClone(s.placements), role: 'owner' };
  }

  async setAnchor(_spaceId: string, anchor: Anchor): Promise<Space> {
    const s = this.require();
    s.space = { ...s.space, anchor, version: s.space.version + 1 };
    this.save();
    return structuredClone(s.space);
  }

  async setRoom(_spaceId: string, room: RoomSetup | null): Promise<Space> {
    const s = this.require();
    s.space = { ...s.space, room, version: s.space.version + 1 };
    this.save();
    const keep = new Set(room?.photos.map((p) => p.n) ?? []);
    const cache = await localPhotos();
    if (cache) for (let n = 0; n < ROOM_MAX_PHOTOS; n++) if (!keep.has(n)) await cache.delete(localPhotoKey(n));
    return structuredClone(s.space);
  }

  async putRoomPhoto(_spaceId: string, n: number, jpeg: Blob): Promise<void> {
    const cache = await localPhotos();
    if (!cache) throw new RepoError('rejected', 'no storage for photos');
    await cache.put(localPhotoKey(n), new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }));
  }

  async roomPhotoUrl(_spaceId: string, n: number): Promise<string> {
    const hit = await (await localPhotos())?.match(localPhotoKey(n));
    if (!hit) throw new RepoError('not_found', 'photo unavailable');
    return URL.createObjectURL(await hit.blob());
  }

  async place(
    spaceId: string,
    input: Omit<Placement, 'id' | 'version' | 'updatedAt' | 'spaceId'>,
    price: number,
  ): Promise<Placement> {
    const s = this.require();
    const have = s.inventory[input.itemDefId] ?? 0;
    if (have > 0) {
      s.inventory[input.itemDefId] = have - 1;
    } else {
      if (s.coins < price) throw new RepoError('not_enough_coins');
      s.coins -= price;
    }
    const p: Placement = { ...input, id: uid(), spaceId, version: 1, updatedAt: new Date().toISOString() };
    s.placements.push(p);
    this.save();
    return structuredClone(p);
  }

  async move(
    _spaceId: string,
    id: string,
    patch: MovePatch,
    version: number,
  ): Promise<Placement> {
    const s = this.require();
    const i = s.placements.findIndex((p) => p.id === id);
    const cur = s.placements[i];
    if (!cur) throw new RepoError('not_found');
    if (cur.version !== version) throw new RepoError('version_conflict');
    const next: Placement = { ...cur, ...patch, status: 'placed', version: cur.version + 1, updatedAt: new Date().toISOString() };
    s.placements[i] = next;
    this.save();
    return structuredClone(next);
  }

  async store(_spaceId: string, id: string): Promise<void> {
    const s = this.require();
    // The item and everything on it go to the space storage.
    const ids = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of s.placements) {
        if (p.parentId && ids.has(p.parentId) && !ids.has(p.id)) {
          ids.add(p.id);
          grew = true;
        }
      }
    }
    s.placements = s.placements.map((p) =>
      ids.has(p.id)
        ? { ...p, status: 'stored' as const, parentId: null, slotIndex: null, version: p.version + 1, updatedAt: new Date().toISOString() }
        : p,
    );
    this.save();
  }

  async wallet(): Promise<Wallet> {
    return { coins: this.require().coins };
  }

  async inventory(): Promise<Record<string, number>> {
    return { ...this.require().inventory };
  }

  /** True when the guest has placed or stored anything. */
  hasDraft(): boolean {
    const raw = this.storage.getItem(this.key);
    if (!raw) return false;
    try {
      const s = JSON.parse(raw) as GuestState;
      return s.placements.length > 0 || s.space.anchor !== null;
    } catch {
      return false;
    }
  }

  /** The draft in the form the server's import endpoint expects. */
  draft(): { module: string; anchor: Anchor | null; placements: Pick<Placement, 'id' | 'itemDefId' | 'parentId' | 'slotIndex' | 'pos' | 'rot' | 'status' | 'state'>[] } | null {
    const raw = this.storage.getItem(this.key);
    if (!raw) return null;
    const s = JSON.parse(raw) as GuestState;
    return {
      module: s.space.module,
      anchor: s.space.anchor,
      placements: s.placements.map(({ id, itemDefId, parentId, slotIndex, pos, rot, status, state }) => ({ id, itemDefId, parentId, slotIndex, pos, rot, status, ...(state ? { state } : {}) })),
    };
  }

  /** Clears the guest draft (used by the "start over" button). */
  reset(): void {
    this.storage.removeItem(this.key);
    this.state = null;
  }
}

/** Guests keep room photos on the device, in the Cache Storage. */
async function localPhotos(): Promise<Cache | null> {
  try {
    return await caches.open('guest-room-v1');
  } catch {
    return null;
  }
}

function localPhotoKey(n: number): string {
  return `${location.origin}/__guest-room/${n}.jpg`;
}
