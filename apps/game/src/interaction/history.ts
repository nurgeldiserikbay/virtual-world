/**
 * Undo and redo for what the player does to items: put down, move or re-hang,
 * put away into storage. Each step is replayed with the same two operations
 * the game already has: moving an item (which also brings a stored one back
 * into the scene) and putting it away. Coins are never involved: undoing a
 * purchase puts the item into storage, it doesn't refund it.
 */
import type { MovePatch, Placement } from '@vw/shared';

/** Where an item stands: enough to put it back exactly. */
export type Where = Pick<MovePatch, 'pos' | 'rot' | 'parentId' | 'slotIndex'> & { state?: Record<string, unknown> };

export type Step =
  /** A new item was put down. */
  | { kind: 'place'; id: string; where: Where }
  /** An item was moved (or a garland re-hung). */
  | { kind: 'move'; id: string; from: Where; to: Where }
  /** Items were put away: the one chosen and everything that stood or hung on it, parents first. */
  | { kind: 'store'; items: { id: string; where: Where }[] };

export interface HistoryOps {
  move(id: string, where: Where): Promise<void>;
  store(id: string): Promise<void>;
}

/** Steps remembered; older ones are forgotten. */
const LIMIT = 30;

export function whereOf(p: Placement): Where {
  return {
    pos: p.pos,
    rot: p.rot,
    parentId: p.parentId,
    slotIndex: p.slotIndex,
    ...(p.state ? { state: p.state } : {}),
  };
}

/** The item and everything standing or hanging on it (and on those), parents first. */
export function subtree(placements: readonly Placement[], id: string): Placement[] {
  const placed = placements.filter((p) => p.status === 'placed');
  const out: Placement[] = [];
  const queue = placed.filter((p) => p.id === id);
  while (queue.length) {
    const p = queue.shift()!;
    out.push(p);
    for (const c of placed) if (c.parentId === p.id) queue.push(c);
  }
  return out;
}

export class History {
  private readonly done: Step[] = [];
  private readonly undone: Step[] = [];
  /** Called when what can be undone or redone changes. */
  onChange: (() => void) | null = null;

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** A new action: it can be undone; anything undone before can't be redone anymore. */
  push(step: Step): void {
    this.done.push(step);
    if (this.done.length > LIMIT) this.done.shift();
    this.undone.length = 0;
    this.onChange?.();
  }

  /** Forgets everything (another space, a new session). */
  clear(): void {
    this.done.length = 0;
    this.undone.length = 0;
    this.onChange?.();
  }

  /** Undoes the last step; false when there was nothing to undo. Throws what the operations throw (the step stays). */
  async undo(ops: HistoryOps): Promise<boolean> {
    const step = this.done[this.done.length - 1];
    if (!step) return false;
    switch (step.kind) {
      case 'place':
        await ops.store(step.id);
        break;
      case 'move':
        await ops.move(step.id, step.from);
        break;
      case 'store':
        for (const it of step.items) await ops.move(it.id, it.where);
        break;
    }
    this.done.pop();
    this.undone.push(step);
    this.onChange?.();
    return true;
  }

  async redo(ops: HistoryOps): Promise<boolean> {
    const step = this.undone[this.undone.length - 1];
    if (!step) return false;
    switch (step.kind) {
      case 'place':
        await ops.move(step.id, step.where);
        break;
      case 'move':
        await ops.move(step.id, step.to);
        break;
      case 'store':
        await ops.store(step.items[0]!.id);
        break;
    }
    this.undone.pop();
    this.done.push(step);
    this.onChange?.();
    return true;
  }
}
