import { randomUUID } from 'node:crypto';
import { isRopeItem, magicStateOf, ropeSpec, type Anchor, type Placement } from '@vw/shared';
import type { Queryable } from './db.js';
import { ApiError } from './errors.js';
import { buyRope, takeOrBuy } from './economy.js';
import { getSpace, mySpace, placeItem, setAnchor, type Ctx } from './spaces.js';

export interface GuestDraft {
  module: string;
  anchor: Anchor | null;
  placements: (Pick<Placement, 'id' | 'itemDefId' | 'parentId' | 'slotIndex' | 'pos' | 'rot' | 'status'> & { state?: Record<string, unknown> | undefined })[];
}

export interface ImportResult {
  spaceId: string;
  imported: number;
  skipped: number;
}

/**
 * Moves a guest draft into the new account. The server does not trust the
 * guest's coins: every item is bought again at catalogue prices from the
 * sign-up bonus (equal to the guest's starting coins) and checked with the
 * same placement rules. Items that do not fit or are not affordable are skipped.
 */
export async function importGuest(q: Queryable, ctx: Ctx, userId: string, draft: GuestDraft): Promise<ImportResult> {
  const flag = await q.query<{ guest_imported: boolean }>('SELECT guest_imported FROM users WHERE id = $1 FOR UPDATE', [userId]);
  if (flag.rows[0]?.guest_imported) throw new ApiError('already_imported');
  await q.query('UPDATE users SET guest_imported = true WHERE id = $1', [userId]);

  const space = await mySpace(q, ctx, userId, draft.module);
  if (draft.anchor && !(await getSpace(q, space.id)).anchor) await setAnchor(q, space.id, draft.anchor);

  // Parents first, so children can be re-linked to their new ids.
  const byId = new Map(draft.placements.map((p) => [p.id, p] as const));
  const depth = (p: GuestDraft['placements'][number]): number => {
    let d = 0;
    let cur = p.parentId;
    while (cur && d < 8) {
      d++;
      cur = byId.get(cur)?.parentId ?? null;
    }
    return d;
  };
  const ordered = [...draft.placements].sort((a, b) => depth(a) - depth(b));
  const newIds = new Map<string, string>();
  let imported = 0;
  let skipped = 0;

  for (const p of ordered) {
    const def = ctx.defs(p.itemDefId);
    if (!def || def.module !== draft.module) {
      skipped++;
      continue;
    }
    try {
      if (p.status === 'stored') {
        const rope = isRopeItem(def) ? (p.state as { length?: number } | undefined) : undefined;
        if (rope && !ropeSpec(def)!.lengths.includes(rope.length ?? -1)) throw new ApiError('rejected', { reason: 'bad_length' });
        if (rope) await buyRope(q, userId, def, rope.length!);
        else await takeOrBuy(q, userId, def);
        const id = randomUUID();
        await q.query(
          `INSERT INTO placements (id, space_id, item_def_id, pos, rot, status, state, placed_by) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, 'stored', $6::jsonb, $7)`,
          [id, space.id, def.id, JSON.stringify(p.pos), JSON.stringify(p.rot), rope ? JSON.stringify(p.state) : magicJson(def, p.state), userId],
        );
        newIds.set(p.id, id);
      } else {
        const parentId = p.parentId ? (newIds.get(p.parentId) ?? null) : null;
        if (p.parentId && !parentId) throw new ApiError('rejected', { reason: 'no_parent' });
        const { placement } = await placeItem(q, ctx, space.id, userId, {
          itemDefId: def.id,
          parentId,
          slotIndex: p.slotIndex,
          pos: p.pos,
          rot: p.rot,
          state: p.state,
        });
        newIds.set(p.id, placement.id);
      }
      imported++;
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'rejected' || e.code === 'not_enough_coins')) {
        skipped++;
        continue;
      }
      throw e;
    }
  }
  return { spaceId: space.id, imported, skipped };
}

function magicJson(def: Parameters<typeof magicStateOf>[0], state: unknown): string | null {
  const m = magicStateOf(def, state);
  return m ? JSON.stringify(m) : null;
}
