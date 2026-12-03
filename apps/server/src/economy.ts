import { ropePrice, type ItemDef } from '@vw/shared';
import type { Queryable } from './db.js';
import { ApiError } from './errors.js';

export const CURRENCY = 'coins';
/** Coins every new account starts with (same as a guest, so a guest draft carries over). */
export const SIGNUP_BONUS = 1000;
/** Price of one extra space slot; the first space is free. */
export const SPACE_SLOT_PRICE = 500;
export const FREE_SPACES = 1;

export type LedgerReason =
  | 'signup_bonus'
  | 'purchase'
  | 'space_slot'
  | 'ad_reward'
  | 'iap_purchase'
  | 'guest_transfer'
  | 'season_reward'
  | 'admin_adjust'
  | 'tip_sent'
  | 'tip_received'
  | 'quest';

/**
 * Changes the balance and writes the journal in the same transaction.
 * A debit that would make the balance negative fails with not_enough_coins.
 */
export async function changeBalance(q: Queryable, userId: string, delta: number, reason: LedgerReason, refId: string | null = null): Promise<number> {
  const { rows } =
    delta < 0
      ? await q.query<{ balance: number }>(
          `UPDATE wallets SET balance = balance + $3
           WHERE user_id = $1 AND currency = $2 AND balance + $3 >= 0
           RETURNING balance`,
          [userId, CURRENCY, delta],
        )
      : await q.query<{ balance: number }>(
          `INSERT INTO wallets (user_id, currency, balance) VALUES ($1, $2, $3)
           ON CONFLICT (user_id, currency) DO UPDATE SET balance = wallets.balance + $3
           RETURNING balance`,
          [userId, CURRENCY, delta],
        );
  const row = rows[0];
  if (!row) throw new ApiError('not_enough_coins');
  await q.query('INSERT INTO ledger (user_id, currency, delta, reason, ref_id) VALUES ($1, $2, $3, $4, $5)', [userId, CURRENCY, delta, reason, refId]);
  return row.balance;
}

export async function balanceOf(q: Queryable, userId: string): Promise<number> {
  const { rows } = await q.query<{ balance: number }>('SELECT balance FROM wallets WHERE user_id = $1 AND currency = $2', [userId, CURRENCY]);
  return rows[0]?.balance ?? 0;
}

export async function inventoryOf(q: Queryable, userId: string): Promise<Record<string, number>> {
  const { rows } = await q.query<{ item_def_id: string; qty: number }>('SELECT item_def_id, qty FROM inventory WHERE user_id = $1 AND qty > 0', [userId]);
  return Object.fromEntries(rows.map((r) => [r.item_def_id, r.qty]));
}

export async function giveItems(q: Queryable, userId: string, itemDefId: string, qty: number): Promise<void> {
  await q.query(
    `INSERT INTO inventory (user_id, item_def_id, qty) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, item_def_id) DO UPDATE SET qty = inventory.qty + $3`,
    [userId, itemDefId, qty],
  );
}

/** Takes one item from the inventory, or buys it when there is none. */
export async function takeOrBuy(q: Queryable, userId: string, def: ItemDef): Promise<'inventory' | 'purchase'> {
  const { rows } = await q.query<{ qty: number }>(
    'UPDATE inventory SET qty = qty - 1 WHERE user_id = $1 AND item_def_id = $2 AND qty > 0 RETURNING qty',
    [userId, def.id],
  );
  if (rows.length) return 'inventory';
  if (def.shopHidden || def.retired) throw new ApiError('rejected', { reason: 'not_for_sale' });
  await changeBalance(q, userId, -def.price, 'purchase', null);
  return 'purchase';
}

/** Garlands are paid by the metre; a reward copy in the inventory covers any length. */
export async function buyRope(q: Queryable, userId: string, def: ItemDef, length: number): Promise<void> {
  const { rows } = await q.query<{ qty: number }>(
    'UPDATE inventory SET qty = qty - 1 WHERE user_id = $1 AND item_def_id = $2 AND qty > 0 RETURNING qty',
    [userId, def.id],
  );
  if (rows.length) return;
  if (def.shopHidden || def.retired) throw new ApiError('rejected', { reason: 'not_for_sale' });
  await changeBalance(q, userId, -ropePrice(def, length), 'purchase', null);
}

export async function entitlement(q: Queryable, userId: string, kind: string): Promise<number> {
  const { rows } = await q.query<{ qty: number }>('SELECT qty FROM entitlements WHERE user_id = $1 AND kind = $2', [userId, kind]);
  return rows[0]?.qty ?? 0;
}

export async function addEntitlement(q: Queryable, userId: string, kind: string, qty: number): Promise<void> {
  await q.query(
    `INSERT INTO entitlements (user_id, kind, qty) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, kind) DO UPDATE SET qty = entitlements.qty + $3`,
    [userId, kind, qty],
  );
}
