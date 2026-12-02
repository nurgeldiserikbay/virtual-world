/**
 * Coins thrown to someone's tree: a "like" that is worth something.
 *
 * The visitor's coins go to the tree's owner. Limits keep it from becoming a
 * way to move sign-up bonuses between one's own accounts: a sender can throw
 * at most TIP_DAILY_LIMIT coins a day, at most TIP_SPACE_DAILY_LIMIT to one
 * tree, and only from an account at least TIP_MIN_ACCOUNT_AGE_MIN old.
 */
import type { Queryable } from './db.js';
import { ApiError } from './errors.js';
import { changeBalance } from './economy.js';
import { getSpace, roleIn } from './spaces.js';

export const TIP_AMOUNTS = [1, 5, 10, 25];
export const TIP_DAILY_LIMIT = 100;
export const TIP_SPACE_DAILY_LIMIT = 50;
export const TIP_MIN_ACCOUNT_AGE_MIN = 60;

export interface TipResult {
  coins: number;
  total: number;
  count: number;
  from: string;
}

export async function tipSpace(q: Queryable, spaceId: string, userId: string, amount: number): Promise<TipResult> {
  if (!TIP_AMOUNTS.includes(amount)) throw new ApiError('rejected', { reason: 'bad_amount' });
  const space = await getSpace(q, spaceId);
  if (!(await roleIn(q, space, userId))) throw new ApiError('forbidden');
  if (space.ownerId === userId) throw new ApiError('rejected', { reason: 'own_space' });
  const { rows: users } = await q.query<{ display_name: string; age_min: number }>(
    `SELECT display_name, (extract(epoch FROM now() - created_at) / 60)::float8 AS age_min FROM users WHERE id = $1`,
    [userId],
  );
  const me = users[0];
  if (!me) throw new ApiError('unauthorized');
  if (me.age_min < TIP_MIN_ACCOUNT_AGE_MIN) throw new ApiError('rejected', { reason: 'new_account' });
  const { rows: sent } = await q.query<{ day: number; here: number }>(
    `SELECT COALESCE(sum(amount), 0)::int AS day,
            COALESCE(sum(amount) FILTER (WHERE space_id = $2), 0)::int AS here
       FROM tips WHERE from_user = $1 AND created_at > now() - interval '1 day'`,
    [userId, spaceId],
  );
  const s = sent[0]!;
  if (s.day + amount > TIP_DAILY_LIMIT || s.here + amount > TIP_SPACE_DAILY_LIMIT) throw new ApiError('rejected', { reason: 'daily_limit' });
  const coins = await changeBalance(q, userId, -amount, 'tip_sent', null);
  await changeBalance(q, space.ownerId, amount, 'tip_received', null);
  await q.query('INSERT INTO tips (space_id, from_user, to_user, amount) VALUES ($1, $2, $3, $4)', [spaceId, userId, space.ownerId, amount]);
  const totals = await tipsOf(q, spaceId);
  return { coins, total: totals.total, count: totals.count, from: me.display_name };
}

export async function tipsOf(q: Queryable, spaceId: string): Promise<{ total: number; count: number; recent: { name: string; amount: number }[] }> {
  const { rows } = await q.query<{ total: number; count: number }>(
    'SELECT COALESCE(sum(amount), 0)::int AS total, count(DISTINCT from_user)::int AS count FROM tips WHERE space_id = $1',
    [spaceId],
  );
  const { rows: recent } = await q.query<{ name: string; amount: number }>(
    `SELECT u.display_name AS name, t.amount FROM tips t JOIN users u ON u.id = t.from_user
      WHERE t.space_id = $1 ORDER BY t.created_at DESC LIMIT 6`,
    [spaceId],
  );
  return { total: rows[0]!.total, count: rows[0]!.count, recent };
}
