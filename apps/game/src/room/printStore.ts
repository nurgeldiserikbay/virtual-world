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
  const ranked = usable.slice().sort((a, b) => score(b) - score(a) || Date.parse(b.at) - Date.parse(a.at));
  const picked = ranked.slice(0, max);
  // A third of the places always go to the owner's prints: the tree's true
  // spot comes from them, and passers-by's prints alone must not decide it.
  const reserve = Math.floor(max / 3);
  const owners = ranked.filter((p) => p.kind === 'owner');
  let have = picked.filter((p) => p.kind === 'owner').length;
  for (const o of owners) {
    if (have >= reserve) break;
    if (picked.includes(o)) continue;
    let drop = -1;
    for (let i = picked.length - 1; i >= 0 && drop < 0; i--) if (picked[i]!.kind === 'crowd') drop = i;
    if (drop < 0) break;
    picked.splice(drop, 1);
    picked.push(o);
    have++;
  }
  return picked.sort((a, b) => ranked.indexOf(a) - ranked.indexOf(b));
}

/** A loaded print and who made it: the owner, or a passer-by whose phone found the tree. */
export type KindedPrint = PrintIn & { kind: PrintMeta['kind'] };

/** Fewest matching spots for a find to be shared as a new print. */
export const SHARE_MIN_INLIERS = 20;
/** Largest mean angle error (radians) for a find to be shared; matching accepts up to 0.03. */
export const SHARE_MAX_ERR = 0.015;

/**
 * Whether what this phone saw on a find becomes a print others look for.
 * Only a clear match against the OWNER's own prints counts: a print made from
 * a passer-by's print could carry its mistake on, and a wrong print would
 * mislead every next player at that tree.
 */
export function worthSharing(m: { inliers: number; err: number }, fromOwner: boolean): boolean {
  return fromOwner && m.inliers >= SHARE_MIN_INLIERS && m.err <= SHARE_MAX_ERR;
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

export async function loadPrints(spaceId: string, opts: { skip?: Set<number>; dark?: boolean; max?: number } = {}): Promise<KindedPrint[]> {
  const chosen = choosePrints(await listPrints(spaceId), opts);
  const got = await Promise.all(chosen.map(async (m) => {
    const p = await fetchPrint(spaceId, m);
    return p ? { ...p, kind: m.kind } : null;
  }));
  return got.filter((p): p is KindedPrint => !!p);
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
