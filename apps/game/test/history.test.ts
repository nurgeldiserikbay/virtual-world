import { describe, expect, it } from 'vitest';
import type { Placement } from '@vw/shared';
import { History, subtree, whereOf, type Where } from '../src/interaction/history';

/** A tiny space: what the server does on move (puts back into the scene) and store (detaches the item and what is on it). */
function space(initial: Placement[]) {
  const items = new Map(initial.map((p) => [p.id, { ...p }]));
  return {
    items,
    ops: {
      async move(id: string, w: Where) {
        const p = items.get(id)!;
        Object.assign(p, w, { status: 'placed' });
      },
      async store(id: string) {
        for (const p of subtree([...items.values()], id)) Object.assign(p, { status: 'stored', parentId: null, slotIndex: null });
      },
    },
  };
}

const item = (id: string, x: number, parentId: string | null = null, slotIndex: number | null = null): Placement => ({
  id,
  spaceId: 's',
  itemDefId: 'x',
  parentId,
  slotIndex,
  pos: { x, y: 0, z: 0 },
  rot: [0, 0, 0, 1],
  scale: 1,
  status: 'placed',
  placedBy: 'u',
  version: 1,
  updatedAt: '2026-12-01T00:00:00Z',
});

describe('undo and redo', () => {
  it('a move goes back and forth', async () => {
    const s = space([item('a', 0)]);
    const h = new History();
    const from = whereOf(s.items.get('a')!);
    await s.ops.move('a', { ...from, pos: { x: 2, y: 0, z: 0 } });
    h.push({ kind: 'move', id: 'a', from, to: whereOf(s.items.get('a')!) });
    expect(await h.undo(s.ops)).toBe(true);
    expect(s.items.get('a')!.pos.x).toBe(0);
    expect(h.canRedo).toBe(true);
    await h.redo(s.ops);
    expect(s.items.get('a')!.pos.x).toBe(2);
  });

  it('undoing a new item puts it into storage; redo puts it back where it was', async () => {
    const s = space([item('a', 1)]);
    const h = new History();
    h.push({ kind: 'place', id: 'a', where: whereOf(s.items.get('a')!) });
    await h.undo(s.ops);
    expect(s.items.get('a')!.status).toBe('stored');
    await h.redo(s.ops);
    expect(s.items.get('a')).toMatchObject({ status: 'placed', pos: { x: 1, y: 0, z: 0 } });
  });

  it('undoing "put away" brings back the tree and the baubles on it, in their slots', async () => {
    const s = space([item('tree', 0), item('ball', 0.1, 'tree', 3), item('star', 0, 'tree', 0)]);
    const h = new History();
    const items = subtree([...s.items.values()], 'tree').map((p) => ({ id: p.id, where: whereOf(p) }));
    expect(items.map((i) => i.id)).toEqual(['tree', 'ball', 'star']);
    await s.ops.store('tree');
    h.push({ kind: 'store', items });
    expect(s.items.get('ball')!.parentId).toBeNull();
    await h.undo(s.ops);
    expect(s.items.get('ball')).toMatchObject({ status: 'placed', parentId: 'tree', slotIndex: 3 });
    expect(s.items.get('star')).toMatchObject({ status: 'placed', parentId: 'tree', slotIndex: 0 });
    await h.redo(s.ops);
    expect([...s.items.values()].every((p) => p.status === 'stored')).toBe(true);
  });

  it('a new action forgets what was undone; a failed undo keeps the step', async () => {
    const s = space([item('a', 0), item('b', 0)]);
    const h = new History();
    h.push({ kind: 'place', id: 'a', where: whereOf(s.items.get('a')!) });
    await h.undo(s.ops);
    h.push({ kind: 'place', id: 'b', where: whereOf(s.items.get('b')!) });
    expect(h.canRedo).toBe(false);
    const failing = { ...s.ops, store: async () => Promise.reject(new Error('offline')) };
    await expect(h.undo(failing)).rejects.toThrow('offline');
    expect(h.canUndo).toBe(true);
  });
});
