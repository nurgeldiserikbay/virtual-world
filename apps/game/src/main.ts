import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import '@fontsource/cormorant-garamond/600.css';
import '@fontsource/cormorant-garamond/600-italic.css';
import './styles.css';
import newyear from '@vw/module-newyear';
import type { ModuleManifest } from '@vw/shared';
import { Game } from './game';
import { startTelemetry, track } from './telemetry';
import { LocalRepo } from './data/localRepo';
import { detectLang, setLang } from './i18n';
import { API_BASE, wakeServer } from './data/remoteRepo';
import { installIcons } from './ui/icons';

const CATALOG_KEY = `vw-catalog-${newyear.id}`;

/** The catalogue saved on the last visit, unless the game has a newer one built in. */
function savedManifest(): ModuleManifest | null {
  try {
    const m = JSON.parse(localStorage.getItem(CATALOG_KEY) ?? 'null') as ModuleManifest | null;
    if (!m || !Array.isArray(m.catalog) || !m.catalog.length) return null;
    if ((m.catalogRevision ?? 0) < (newyear.catalogRevision ?? 0)) return null;
    return m;
  } catch {
    return null;
  }
}

/** Asks the server for the catalogue (admins edit it there) and saves it for next time. */
async function fetchManifest(): Promise<ModuleManifest | null> {
  try {
    const res = await fetch(`${API_BASE}/catalog/${newyear.id}`);
    if (!res.ok) return null;
    const m = (await res.json()) as ModuleManifest;
    if (!Array.isArray(m.catalog) || !m.catalog.length) return null;
    try {
      localStorage.setItem(CATALOG_KEY, JSON.stringify(m));
    } catch {
      /* storage full or blocked: fine */
    }
    return m;
  } catch {
    return null;
  }
}

/**
 * The catalogue to start with. A saved one is used at once and refreshed in
 * the background (the server may be asleep and take long to wake). On a first
 * visit the server gets a short moment; otherwise the built-in one is used.
 */
async function loadManifest(): Promise<ModuleManifest> {
  const fresh = fetchManifest();
  const saved = savedManifest();
  if (saved) return saved;
  const quick = await Promise.race([fresh, new Promise<null>((r) => setTimeout(() => r(null), 2500))]);
  return quick ?? newyear;
}

async function start(): Promise<void> {
  installIcons();
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  // Texts first, so the very first frame is already in the player's language.
  wakeServer();
  startTelemetry();
  track('app_open', { lang: navigator.language.slice(0, 10), phone: matchMedia('(pointer: coarse)').matches });
  performance.mark('vw-start');
  const [manifest] = await Promise.all([loadManifest(), setLang(detectLang())]);
  performance.mark('vw-manifest');
  // Guests keep a draft in this tab; after login the game switches to the server.
  const guest = new LocalRepo([manifest]);
  const game = new Game(canvas, manifest, guest);
  await game.init();
  performance.mark('vw-ready');
  track('menu_ready', { ms: Math.round(performance.now()) });
  // Handy for debugging from the browser console.
  (window as unknown as { vw: Game }).vw = game;
}

/**
 * After the menu is up: keep the game's files on the phone (service worker),
 * then quietly fetch the camera engine so "Play" starts without waiting.
 */
function warmUp(): void {
  if (!import.meta.env.PROD) return;
  const prefetch = (): void => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    const phone = matchMedia('(pointer: coarse)').matches && !!navigator.mediaDevices?.getUserMedia;
    if (!phone || conn?.saveData) return;
    for (const url of ['/xr/xr.js', '/xr/xr-slam.js', '/xr/resources/media-worker.js']) {
      void fetch(url, { priority: 'low' } as RequestInit).catch(() => undefined);
    }
  };
  const later = (fn: () => void, ms: number): void => {
    window.setTimeout(() => ('requestIdleCallback' in window ? (window as Window & { requestIdleCallback(cb: () => void, o?: { timeout: number }): number }).requestIdleCallback(fn, { timeout: 4000 }) : fn()), ms);
  };
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then(() => later(prefetch, 2500))
      .catch(() => later(prefetch, 2500));
  } else {
    later(prefetch, 2500);
  }
}

void start().then(warmUp);
