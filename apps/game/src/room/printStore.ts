/**
 * Place prints on the server (see prints.ts for what a print is and
 * apps/server/src/prints.ts for how they are kept).
 */
import { API_BASE, auth } from '../data/remoteRepo';
import { decodePrint, encodePrint, type PlacePrint } from './prints';
import type { PrintIn } from './relocEngine';

export interface PrintMeta {
  n: number;
  kind: 'owner' | 'crowd';
  at: string;
  light?: number;
  pos: [number, number, number];
  v: string;
}

/** Most prints one search looks through: each one costs time on every frame. */
export const MAX_SOURCES = 10;
/** Prints with fewer spots than this are not worth matching (the server agrees). */
const MIN_SPOTS = 20;

const headers = (): Record<string, string> => {
  const token = auth.storedToken();
  return token ? { authorization: `Bearer ${token}` } : {};
};

export async function listPrints(spaceId: string): Promise<PrintMeta[]> {
  const res = await fetch(`${API_BASE}/spaces/${encodeURIComponent(spaceId)}/prints`, { headers: headers() }).catch(() => null);
  if (!res?.ok) return [];
  return ((await res.json()) as { prints: PrintMeta[] }).prints;
}

/**
 * Picks the prints worth looking for now: those seen in similar light first
 * (night prints at night), then the newest. Owner prints listed in `skip`
 * are left out (the caller has the photos they were made from).
 */
export function choosePrints(list: PrintMeta[], opts: { skip?: Set<number>; dark?: boolean; max?: number } = {}): PrintMeta[] {
  const max = opts.max ?? MAX_SOURCES;
  const usable = list.filter((p) => !(p.kind === 'owner' && opts.skip?.has(p.n)));
  const isDark = (p: PrintMeta) => (p.light ?? 0.5) < 0.25;
  const score = (p: PrintMeta) => (opts.dark === undefined ? 0 : isDark(p) === opts.dark ? 2 : 0) + (p.kind === 'owner' ? 1 : 0);
  return usable
    .slice()
    .sort((a, b) => score(b) - score(a) || Date.parse(b.at) - Date.parse(a.at))
    .slice(0, max);
}

export async function fetchPrint(spaceId: string, meta: PrintMeta): Promise<PrintIn | null> {
  // The version in the URL makes the answer cacheable forever.
  const res = await fetch(`${API_BASE}/spaces/${encodeURIComponent(spaceId)}/prints/${meta.n}?v=${meta.v}`, { headers: headers() }).catch(() => null);
  if (!res?.ok) return null;
  try {
    const p = decodePrint(new Uint8Array(await res.arrayBuffer()));
    if (p.pts.length / 2 < MIN_SPOTS) return null;
    return { pts: p.pts, desc: p.desc, pose: p.pose, k: p.k };
  } catch {
    return null;
  }
}

export async function loadPrints(spaceId: string, opts: { skip?: Set<number>; dark?: boolean; max?: number } = {}): Promise<PrintIn[]> {
  const chosen = choosePrints(await listPrints(spaceId), opts);
  return (await Promise.all(chosen.map((m) => fetchPrint(spaceId, m)))).filter((p): p is PrintIn => !!p);
}

async function send(method: 'PUT' | 'POST', path: string, print: PlacePrint): Promise<boolean> {
  if (print.pts.length / 2 < MIN_SPOTS || !auth.storedToken()) return false;
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/octet-stream', ...headers() },
    body: encodePrint(print) as BodyInit,
  }).catch(() => null);
  return !!res?.ok;
}

/** The owner's phone stores the print of room photo `n`. */
export function putOwnerPrint(spaceId: string, n: number, print: PlacePrint): Promise<boolean> {
  return send('PUT', `/spaces/${encodeURIComponent(spaceId)}/prints/${n}`, print);
}

/** What this player saw when the tree found its spot: one more side of the place. */
export function addCrowdPrint(spaceId: string, print: PlacePrint): Promise<boolean> {
  return send('POST', `/spaces/${encodeURIComponent(spaceId)}/prints`, print);
}
