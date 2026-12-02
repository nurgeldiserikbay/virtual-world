import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Queryable } from './db.js';
import { ApiError } from './errors.js';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const SESSION_TTL_DAYS = 90;

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  isAdmin: boolean;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, saltB64, hashB64] = stored.split('$');
  if (kind !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Creates a session and returns the bearer token (only its hash is stored). */
export async function createSession(q: Queryable, userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await q.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + ($3 || ' days')::interval)`,
    [tokenHash(token), userId, String(SESSION_TTL_DAYS)],
  );
  return token;
}

export async function deleteSession(q: Queryable, token: string): Promise<void> {
  await q.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash(token)]);
}

export async function userByToken(q: Queryable, token: string | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  const { rows } = await q.query<{ id: string; email: string; display_name: string; is_admin: boolean }>(
    `SELECT u.id, u.email, u.display_name, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [tokenHash(token)],
  );
  const r = rows[0];
  return r ? { id: r.id, email: r.email, displayName: r.display_name, isAdmin: r.is_admin } : null;
}

export function bearer(header: string | undefined): string | undefined {
  if (!header?.startsWith('Bearer ')) return undefined;
  return header.slice(7).trim() || undefined;
}

export async function createUser(q: Queryable, email: string, password: string, displayName: string): Promise<AuthUser> {
  const normalized = email.trim().toLowerCase();
  const exists = await q.query('SELECT 1 FROM users WHERE email = $1', [normalized]);
  if (exists.rows.length) throw new ApiError('email_taken');
  const id = randomUUID();
  await q.query('INSERT INTO users (id, email, password_hash, display_name) VALUES ($1, $2, $3, $4)', [
    id,
    normalized,
    await hashPassword(password),
    displayName.trim(),
  ]);
  return { id, email: normalized, displayName: displayName.trim(), isAdmin: false };
}

export async function checkCredentials(q: Queryable, email: string, password: string): Promise<AuthUser> {
  const { rows } = await q.query<{ id: string; email: string; display_name: string; password_hash: string; is_admin: boolean }>(
    'SELECT id, email, display_name, password_hash, is_admin FROM users WHERE email = $1',
    [email.trim().toLowerCase()],
  );
  const r = rows[0];
  if (!r || !(await verifyPassword(password, r.password_hash))) throw new ApiError('invalid_credentials');
  return { id: r.id, email: r.email, displayName: r.display_name, isAdmin: r.is_admin };
}

/** Grants the admin flag to accounts listed in ADMIN_EMAILS. */
export async function syncAdmin(q: Queryable, user: AuthUser, adminEmails: ReadonlySet<string>): Promise<AuthUser> {
  if (user.isAdmin || !adminEmails.has(user.email)) return user;
  await q.query('UPDATE users SET is_admin = true WHERE id = $1', [user.id]);
  return { ...user, isAdmin: true };
}
