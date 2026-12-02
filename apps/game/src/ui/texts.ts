import type { ItemDef } from '@vw/shared';
import type { PlacingHint } from '../interaction/placementController';

const HINTS: Record<Exclude<PlacingHint, null>, string> = {
  unknown_item: 'Неизвестный предмет',
  limit_reached: 'В пространстве уже максимум предметов',
  max_per_space: 'Больше таких предметов поставить нельзя',
  out_of_radius: 'Слишком далеко от центра пространства',
  collision: 'Место занято',
  no_parent: 'Наведите на ёлку',
  parent_not_allowed: 'Сюда это поставить нельзя',
  bad_slot: 'Неверное место на ёлке',
  slot_taken: 'Это место на ёлке занято',
  not_on_surface: 'Не помещается на поверхность',
  aim_floor: 'Наведите на пол',
  aim_tree: 'Наведите на ёлку',
  aim_surface: 'Наведите на столик или большой подарок',
  no_free_slot: 'На этой ёлке нет свободных мест',
};

/** Text for a local hint or a server rejection reason (same codes). */
export function hintText(h: PlacingHint | string | null | undefined): string {
  return h ? (HINTS as Record<string, string>)[h] ?? '' : '';
}

const ICONS: Record<string, string> = {
  tree: '🎄',
  ball: '●',
  star: '⭐',
  gift: '🎁',
  snowman: '⛄',
  table: '🪵',
  lantern: '🏮',
};

export function iconOf(def: ItemDef): string {
  return def.visual.kind === 'procedural' ? (ICONS[def.visual.recipe] ?? '◆') : '◆';
}

export const MODE_LABELS = { ar: 'AR', camera: 'Камера', '3d': '3D' } as const;
