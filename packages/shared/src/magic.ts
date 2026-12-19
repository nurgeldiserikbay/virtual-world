import type { ItemDef } from './types.js';

/**
 * Magic effects (snowfall, fairies…) can be tuned per placement: a colour
 * from this palette and a size step. Kept in `Placement.state.magic`; the
 * server accepts only these values, so every guest sees the same thing.
 */
export const MAGIC_COLORS = ['#9fe8ff', '#ffb3d9', '#ffd27a', '#c7a6ff', '#9ff0c0', '#ffffff'] as const;
export const MAGIC_SIZES = [0.7, 1, 1.4] as const;

export interface MagicState {
  color?: string;
  size?: number;
}

export function isMagicItem(def: ItemDef | undefined | null): boolean {
  const m = def?.components?.magic as { kind?: unknown } | undefined;
  return typeof m?.kind === 'string';
}

/** The allowed part of a magic item's state, or null (nothing to keep). */
export function magicStateOf(def: ItemDef | undefined | null, state: unknown): { magic: MagicState } | null {
  if (!isMagicItem(def)) return null;
  const m = (state as { magic?: { color?: unknown; size?: unknown } } | null | undefined)?.magic;
  if (!m || typeof m !== 'object') return null;
  const out: MagicState = {};
  if (typeof m.color === 'string' && (MAGIC_COLORS as readonly string[]).includes(m.color.toLowerCase())) out.color = m.color.toLowerCase();
  if (typeof m.size === 'number' && (MAGIC_SIZES as readonly number[]).includes(m.size)) out.size = m.size;
  return out.color || out.size ? { magic: out } : null;
}
