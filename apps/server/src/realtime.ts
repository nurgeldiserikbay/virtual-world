import type { WebSocket } from 'ws';
import type { Placement, Role } from '@vw/shared';

/** Messages the server sends to everyone watching a space. */
export type ServerEvent =
  | { type: 'hello'; spaceId: string; role: Role; spaceVersion: number }
  | { type: 'placement.upsert'; placements: Placement[]; spaceVersion: number; by: string }
  | { type: 'space.updated'; spaceVersion: number }
  | { type: 'space.deleted' }
  | { type: 'space.tip'; from: string; amount: number; total: number }
  | { type: 'presence'; users: { userId: string; displayName: string }[] }
  | { type: 'drag'; placementId: string; pos: { x: number; y: number; z: number }; rot: [number, number, number, number]; by: string };

interface Client {
  socket: WebSocket;
  userId: string;
  displayName: string;
  role: Role;
}

/**
 * One channel per space. Persistent changes are broadcast after the database
 * transaction commits; drag positions are relayed as is and never stored.
 */
export class RealtimeHub {
  private readonly channels = new Map<string, Set<Client>>();

  join(spaceId: string, client: Client): () => void {
    let set = this.channels.get(spaceId);
    if (!set) {
      set = new Set();
      this.channels.set(spaceId, set);
    }
    set.add(client);
    this.broadcastPresence(spaceId);
    return () => {
      set!.delete(client);
      if (set!.size === 0) this.channels.delete(spaceId);
      else this.broadcastPresence(spaceId);
    };
  }

  publish(spaceId: string, event: ServerEvent, except?: WebSocket): void {
    const set = this.channels.get(spaceId);
    if (!set) return;
    const data = JSON.stringify(event);
    for (const c of set) {
      if (c.socket !== except && c.socket.readyState === c.socket.OPEN) c.socket.send(data);
    }
  }

  watchers(spaceId: string): number {
    return this.channels.get(spaceId)?.size ?? 0;
  }

  private broadcastPresence(spaceId: string): void {
    const set = this.channels.get(spaceId);
    if (!set) return;
    const seen = new Map<string, string>();
    for (const c of set) seen.set(c.userId, c.displayName);
    this.publish(spaceId, { type: 'presence', users: [...seen].map(([userId, displayName]) => ({ userId, displayName })) });
  }
}
