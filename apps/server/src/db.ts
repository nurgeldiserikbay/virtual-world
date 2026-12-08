import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { cellOf, gpsPlace } from '@vw/shared';
import { MIGRATIONS } from './migrations.js';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

/**
 * Minimal database interface. Production uses PostgreSQL through `pg`;
 * tests and local development without Postgres use PGlite (Postgres in WASM).
 * jsonb values are always passed as JSON strings with an explicit ::jsonb cast.
 */
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export class PgDb implements Db {
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 10 });
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<{ rows: T[] }> {
    const r = await this.pool.query(sql, params);
    return { rows: r.rows as T[] };
  }

  async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const q: Queryable = {
        query: async <R>(sql: string, params: unknown[] = []) => ({ rows: (await client.query(sql, params)).rows as R[] }),
      };
      const out = await fn(q);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export class PgliteDb implements Db {
  private readonly db: PGlite;

  /** `dataDir` undefined — in memory (tests); a path — persisted on disk. */
  constructor(dataDir?: string) {
    this.db = new PGlite(dataDir);
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<{ rows: T[] }> {
    const r = await this.db.query<T>(sql, params);
    return { rows: r.rows };
  }

  async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    return this.db.transaction(async (t) =>
      fn({ query: async <R>(sql: string, params: unknown[] = []) => ({ rows: (await t.query<R>(sql, params)).rows }) }),
    );
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}

/** Applies pending migrations in order. Safe to call on every start. */
export async function migrate(db: Db): Promise<void> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const { rows } = await db.query<{ version: number }>('SELECT version FROM schema_migrations');
  const done = new Set(rows.map((r) => r.version));
  for (const [i, sql] of MIGRATIONS.entries()) {
    const version = i + 1;
    if (done.has(version)) continue;
    await db.tx(async (q) => {
      for (const stmt of sql.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) await q.query(stmt);
      await q.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
    });
  }
  await fillCells(db);
  await fillPlaces(db);
}

/** Scenes anchored before places existed get their place from GPS (once; cheap when there are none). */
async function fillPlaces(db: Db): Promise<void> {
  const { rows } = await db.query<{ id: string; anchor_lat: number; anchor_lng: number }>(
    'SELECT id, anchor_lat, anchor_lng FROM spaces WHERE place IS NULL AND anchor_lat IS NOT NULL AND anchor_lng IS NOT NULL',
  );
  for (const r of rows) {
    const p = gpsPlace(r.id, { lat: r.anchor_lat, lng: r.anchor_lng });
    await db.query('UPDATE spaces SET place = $2::jsonb, island = $3, cell = $4 WHERE id = $1', [r.id, JSON.stringify(p), p.island, p.cell]);
  }
}

/** Trees anchored before cells existed get their cell (once; cheap when there are none). */
async function fillCells(db: Db): Promise<void> {
  const { rows } = await db.query<{ id: string; anchor_lat: number; anchor_lng: number }>(
    'SELECT id, anchor_lat, anchor_lng FROM spaces WHERE cell IS NULL AND anchor_lat IS NOT NULL AND anchor_lng IS NOT NULL',
  );
  for (const r of rows) await db.query('UPDATE spaces SET cell = $2 WHERE id = $1', [r.id, cellOf(r.anchor_lat, r.anchor_lng)]);
}
