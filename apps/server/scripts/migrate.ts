/**
 * Applies database migrations and exits: `DATABASE_URL=... pnpm --filter @vw/server migrate`.
 * Run before deploying a new version (the server also migrates on start).
 */
import { migrate, PgDb } from '../src/db.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
const db = new PgDb(url);
await migrate(db);
const { rows } = await db.query<{ table_name: string }>(
  "select table_name from information_schema.tables where table_schema = 'public' order by 1",
);
console.log(`migrated; tables: ${rows.map((r) => r.table_name).join(', ')}`);
process.exit(0);
