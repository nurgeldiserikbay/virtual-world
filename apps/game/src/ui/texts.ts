import type { ItemDef } from '@vw/shared';
import type { PlacingHint } from '../interaction/placementController';
import { t, type Key } from '../i18n';

/** Text for a local hint or a server rejection reason (same codes). */
export function hintText(h: PlacingHint | string | null | undefined): string {
  if (!h) return '';
  const key = `hint.${h}` as Key;
  const text = t(key);
  return text === key ? '' : text;
}

const ICONS: Record<string, string> = {
  tree: '🎄',
  ball: '●',
  star: '⭐',
  gift: '🎁',
  snowman: '⛄',
  table: '🪵',
  lantern: '🏮',
  wreath: '🎀',
  sticker: '❄️',
};

export function iconOf(def: ItemDef): string {
  return def.visual.kind === 'procedural' ? (ICONS[def.visual.recipe] ?? '◆') : '◆';
}

