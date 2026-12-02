import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Queryable } from './db.js';
import { ApiError } from './errors.js';
import { changeBalance } from './economy.js';

export interface AdsConfig {
  monetag: {
    /** Main zone id from the Monetag dashboard. */
    zoneId: string;
    /** SDK script URL from the Monetag dashboard (data-zone/data-sdk tag). */
    sdkSrc: string;
    /** Shared secret put into the postback URL configured in Monetag. */
    postbackSecret: string;
  } | null;
  rewardCoins: number;
  dailyLimit: number;
}

export function adsConfigFromEnv(env: NodeJS.ProcessEnv): AdsConfig {
  const zoneId = env.MONETAG_ZONE_ID?.trim();
  const sdkSrc = env.MONETAG_SDK_SRC?.trim();
  const postbackSecret = env.MONETAG_POSTBACK_SECRET?.trim();
  return {
    monetag: zoneId && sdkSrc && postbackSecret ? { zoneId, sdkSrc, postbackSecret } : null,
    rewardCoins: Number(env.AD_REWARD_COINS ?? 50) || 50,
    dailyLimit: Number(env.AD_DAILY_LIMIT ?? 10) || 10,
  };
}

/**
 * Before showing a rewarded ad the server issues a unique ymid. Coins are
 * credited only when Monetag confirms a paid ("valued") impression for that
 * ymid through the server-to-server postback — never on the client's word.
 */
export async function startAdSession(q: Queryable, cfg: AdsConfig, userId: string): Promise<{ ymid: string; zoneId: string; reward: number; left: number }> {
  if (!cfg.monetag) throw new ApiError('not_found', { reason: 'ads_disabled' });
  const { rows } = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ad_sessions WHERE user_id = $1 AND created_at > now() - interval '1 day' AND status <> 'rejected'`,
    [userId],
  );
  const used = rows[0]?.n ?? 0;
  if (used >= cfg.dailyLimit) throw new ApiError('rejected', { reason: 'daily_limit' });
  const ymid = randomBytes(12).toString('hex');
  await q.query('INSERT INTO ad_sessions (ymid, user_id, network, zone_id, reward) VALUES ($1, $2, $3, $4, $5)', [
    ymid,
    userId,
    'monetag',
    cfg.monetag.zoneId,
    cfg.rewardCoins,
  ]);
  return { ymid, zoneId: cfg.monetag.zoneId, reward: cfg.rewardCoins, left: cfg.dailyLimit - used - 1 };
}

export function secretMatches(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface PostbackParams {
  ymid?: string;
  event_type?: string;
  reward_event_type?: string;
  estimated_price?: string;
}

/**
 * Handles a Monetag postback. Idempotent: retries of the same ymid credit
 * once (status transition + unique ledger reference).
 */
export async function handlePostback(q: Queryable, p: PostbackParams): Promise<{ credited: boolean; userId?: string }> {
  if (!p.ymid || p.event_type !== 'impression' || p.reward_event_type !== 'valued') return { credited: false };
  const price = Number(p.estimated_price);
  const { rows } = await q.query<{ user_id: string; reward: number }>(
    `UPDATE ad_sessions SET status = 'rewarded', rewarded_at = now(), estimated_price = $2
     WHERE ymid = $1 AND status = 'pending' AND created_at > now() - interval '1 day'
     RETURNING user_id, reward`,
    [p.ymid, Number.isFinite(price) ? price : null],
  );
  const s = rows[0];
  if (!s) return { credited: false };
  await changeBalance(q, s.user_id, s.reward, 'ad_reward', p.ymid);
  return { credited: true, userId: s.user_id };
}

export async function adSessionStatus(q: Queryable, ymid: string, userId: string): Promise<{ status: string; reward: number }> {
  const { rows } = await q.query<{ status: string; reward: number }>('SELECT status, reward FROM ad_sessions WHERE ymid = $1 AND user_id = $2', [ymid, userId]);
  if (!rows[0]) throw new ApiError('not_found');
  return rows[0];
}
