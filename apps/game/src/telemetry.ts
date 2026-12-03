/**
 * What players do and what breaks, sent to our own server (see the server's
 * telemetry.ts). Events wait in a small queue and go out every few seconds,
 * and once more with sendBeacon when the page is hidden or closed.
 * A random id in the browser tells players apart; nothing personal is sent.
 */
import { API_BASE } from './data/remoteRepo';

type Props = Record<string, string | number | boolean | null>;

const KEY = 'vw-anon';
const VERSION = typeof __BUILD__ === 'string' ? __BUILD__ : 'dev';
const queue: { name: string; props?: Props }[] = [];
const errors: { message: string; stack?: string; url?: string }[] = [];
const sentErrors = new Set<string>();
let token: () => string | null = () => null;
let timer = 0;

function anonId(): string {
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = crypto.randomUUID?.() ?? `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return 'no-storage-anon';
  }
}

/** Lets reports carry the account when the player is signed in. */
export function setTokenSource(fn: () => string | null): void {
  token = fn;
}

export function track(name: string, props?: Props): void {
  queue.push(props ? { name, props } : { name });
  if (queue.length >= 40) flush();
  else schedule();
}

export function reportError(err: unknown, where?: string): void {
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : JSON.stringify(err ?? null));
  const message = `${where ? `[${where}] ` : ''}${e.name}: ${e.message}`.slice(0, 500);
  // The same error once per page is enough.
  if (sentErrors.has(message) || sentErrors.size > 30) return;
  sentErrors.add(message);
  errors.push({ message, ...(e.stack ? { stack: e.stack.slice(0, 4000) } : {}), url: location.pathname.slice(0, 300) });
  schedule();
}

function schedule(): void {
  if (!timer) timer = window.setTimeout(() => flush(), 5000);
}

function flush(beacon = false): void {
  window.clearTimeout(timer);
  timer = 0;
  if (!queue.length && !errors.length) return;
  const body = JSON.stringify({
    anonId: anonId(),
    version: VERSION,
    ...(token() ? { token: token() } : {}),
    events: queue.splice(0, 50),
    errors: errors.splice(0, 10),
  });
  const url = `${API_BASE}/t`;
  // text/plain needs no preflight, so the beacon also works across origins.
  const blob = new Blob([body], { type: 'text/plain' });
  if (beacon && navigator.sendBeacon?.(url, blob)) return;
  void fetch(url, { method: 'POST', body: blob, keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => undefined);
}

/** Catches uncaught errors and sends the queue when the page goes away. */
export function startTelemetry(): void {
  window.addEventListener('error', (e) => {
    // Failed scripts or images from ad networks are not our errors.
    if (!e.error && !e.message) return;
    reportError(e.error ?? e.message, 'uncaught');
  });
  window.addEventListener('unhandledrejection', (e) => reportError(e.reason, 'promise'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush(true);
  });
  window.addEventListener('pagehide', () => flush(true));
}
