import {
  RepoError,
  type Anchor,
  type RoomSetup,
  type Placement,
  type Role,
  type Space,
  type SpaceEvent,
  type SpaceRepository,
  type SpaceSnapshot,
  type SpaceVisibility,
  type Wallet,
  type MovePatch,
} from '@vw/shared';

export interface Me {
  user: { id: string; email: string; displayName: string };
  wallet: Wallet;
  inventory: Record<string, number>;
  spaceSlots: number;
  spaceSlotPrice: number;
  spaces: { id: string; module: string; title: string }[];
}

export interface SnapshotData {
  id: string;
  spaceId: string | null;
  module: string;
  title: string;
  authorName: string;
  createdAt: string;
  placements: Placement[];
  hasThumb: boolean;
}

export interface QuestsInfo {
  day: string;
  quests: { id: string; goal: number; reward: number; progress: number; claimed: boolean }[];
}

export interface TipsInfo {
  total: number;
  /** How many people threw coins. */
  count: number;
  recent: { name: string; amount: number }[];
  amounts: number[];
}

export interface RatingInfo {
  season: { id: string; title: string } | null;
  score: number | null;
  votes: number;
  myScore: number | null;
  canRate: boolean;
  reason: string | null;
  remoteAllowed: boolean;
  hasAnchor?: boolean;
  minVisitSeconds?: number;
}

export interface BoardEntry {
  rank: number;
  spaceId: string;
  title: string;
  ownerId: string;
  ownerName: string;
  score: number;
  votes: number;
  snapshotId: string | null;
  seasonId?: string;
  seasonTitle?: string;
}

export interface ClientConfig {
  ads: { enabled: false } | { enabled: true; network: 'monetag'; zoneId: string; sdkSrc: string; reward: number; dailyLimit: number };
}

const TOKEN_KEY = 'vw:token';

/** API base: same origin in production (`/api`), or VITE_API_URL. */
export const API_BASE: string = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

function wsUrl(path: string): string {
  if (/^https?:/.test(API_BASE)) return API_BASE.replace(/^http/, 'ws') + path;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${API_BASE}${path}`;
}

/**
 * The free server falls asleep when nobody plays and takes up to a minute to
 * wake. A request that hangs that long gets reported, so the game can tell the
 * player what is going on instead of looking frozen.
 */
let onSlow: (() => void) | null = null;
export function setSlowRequestHandler(fn: () => void): void {
  onSlow = fn;
}

/** Starts waking the server as early as possible (the page has just opened). */
export function wakeServer(): void {
  void fetch(`${API_BASE}/health`, { cache: 'no-store' }).catch(() => undefined);
}

async function request<T>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
  const slow = window.setTimeout(() => onSlow?.(), 4000);
  try {
    return await requestNow<T>(method, path, token, body);
  } finally {
    window.clearTimeout(slow);
  }
}

async function requestNow<T>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new RepoError('network', 'no connection to the server');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return data as T;
  const code = String(data.error ?? '');
  const known: Record<string, RepoError['code']> = {
    not_enough_coins: 'not_enough_coins',
    no_space_slots: 'not_enough_coins',
    version_conflict: 'version_conflict',
    not_found: 'not_found',
    rejected: 'rejected',
    forbidden: 'forbidden',
    unauthorized: 'unauthorized',
  };
  throw new RepoError(known[code] ?? 'rejected', code || `HTTP ${res.status}`, typeof data.reason === 'string' ? data.reason : code);
}

/** Auth calls that do not need a repository instance. */
export const auth = {
  storedToken(): string | null {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  async register(email: string, password: string, displayName: string): Promise<string> {
    const r = await request<{ token: string }>('POST', '/auth/register', null, { email, password, displayName });
    localStorage.setItem(TOKEN_KEY, r.token);
    return r.token;
  },
  async login(email: string, password: string): Promise<string> {
    const r = await request<{ token: string }>('POST', '/auth/login', null, { email, password });
    localStorage.setItem(TOKEN_KEY, r.token);
    return r.token;
  },
  async logout(token: string): Promise<void> {
    await request('POST', '/auth/logout', token).catch(() => undefined);
    localStorage.removeItem(TOKEN_KEY);
  },
};

/** Talks to apps/server. Viewers without an account use it with `token = null`. */
export class RemoteRepo implements SpaceRepository {
  readonly kind = 'remote' as const;
  private meCache: Me | null = null;

  private constructor(
    readonly token: string | null,
    me: Me | null,
  ) {
    this.meCache = me;
  }

  /** Validates the token; returns null when it has expired. */
  static async connect(token: string, moduleId?: string): Promise<RemoteRepo | null> {
    // Asked at the same time as the account; used by the first loadMySpace.
    const space = moduleId ? request<SpaceSnapshot>('POST', `/me/space?module=${encodeURIComponent(moduleId)}`, token) : null;
    space?.catch(() => undefined);
    try {
      const me = await request<Me>('GET', '/me', token);
      const repo = new RemoteRepo(token, me);
      if (space && moduleId) repo.early = { moduleId, at: Date.now(), snap: space };
      return repo;
    } catch (e) {
      if (e instanceof RepoError && e.code === 'unauthorized') {
        localStorage.removeItem(TOKEN_KEY);
        return null;
      }
      throw e;
    }
  }

  /** Read-only access for someone without an account. */
  static anonymous(): RemoteRepo {
    return new RemoteRepo(null, null);
  }

  get userId(): string {
    return this.meCache?.user.id ?? 'anon';
  }

  get me(): Me | null {
    return this.meCache;
  }

  async refreshMe(): Promise<Me | null> {
    if (!this.token) return null;
    this.meCache = await request<Me>('GET', '/me', this.token);
    return this.meCache;
  }

  /** The player's space asked for while connecting (used once, within a few seconds). */
  private early: { moduleId: string; at: number; snap: Promise<SpaceSnapshot> } | null = null;

  async loadMySpace(moduleId: string): Promise<SpaceSnapshot> {
    const early = this.early;
    this.early = null;
    if (early && early.moduleId === moduleId && Date.now() - early.at < 15_000) {
      try {
        return await early.snap;
      } catch {
        /* ask again below */
      }
    }
    return request<SpaceSnapshot>('POST', `/me/space?module=${encodeURIComponent(moduleId)}`, this.token);
  }

  async loadSpace(spaceId: string): Promise<SpaceSnapshot> {
    return request<SpaceSnapshot>('GET', `/spaces/${encodeURIComponent(spaceId)}`, this.token);
  }

  async setAnchor(spaceId: string, anchor: Anchor): Promise<Space> {
    return request<Space>('PUT', `/spaces/${spaceId}/anchor`, this.token, anchor);
  }

  async setRoom(spaceId: string, room: RoomSetup | null): Promise<Space> {
    return request<Space>('PUT', `/spaces/${spaceId}/room`, this.token, { room });
  }

  async putRoomPhoto(spaceId: string, n: number, jpeg: Blob): Promise<void> {
    let res: Response;
    try {
      res = await fetch(`${API_BASE}/spaces/${spaceId}/room/photos/${n}`, {
        method: 'PUT',
        headers: { 'content-type': 'image/jpeg', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
        body: jpeg,
      });
    } catch {
      throw new RepoError('network', 'no connection to the server');
    }
    if (!res.ok) throw new RepoError(res.status === 403 ? 'forbidden' : 'rejected', `HTTP ${res.status}`);
  }

  async roomPhotoUrl(spaceId: string, n: number, version: string): Promise<string> {
    const res = await fetch(`${API_BASE}/spaces/${spaceId}/room/photos/${n}?v=${encodeURIComponent(version)}`, {
      headers: this.token ? { authorization: `Bearer ${this.token}` } : {},
    }).catch(() => null);
    if (!res?.ok) throw new RepoError(res?.status === 404 ? 'not_found' : 'network', 'photo unavailable');
    return URL.createObjectURL(await res.blob());
  }

  async place(spaceId: string, p: Omit<Placement, 'id' | 'version' | 'updatedAt' | 'spaceId'>): Promise<Placement> {
    const r = await request<{ placement: Placement }>('POST', `/spaces/${spaceId}/placements`, this.token, {
      itemDefId: p.itemDefId,
      parentId: p.parentId,
      slotIndex: p.slotIndex,
      pos: p.pos,
      rot: p.rot,
      ...(p.state ? { state: p.state } : {}),
    });
    return r.placement;
  }

  async move(spaceId: string, id: string, patch: MovePatch, version: number): Promise<Placement> {
    const r = await request<{ placement: Placement }>('PATCH', `/spaces/${spaceId}/placements/${id}`, this.token, { ...patch, version });
    return r.placement;
  }

  async store(spaceId: string, id: string): Promise<void> {
    await request('POST', `/spaces/${spaceId}/placements/${id}/store`, this.token);
  }

  async wallet(): Promise<Wallet> {
    return (await this.refreshMe())?.wallet ?? { coins: 0 };
  }

  async inventory(): Promise<Record<string, number>> {
    return this.meCache?.inventory ?? {};
  }

  async setVisibility(spaceId: string, visibility: SpaceVisibility): Promise<Space> {
    return request<Space>('PATCH', `/spaces/${spaceId}`, this.token, { visibility });
  }

  async createInvite(spaceId: string, role: Exclude<Role, 'owner'>): Promise<string> {
    return (await request<{ token: string }>('POST', `/spaces/${spaceId}/invites`, this.token, { role })).token;
  }

  async acceptInvite(token: string): Promise<{ spaceId: string; role: Role }> {
    return request('POST', `/invites/${encodeURIComponent(token)}/accept`, this.token);
  }

  async createSnapshot(spaceId: string, thumb: string | null): Promise<SnapshotData> {
    return request('POST', `/spaces/${spaceId}/snapshots`, this.token, { thumb });
  }

  /** Snapshots are public by link: no account needed. */
  static async getSnapshot(id: string): Promise<SnapshotData> {
    return request('GET', `/snapshots/${encodeURIComponent(id)}`, null);
  }

  static async config(): Promise<ClientConfig> {
    return request('GET', '/config', null);
  }

  async rating(spaceId: string): Promise<RatingInfo> {
    return request('GET', `/spaces/${spaceId}/rating`, this.token);
  }

  async rate(spaceId: string, score: number, geo: { lat: number; lng: number; accuracyM: number } | null): Promise<{ source: 'onsite' | 'remote'; weight: number }> {
    return request('PUT', `/spaces/${spaceId}/rating`, this.token, { score, geo });
  }

  /** Public trees of one map cell, with what stands in them (kept at the edge briefly). */
  static async cellTrees(cell: string): Promise<(Space & { ownerName: string; placements: Placement[] })[]> {
    return (await requestNow<{ spaces: (Space & { ownerName: string; placements: Placement[] })[] }>('GET', `/cells/${cell}/trees`, null)).spaces;
  }

  /** The cells of a region that hold public trees (shared cells.ts regions). */
  static async regionCells(region: string): Promise<string[]> {
    return (await requestNow<{ cells: { cell: string }[] }>('GET', `/regions/${region}/cells`, null)).cells.map((c) => c.cell);
  }

  /** This phone saw trees `a` and `b` exactly at once: where `b` stands in `a`'s frame. */
  async addLink(a: string, b: string, pose: { x: number; y: number; z: number; yaw: number }): Promise<boolean> {
    return (await request<{ trusted: boolean }>('POST', '/links', this.token, { a, b, pose })).trusted;
  }

  async visit(spaceId: string): Promise<void> {
    await request('POST', `/spaces/${spaceId}/visit`, this.token);
  }

  async leaderboard(kind: string, geo?: { lat: number; lng: number }): Promise<{ season: { title: string } | null; entries: BoardEntry[] }> {
    const q = new URLSearchParams({ kind, ...(geo ? { lat: String(geo.lat), lng: String(geo.lng), radiusM: '10000' } : {}) });
    return request('GET', `/leaderboard?${q}`, this.token);
  }

  async hall(): Promise<BoardEntry[]> {
    return (await request<{ entries: BoardEntry[] }>('GET', '/hall', this.token)).entries;
  }

  async setHallHidden(seasonId: string, spaceId: string, hidden: boolean): Promise<void> {
    await request('PATCH', `/hall/${seasonId}/${spaceId}`, this.token, { hidden });
  }

  async startAd(): Promise<{ ymid: string; zoneId: string; reward: number; left: number }> {
    return request('POST', '/ads/session', this.token);
  }

  async adStatus(ymid: string): Promise<{ status: string; reward: number; coins: number }> {
    return request('GET', `/ads/session/${ymid}`, this.token);
  }

  async quests(): Promise<QuestsInfo> {
    return request('GET', '/me/quests', this.token);
  }

  async claimQuest(id: string): Promise<QuestsInfo & { coins: number }> {
    return request('POST', `/me/quests/${id}/claim`, this.token);
  }

  async tips(spaceId: string): Promise<TipsInfo> {
    return request('GET', `/spaces/${spaceId}/tips`, this.token);
  }

  async tip(spaceId: string, amount: number): Promise<{ coins: number; total: number; count: number }> {
    return request('POST', `/spaces/${spaceId}/tips`, this.token, { amount });
  }

  async importGuest(draft: unknown): Promise<{ spaceId: string; imported: number; skipped: number }> {
    return request('POST', '/me/import-guest', this.token, draft);
  }

  /** Keeps a WebSocket open for the space and reconnects after drops. */
  subscribe(spaceId: string, onEvent: (e: SpaceEvent) => void): () => void {
    let ws: WebSocket | null = null;
    let closed = false;
    let retry = 0;
    let timer = 0;
    const open = (): void => {
      const q = `?space=${encodeURIComponent(spaceId)}${this.token ? `&token=${encodeURIComponent(this.token)}` : ''}`;
      ws = new WebSocket(wsUrl(`/ws${q}`));
      ws.onopen = () => {
        retry = 0;
      };
      ws.onmessage = (m) => {
        let msg: { type?: string; users?: { userId: string; displayName: string }[]; from?: string; amount?: number; total?: number };
        try {
          msg = JSON.parse(String(m.data));
        } catch {
          return;
        }
        if (msg.type === 'placement.upsert' || msg.type === 'space.updated') onEvent({ type: 'changed' });
        else if (msg.type === 'space.deleted') onEvent({ type: 'deleted' });
        else if (msg.type === 'presence' && msg.users) onEvent({ type: 'presence', users: msg.users });
        else if (msg.type === 'space.tip') onEvent({ type: 'tip', from: msg.from ?? '', amount: msg.amount ?? 0, total: msg.total ?? 0 });
      };
      ws.onclose = (e) => {
        if (closed || e.code === 4403 || e.code === 4404) return;
        timer = window.setTimeout(open, Math.min(15000, 1000 * 2 ** retry++));
      };
    };
    open();
    const ping = window.setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), 25000);
    return () => {
      closed = true;
      window.clearTimeout(timer);
      window.clearInterval(ping);
      ws?.close();
    };
  }
}
