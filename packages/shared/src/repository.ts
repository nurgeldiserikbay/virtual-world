import type { Anchor, Placement, Space } from './types.js';

export interface Wallet {
  coins: number;
}

export interface SpaceSnapshot {
  space: Space;
  placements: Placement[];
}

/**
 * Everything the game reads and writes goes through this interface.
 * RemoteRepo talks to the server; LocalRepo keeps data on the device for guests.
 * The game code is the same for both.
 */
export interface SpaceRepository {
  readonly kind: 'local' | 'remote';
  loadMySpace(moduleId: string): Promise<SpaceSnapshot>;
  setAnchor(spaceId: string, anchor: Anchor): Promise<Space>;
  /** Places a new item. Buys it first when the inventory has none. */
  place(spaceId: string, placement: Omit<Placement, 'id' | 'version' | 'updatedAt' | 'spaceId'>, price: number): Promise<Placement>;
  /** Moves an existing item. Fails when `version` is stale. */
  move(spaceId: string, id: string, patch: Pick<Placement, 'pos' | 'rot' | 'parentId' | 'slotIndex'>, version: number): Promise<Placement>;
  /** Detaches an item (and everything on it) into the space storage. */
  store(spaceId: string, id: string): Promise<void>;
  wallet(): Promise<Wallet>;
  inventory(): Promise<Record<string, number>>;
}

export class RepoError extends Error {
  constructor(
    public readonly code: 'not_enough_coins' | 'version_conflict' | 'not_found' | 'rejected',
    message?: string,
  ) {
    super(message ?? code);
  }
}
