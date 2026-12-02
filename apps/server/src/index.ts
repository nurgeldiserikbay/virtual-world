import newyear from '@vw/module-newyear';
import { buildApp } from './app.js';
import { migrate, PgDb, PgliteDb, type Db } from './db.js';

/**
 * Environment:
 *   DATABASE_URL  — PostgreSQL connection string. Without it the server uses
 *                   PGlite stored in PGLITE_DIR (default ./data) — for local dev only.
 *   PORT          — default 8787
 *   CORS_ORIGIN   — comma-separated list of allowed origins (default: any)
 */
async function main(): Promise<void> {
  const db: Db = process.env.DATABASE_URL ? new PgDb(process.env.DATABASE_URL) : new PgliteDb(process.env.PGLITE_DIR ?? './data');
  await migrate(db);
  const origins = process.env.CORS_ORIGIN?.split(',').map((s) => s.trim()).filter(Boolean);
  const { server } = await buildApp({ db, modules: [newyear], logger: true, corsOrigin: origins?.length ? origins : true });
  const port = Number(process.env.PORT ?? 8787);
  await server.listen({ port, host: '0.0.0.0' });
  const stop = async (): Promise<void> => {
    await server.close();
    await db.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
}

void main();
