import type { Anchor, Placement, Role, RoomSetup, Space } from './types.js';

/** A move: where the item goes; garlands also send their new points. */
export type MovePatch = Pick<Placement, 'pos' | 'rot' | 'parentId' | 'slotIndex'> & { state?: Record<string, unknown> };

export interface Wallet {
  coins: number;
}

export interface SpaceSnapshot {
  space: Space;
  placements: Placement[];
  /** Role of the current player in this space. */
  role: Role;
}

/** Live changes of a space pushed by the server. */
export type SpaceEvent =
  | { type: 'changed' }
  | { type: 'deleted' }
  | { type: 'presence'; users: { userId: string; displayName: string }[] }
  /** Someone threw coins to this tree. */
  | { type: 'tip'; from: string; amount: number; total: number };

/**
 * Everything the game reads and writes goes through this interface.
 * RemoteRepo talks to the server; LocalRepo keeps data on the device for guests.
 * The game code is the same for both.
 */
export interface SpaceRepository {
  readonly kind: 'local' | 'remote';
  /** Id of the current player ('guest' in guest mode). */
  readonly userId: string;
  loadMySpace(moduleId: string): Promise<SpaceSnapshot>;
  /** Opens someone else's space (shared by link or invite). */
  loadSpace?(spaceId: string): Promise<SpaceSnapshot>;
  setAnchor(spaceId: string, anchor: Anchor): Promise<Space>;
  /** Saves the real room behind the space (null forgets it and its photos). */
  setRoom(spaceId: string, room: RoomSetup | null): Promise<Space>;
  /** Stores photo `n` of the room (JPEG). */
  putRoomPhoto(spaceId: string, n: number, jpeg: Blob): Promise<void>;
  /** Loads photo `n` of the room; returns an object URL the caller revokes. */
  roomPhotoUrl(spaceId: string, n: number, version: string): Promise<string>;
  /** Places a new item. Buys it first when the inventory has none. */
  place(spaceId: string, placement: Omit<Placement, 'id' | 'version' | 'updatedAt' | 'spaceId'>, price: number): Promise<Placement>;
  /** Moves an existing item. Fails when `version` is stale. */
  move(spaceId: string, id: string, patch: MovePatch, version: number): Promise<Placement>;
  /** Detaches an item (and everything on it) into the space storage. */
  store(spaceId: string, id: string): Promise<void>;
  wallet(): Promise<Wallet>;
  inventory(): Promise<Record<string, number>>;
  /** Live updates; returns an unsubscribe function. */
  subscribe?(spaceId: string, onEvent: (e: SpaceEvent) => void): () => void;
}

export type RepoErrorCode =
  | 'not_enough_coins'
  | 'version_conflict'
  | 'not_found'
  | 'rejected'
  | 'forbidden'
  | 'unauthorized'
  | 'network';

export class RepoError extends Error {
  constructor(
    public readonly code: RepoErrorCode,
    message?: string,
    /** Placement failure reason when code is 'rejected'. */
    public readonly reason?: string,
  ) {
    super(message ?? code);
  }
}
