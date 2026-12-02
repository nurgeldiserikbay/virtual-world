import {
  RepoError,
  type Anchor,
  type Placement,
  type Role,
  type Space,
  type SpaceEvent,
  type SpaceRepository,
  type SpaceSnapshot,
  type SpaceVisibility,
  type Wallet,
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

const TOKEN_KEY = 'vw:token';

/** API base: same origin in production (`/api`), or VITE_API_URL. */
export const API_BASE: string = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

function wsUrl(path: string): string {
  if (/^https?:/.test(API_BASE)) return API_BASE.replace(/^http/, 'ws') + path;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${API_BASE}${path}`;
}

async function request<T>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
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
    throw new RepoError('network', 'Нет связи с сервером');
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
  static async connect(token: string): Promise<RemoteRepo | null> {
    try {
      const me = await request<Me>('GET', '/me', token);
      return new RemoteRepo(token, me);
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

  async loadMySpace(moduleId: string): Promise<SpaceSnapshot> {
    return request<SpaceSnapshot>('POST', `/me/space?module=${encodeURIComponent(moduleId)}`, this.token);
  }

  async loadSpace(spaceId: string): Promise<SpaceSnapshot> {
    return request<SpaceSnapshot>('GET', `/spaces/${encodeURIComponent(spaceId)}`, this.token);
  }

  async setAnchor(spaceId: string, anchor: Anchor): Promise<Space> {
    return request<Space>('PUT', `/spaces/${spaceId}/anchor`, this.token, anchor);
  }

  async place(spaceId: string, p: Omit<Placement, 'id' | 'version' | 'updatedAt' | 'spaceId'>): Promise<Placement> {
    const r = await request<{ placement: Placement }>('POST', `/spaces/${spaceId}/placements`, this.token, {
      itemDefId: p.itemDefId,
      parentId: p.parentId,
      slotIndex: p.slotIndex,
      pos: p.pos,
      rot: p.rot,
    });
    return r.placement;
  }

  async move(spaceId: string, id: string, patch: Pick<Placement, 'pos' | 'rot' | 'parentId' | 'slotIndex'>, version: number): Promise<Placement> {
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
        let msg: { type?: string; users?: { userId: string; displayName: string }[] };
        try {
          msg = JSON.parse(String(m.data));
        } catch {
          return;
        }
        if (msg.type === 'placement.upsert' || msg.type === 'space.updated') onEvent({ type: 'changed' });
        else if (msg.type === 'space.deleted') onEvent({ type: 'deleted' });
        else if (msg.type === 'presence' && msg.users) onEvent({ type: 'presence', users: msg.users });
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
