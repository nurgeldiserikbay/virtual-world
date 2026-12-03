/**
 * Daily quests: three a day from a small pool, the same for everyone, reset at
 * midnight UTC. Progress is counted from what the player really did today
 * (items placed, garlands hung, coins thrown, trees rated), so a reward can't
 * be claimed without doing the thing. Each quest pays once a day.
 */
import type { DefLookup } from '@vw/shared';
import type { Queryable } from './db.js';
import { ApiError } from './errors.js';
import { changeBalance } from './economy.js';

export interface QuestDef {
  id: string;
  goal: number;
  reward: number;
}

export const QUEST_POOL: QuestDef[] = [
  { id: 'hang3', goal: 3, reward: 20 },
  { id: 'rope1', goal: 1, reward: 30 },
  { id: 'gift2', goal: 2, reward: 20 },
  { id: 'decor2', goal: 2, reward: 20 },
  { id: 'tip1', goal: 1, reward: 15 },
  { id: 'rate1', goal: 1, reward: 15 },
];
export const QUESTS_PER_DAY = 3;

export interface QuestState extends QuestDef {
  progress: number;
  claimed: boolean;
}

/** Today's date (UTC) as YYYY-MM-DD. */
export function questDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** The day's quests: a shuffle of the pool seeded by the date. */
export function questsFor(day: string): QuestDef[] {
  let seed = [...day].reduce((a, c) => a * 31 + c.charCodeAt(0), 17) >>> 0;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const pool = [...QUEST_POOL];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, QUESTS_PER_DAY);
}

async function progressOf(q: Queryable, userId: string, day: string, defs: DefLookup): Promise<Record<string, number>> {
  const { rows } = await q.query<{ item_def_id: string }>(
    `SELECT item_def_id FROM placements WHERE placed_by = $1 AND created_at >= $2::date AND created_at < $2::date + 1`,
    [userId, day],
  );
  const p: Record<string, number> = { hang3: 0, rope1: 0, gift2: 0, decor2: 0, tip1: 0, rate1: 0 };
  for (const r of rows) {
    const d = defs(r.item_def_id);
    if (!d) continue;
    if (d.components?.rope) p.rope1!++;
    else if (d.placement === 'hang' && !d.components?.wrap) p.hang3!++;
    if (d.category === 'gifts') p.gift2!++;
    if (d.category === 'decor') p.decor2!++;
  }
  const one = async (sql: string): Promise<number> => (await q.query<{ n: number }>(sql, [userId, day])).rows[0]?.n ?? 0;
  p.tip1 = await one(`SELECT count(*)::int AS n FROM tips WHERE from_user = $1 AND created_at >= $2::date AND created_at < $2::date + 1`);
  p.rate1 = await one(`SELECT count(*)::int AS n FROM ratings WHERE user_id = $1 AND updated_at >= $2::date AND updated_at < $2::date + 1`);
  return p;
}

export async function questStates(q: Queryable, userId: string, defs: DefLookup, day = questDay()): Promise<{ day: string; quests: QuestState[] }> {
  const progress = await progressOf(q, userId, day, defs);
  const { rows } = await q.query<{ quest_id: string }>('SELECT quest_id FROM quest_claims WHERE user_id = $1 AND day = $2::date', [userId, day]);
  const claimed = new Set(rows.map((r) => r.quest_id));
  return {
    day,
    quests: questsFor(day).map((d) => ({ ...d, progress: Math.min(d.goal, progress[d.id] ?? 0), claimed: claimed.has(d.id) })),
  };
}

export async function claimQuest(q: Queryable, userId: string, questId: string, defs: DefLookup): Promise<{ coins: number; day: string; quests: QuestState[] }> {
  const day = questDay();
  const state = await questStates(q, userId, defs, day);
  const quest = state.quests.find((x) => x.id === questId);
  if (!quest) throw new ApiError('rejected', { reason: 'not_today' });
  if (quest.claimed) throw new ApiError('rejected', { reason: 'already_claimed' });
  if (quest.progress < quest.goal) throw new ApiError('rejected', { reason: 'not_done' });
  const { rows: ins } = await q.query(
    'INSERT INTO quest_claims (user_id, day, quest_id) VALUES ($1, $2::date, $3) ON CONFLICT DO NOTHING RETURNING quest_id',
    [userId, day, questId],
  );
  if (!ins.length) throw new ApiError('rejected', { reason: 'already_claimed' });
  const coins = await changeBalance(q, userId, quest.reward, 'quest', null);
  quest.claimed = true;
  return { coins, day, quests: state.quests };
}
