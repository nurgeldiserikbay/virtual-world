import type { ItemDef, ModuleManifest, Vec3 } from '@vw/shared';

/** Tree geometry, shared by the slot generator and the procedural mesh. */
export const TREE = {
  height: 2.2,
  /** Pot + trunk; the crown starts here. */
  trunkHeight: 0.42,
  baseRadius: 0.8,
} as const;

/**
 * Hang slots spread over the cone of the tree. Slot 0 is the top (for the star).
 * Slots sit slightly outside the cone so ornaments do not sink into branches.
 */
export function treeSlots(): Vec3[] {
  const slots: Vec3[] = [{ x: 0, y: TREE.height + 0.02, z: 0 }];
  const rows = 6;
  for (let row = 0; row < rows; row++) {
    const t = (row + 0.5) / rows; // 0 — bottom of the crown, 1 — top
    const y = TREE.trunkHeight + 0.1 + t * (TREE.height - TREE.trunkHeight - 0.35);
    const coneR = TREE.baseRadius * (1 - (y - TREE.trunkHeight) / (TREE.height - TREE.trunkHeight));
    const r = coneR + 0.03;
    const count = Math.max(3, Math.round(10 * (1 - t) + 2));
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + row * 0.6;
      slots.push({ x: Math.cos(a) * r, y, z: Math.sin(a) * r });
    }
  }
  return slots.map((s) => ({ x: round(s.x), y: round(s.y), z: round(s.z) }));
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const M = 'newyear';

const ball = (id: string, name: string, color: string, price: number, glow = false): ItemDef => ({
  id,
  slug: id,
  module: M,
  category: 'ornaments',
  name,
  price,
  currency: 'coins',
  placement: 'hang',
  visual: { kind: 'procedural', recipe: 'ball', color, params: { radius: 0.055 } },
  collider: { shape: 'cylinder', radius: 0.055, height: 0.11 },
  weight: 1,
  ...(glow ? { components: { light: { color, blink: 'slow' } } } : {}),
});

export const catalog: ItemDef[] = [
  {
    id: 'ny-tree',
    slug: 'tree',
    module: M,
    category: 'trees',
    name: 'Ёлка',
    price: 300,
    currency: 'coins',
    placement: 'floor',
    visual: { kind: 'procedural', recipe: 'tree', color: '#1f6b3a' },
    // Narrower than the branches (0.8 m): small gifts may stand under them.
    collider: { shape: 'cylinder', radius: 0.5, height: TREE.height },
    hangSlots: treeSlots(),
    maxPerSpace: 3,
    weight: 20,
  },
  ball('ny-ball-red', 'Красный шар', '#c8102e', 10),
  ball('ny-ball-gold', 'Золотой шар', '#d4a017', 10),
  ball('ny-ball-blue', 'Синий шар', '#1e5bc6', 10),
  ball('ny-ball-glow', 'Светящийся шар', '#ffd27a', 25, true),
  {
    id: 'ny-star',
    slug: 'star',
    module: M,
    category: 'ornaments',
    name: 'Звезда',
    price: 50,
    currency: 'coins',
    placement: 'hang',
    visual: { kind: 'procedural', recipe: 'star', color: '#ffcc33' },
    collider: { shape: 'cylinder', radius: 0.12, height: 0.25 },
    components: { light: { color: '#ffcc33', blink: 'none' } },
    weight: 2,
  },
  {
    id: 'ny-crystal-star',
    slug: 'crystal-star',
    module: M,
    category: 'ornaments',
    name: 'Хрустальная звезда победителя',
    price: 0,
    currency: 'coins',
    placement: 'hang',
    visual: { kind: 'procedural', recipe: 'star', color: '#8fe3ff' },
    collider: { shape: 'cylinder', radius: 0.12, height: 0.25 },
    components: { light: { color: '#8fe3ff', blink: 'slow' } },
    shopHidden: true,
    weight: 2,
  },
  {
    id: 'ny-gift',
    slug: 'gift',
    module: M,
    category: 'gifts',
    name: 'Подарок',
    price: 20,
    currency: 'coins',
    placement: 'floor',
    visual: { kind: 'procedural', recipe: 'gift', color: '#b0172f', params: { size: 0.3 } },
    collider: { shape: 'box', size: { x: 0.3, y: 0.3, z: 0.3 } },
    components: { variants: { colors: ['#b0172f', '#1b6ec2', '#2f8f4e', '#d4a017'] } },
    weight: 1,
  },
  {
    id: 'ny-gift-big',
    slug: 'gift-big',
    module: M,
    category: 'gifts',
    name: 'Большой подарок',
    price: 35,
    currency: 'coins',
    placement: 'floor',
    visual: { kind: 'procedural', recipe: 'gift', color: '#1b6ec2', params: { size: 0.5 } },
    collider: { shape: 'box', size: { x: 0.5, y: 0.5, z: 0.5 } },
    surface: { height: 0.5, size: { x: 0.5, z: 0.5 } },
    weight: 1,
  },
  {
    id: 'ny-snowman',
    slug: 'snowman',
    module: M,
    category: 'decor',
    name: 'Снеговик',
    price: 80,
    currency: 'coins',
    placement: 'floor',
    visual: { kind: 'procedural', recipe: 'snowman' },
    collider: { shape: 'cylinder', radius: 0.32, height: 1.05 },
    weight: 4,
  },
  {
    id: 'ny-table',
    slug: 'table',
    module: M,
    category: 'furniture',
    name: 'Столик',
    price: 60,
    currency: 'coins',
    placement: 'floor',
    visual: { kind: 'procedural', recipe: 'table', color: '#8a5a33' },
    collider: { shape: 'box', size: { x: 0.9, y: 0.75, z: 0.55 } },
    surface: { height: 0.75, size: { x: 0.9, z: 0.55 } },
    weight: 3,
  },
  {
    id: 'ny-lantern',
    slug: 'lantern',
    module: M,
    category: 'decor',
    name: 'Фонарик',
    price: 15,
    currency: 'coins',
    placement: 'surface',
    visual: { kind: 'procedural', recipe: 'lantern', color: '#ffb347' },
    collider: { shape: 'box', size: { x: 0.14, y: 0.24, z: 0.14 } },
    components: { light: { color: '#ffb347', blink: 'slow' } },
    weight: 1,
  },
  {
    id: 'ny-sock',
    slug: 'sock',
    module: M,
    category: 'ornaments',
    name: 'Носок',
    price: 15,
    currency: 'coins',
    placement: 'hang',
    visual: { kind: 'procedural', recipe: 'sock', color: '#e0463e' },
    collider: { shape: 'box', size: { x: 0.1, y: 0.17, z: 0.05 } },
    weight: 1,
  },
  {
    id: 'ny-candycane',
    slug: 'candycane',
    module: M,
    category: 'decor',
    name: 'Леденец',
    price: 40,
    currency: 'coins',
    placement: 'floor',
    visual: { kind: 'procedural', recipe: 'candycane', params: { height: 0.9, radius: 0.045 } },
    collider: { shape: 'cylinder', radius: 0.12, height: 0.95 },
    weight: 2,
  },
  {
    id: 'ny-gingerhouse',
    slug: 'gingerhouse',
    module: M,
    category: 'decor',
    name: 'Пряничный домик',
    price: 150,
    currency: 'coins',
    placement: 'floor',
    visual: { kind: 'procedural', recipe: 'gingerhouse' },
    collider: { shape: 'box', size: { x: 0.9, y: 0.95, z: 0.75 } },
    weight: 6,
  },
  {
    id: 'ny-gingerman',
    slug: 'gingerman',
    module: M,
    category: 'decor',
    name: 'Пряничный человечек',
    price: 15,
    currency: 'coins',
    placement: 'surface',
    visual: { kind: 'procedural', recipe: 'gingerman' },
    collider: { shape: 'box', size: { x: 0.16, y: 0.22, z: 0.06 } },
    weight: 1,
  },
  {
    id: 'ny-mini-gift',
    slug: 'mini-gift',
    module: M,
    category: 'gifts',
    name: 'Маленький подарок',
    price: 12,
    currency: 'coins',
    placement: 'surface',
    visual: { kind: 'procedural', recipe: 'gift', color: '#2f8f4e', params: { size: 0.18 } },
    collider: { shape: 'box', size: { x: 0.18, y: 0.18, z: 0.18 } },
    weight: 1,
  },
];

export const manifest: ModuleManifest = {
  id: M,
  name: 'Новый год',
  seasons: ['newyear-2027'],
  centrepieceItemId: 'ny-tree',
  limits: { maxItems: 300, radiusM: 20 },
  catalog,
};

export default manifest;
