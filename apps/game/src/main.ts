import '@fontsource/nunito/700.css';
import '@fontsource/nunito/800.css';
import '@fontsource/nunito/900.css';
import './styles.css';
import newyear from '@vw/module-newyear';
import type { ModuleManifest } from '@vw/shared';
import { Game } from './game';
import { LocalRepo } from './data/localRepo';
import { detectLang, setLang } from './i18n';
import { API_BASE } from './data/remoteRepo';

/**
 * The catalogue comes from the server (admins edit it there). Without a
 * server the game falls back to the catalogue built into the module.
 */
async function loadManifest(): Promise<ModuleManifest> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    const res = await fetch(`${API_BASE}/catalog/${newyear.id}`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      const m = (await res.json()) as ModuleManifest;
      if (Array.isArray(m.catalog) && m.catalog.length) return m;
    }
  } catch {
    /* offline or no server */
  }
  return newyear;
}

async function start(): Promise<void> {
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  // Texts first, so the very first frame is already in the player's language.
  const [manifest] = await Promise.all([loadManifest(), setLang(detectLang())]);
  // Guests keep a draft in this tab; after login the game switches to the server.
  const guest = new LocalRepo([manifest]);
  const game = new Game(canvas, manifest, guest);
  await game.init();
  // Handy for debugging from the browser console.
  (window as unknown as { vw: Game }).vw = game;
}

void start();
