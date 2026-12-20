import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import '@fontsource/cormorant-garamond/600.css';
import '@fontsource/cormorant-garamond/600-italic.css';
import './styles.css';
import newyear from '@vw/module-newyear';
import type { ModuleManifest } from '@vw/shared';
import { beginBoot, bootStage, endBoot, settleBoot } from './bootGuard';
import { flushNow, startTelemetry, track, VERSION } from './telemetry';
import { LocalRepo } from './data/localRepo';
import { detectLang, setLang, t } from './i18n';
import { API_BASE, auth, RemoteRepo, wakeServer } from './data/remoteRepo';
import { LOCAL_SEG_MODEL, SEG_VERSION } from './room/movers';
import { resolveAssetUrl } from './render/assetUrl';
import { icon, installIcons } from './ui/icons';

/**
 * The 3D engine and the game are ~2 MB of code: on a weak phone reading it
 * takes seconds. They are fetched at once but run after the menu is already
 * on screen in the player's language; the tree fades in when it's ready.
 */
const gameCode = import('./game');
/** Tells the page's own watchdog (index.html) that the code runs. */
(window as unknown as { vwAlive?: boolean }).vwAlive = true;

/** The menu without the game: texts, the Play button waiting until the game is ready. */
function showShell(): void {
  document.body.classList.add('booting');
  const phone = matchMedia('(pointer: coarse)').matches;
  const play = document.getElementById('btn-play') as HTMLButtonElement;
  document.getElementById('play-label')!.textContent = t('menu.play');
  document.getElementById('play-icon')!.innerHTML = icon('camera');
  // Computers get a QR code from the game; on a phone the button shows it's coming.
  play.hidden = !phone;
  play.disabled = true;
}

function shellDone(): void {
  document.body.classList.remove('booting');
  (document.getElementById('btn-play') as HTMLButtonElement).disabled = false;
}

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

async function start(): Promise<ModuleManifest | null> {
  const stuck = beginBoot(VERSION);
  // Left or switched away by the player: not a crash.
  document.addEventListener('visibilitychange', () => document.hidden && endBoot());
  window.addEventListener('pagehide', () => endBoot());
  installIcons();
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  // Texts first, so the very first frame is already in the player's language.
  wakeServer();
  startTelemetry();
  track('app_open', { lang: navigator.language.slice(0, 10), phone: matchMedia('(pointer: coarse)').matches });
  if (stuck) track('boot_stuck', { stage: stuck.stage, was: stuck.version });
  flushNow();
  performance.mark('vw-start');
  const manifestP = loadManifest();
  // The account is asked for now, while the 3D engine is still being read:
  // on a phone both take seconds, and one after the other they add up.
  const token = auth.storedToken();
  const link = ['invite', 'space', 'snapshot'].some((k) => new URLSearchParams(location.search).has(k));
  const account = token ? RemoteRepo.connect(token, link ? undefined : newyear.id) : null;
  account?.then(
    () => performance.mark('vw-account'),
    () => performance.mark('vw-account'),
  );
  await setLang(detectLang());
  showShell();
  performance.mark('vw-shell');
  bootStage('code', VERSION);
  track('menu_shell', { ms: Math.round(performance.now()) });
  const [{ Game }, manifest] = await Promise.all([gameCode, manifestP]);
  performance.mark('vw-manifest');
  bootStage('engine', VERSION);
  // Guests keep a draft in this tab; after login the game switches to the server.
  const guest = new LocalRepo([manifest]);
  let game;
  try {
    game = new Game(canvas, manifest, guest);
  } catch (e) {
    endBoot();
    if (!/webgl/i.test(String(e))) throw e;
    // No 3D graphics in this browser (switched off, or a very old phone): say so instead of waiting forever.
    track('mode_fail', { kind: '3d', reason: String(e).slice(0, 100) });
    (document.getElementById('btn-play') as HTMLButtonElement).hidden = true;
    const note = document.getElementById('account-status')!;
    note.removeAttribute('data-i18n');
    note.textContent = t('menu.noWebgl');
    return null;
  }
  bootStage('menu', VERSION);
  try {
    await game.init(account);
  } finally {
    shellDone();
  }
  performance.mark('vw-ready');
  bootStage('ready', VERSION);
  settleBoot();
  const at = (name: string): number | null => {
    const m = performance.getEntriesByName(name)[0];
    return m ? Math.round(m.startTime) : null;
  };
  // Where the time went: the engine's code, then the server's answer.
  track('menu_ready', { ms: Math.round(performance.now()), code: at('vw-manifest'), account: at('vw-account') });
  // Handy for debugging from the browser console.
  (window as unknown as { vw: unknown }).vw = game;
  return manifest;
}

/** Uploaded 3D models of the catalogue, trees first: what "Play" will need. */
export function modelUrls(m: ModuleManifest | null, max = 16): string[] {
  if (!m) return [];
  const glb = m.catalog.filter((d) => d.visual.kind === 'glb');
  // Trees are what everyone puts down first.
  glb.sort((a, b) => Number((b.hangSlots?.length ?? 0) > 0) - Number((a.hangSlots?.length ?? 0) > 0));
  return [...new Set(glb.map((d) => (d.visual as { url: string }).url))].slice(0, max).map(resolveAssetUrl);
}

/**
 * After the menu is up: keep the game's files on the phone (service worker),
 * then quietly fetch the camera engine so "Play" starts without waiting.
 */
function warmUp(manifest: ModuleManifest | null): void {
  if (!import.meta.env.PROD) return;
  const prefetch = (): void => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; type?: string } }).connection;
    if (conn?.saveData) return;
    const get = (url: string): void => void fetch(url, { priority: 'low' } as RequestInit).catch(() => undefined);
    // Uploaded models: kept by the service worker, so the shop and the tree open at once.
    for (const url of modelUrls(manifest)) get(url);
    const phone = matchMedia('(pointer: coarse)').matches && !!navigator.mediaDevices?.getUserMedia;
    if (!phone) return;
    for (const url of ['/xr/xr.js', '/xr/xr-slam.js', '/xr/resources/media-worker.js']) get(url);
    // The hand network (~18 MB) only over Wi-Fi: on mobile data it loads when the camera needs it.
    if (conn?.type === 'wifi' || conn?.type === 'ethernet') {
      for (const url of [`/seg/${SEG_VERSION}/vision_wasm_internal.js`, `/seg/${SEG_VERSION}/vision_wasm_internal.wasm`, LOCAL_SEG_MODEL]) get(url);
    }
  };
  const later = (fn: () => void, ms: number): void => {
    window.setTimeout(() => ('requestIdleCallback' in window ? (window as Window & { requestIdleCallback(cb: () => void, o?: { timeout: number }): number }).requestIdleCallback(fn, { timeout: 4000 }) : fn()), ms);
  };
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      // The server's address lets the worker keep its never-changing files (models, prints) too.
      .register(`/sw.js?api=${encodeURIComponent(new URL(API_BASE, location.href).origin)}`)
      .then(() => navigator.serviceWorker.ready)
      .then(() => later(prefetch, 2500))
      .catch(() => later(prefetch, 2500));
  } else {
    later(prefetch, 2500);
  }
}

void start().then(warmUp);
