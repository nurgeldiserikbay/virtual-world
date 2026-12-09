import type { HangCone, ItemDef, ModuleManifest, Vec3 } from '@vw/shared';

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
export function treeSlots(height: number = TREE.height, radius: number = TREE.baseRadius): Vec3[] {
  // Everything scales with the tree; the 2.2 m tree keeps exactly its old slots.
  const k = height / TREE.height;
  const trunk = TREE.trunkHeight * k;
  const slots: Vec3[] = [{ x: 0, y: height + 0.02, z: 0 }];
  const rows = Math.max(2, Math.round(6 * k));
  for (let row = 0; row < rows; row++) {
    const t = (row + 0.5) / rows; // 0 — bottom of the crown, 1 — top
    const y = trunk + 0.1 * k + t * (height - trunk - 0.35 * k);
    const coneR = radius * (1 - (y - trunk) / (height - trunk));
    const r = coneR + 0.03;
    const count = Math.max(3, Math.round((10 * (1 - t) + 2) * (radius / TREE.baseRadius)));
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + row * 0.6;
      slots.push({ x: Math.cos(a) * r, y, z: Math.sin(a) * r });
    }
  }
  const out = slots.map((s) => ({ x: round(s.x), y: round(s.y), z: round(s.z) }));
  // Wrap slots for spiral garlands: on the axis at the foot, each turned by a
  // third of a circle, so up to three spirals interleave.
  for (let i = 0; i < WRAP_SLOTS; i++) {
    const a = (i / WRAP_SLOTS) * Math.PI * 2;
    out.push({ x: round(Math.sin(a) * 0.01), y: 0, z: round(Math.cos(a) * 0.01) });
  }
  return out;
}

export const WRAP_SLOTS = 3;

/**
 * The crown as a cone ornaments may hang anywhere on (same shape as the
 * slots above): from the top of the trunk to the tip, leaving the very top
 * for the star.
 */
export function treeCone(height: number = TREE.height, radius: number = TREE.baseRadius): HangCone {
  const k = height / TREE.height;
  const trunk = TREE.trunkHeight * k;
  return { baseY: trunk, apexY: height, radius, minY: round(trunk + 0.08 * k), maxY: round(height - 0.3 * k) };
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
  // Gold and silver are mirror metal, the glowing one stays glossy, the rest lacquered glass.
  visual: { kind: 'procedural', recipe: 'ball', color, params: { radius: 0.055, finish: /glitter/.test(id) ? 3 : /gold|silver/.test(id) ? 2 : /green|matte/.test(id) ? 1 : 0 } },
  collider: { shape: 'cylinder', radius: 0.055, height: 0.11 },
  weight: 1,
  ...(glow ? { components: { light: { color, blink: 'slow' } } } : {}),
});

/** An item that hangs on a tree slot. `size` is the collider: radius and height. */
function hangItem(
  id: string,
  name: string,
  recipe: string,
  color: string,
  price: number,
  params: Record<string, number>,
  size: { r: number; h: number },
  light?: { color: string; blink: 'none' | 'slow' | 'fast' },
): ItemDef {
  return {
    id,
    slug: id.replace(/^ny-/, ''),
    module: M,
    category: 'ornaments',
    name,
    price,
    currency: 'coins',
    placement: 'hang',
    visual: { kind: 'procedural', recipe, color, params },
    collider: { shape: 'cylinder', radius: size.r, height: size.h },
    weight: recipe === 'mishura' || recipe === 'tinsel' ? 2 : 1,
    ...(light ? { components: { light } } : {}),
  };
}

/** Kinds of tree: `type` matches FIR_TYPES in the game's renderer. */
const FIR_KINDS = [
  { key: 'spruce', name: 'Ель обыкновенная', type: 0, price: 1, spread: 0.364 },
  { key: 'nordmann', name: 'Пихта Нордмана', type: 1, price: 1.3, spread: 0.4 },
  { key: 'blue', name: 'Голубая ель', type: 2, price: 1.2, spread: 0.36 },
  { key: 'pine', name: 'Сосна', type: 3, price: 1.1, spread: 0.38 },
  { key: 'snowy', name: 'Заснеженная ель', type: 4, price: 1.4, spread: 0.364 },
  { key: 'white', name: 'Белая искусственная ель', type: 5, price: 1.2, spread: 0.36 },
] as const;

/** Heights on sale, metres, and the price of a common spruce of that height. */
export const FIR_HEIGHTS: [number, number][] = [
  [0.6, 80],
  [1.2, 150],
  [1.5, 200],
  [1.8, 250],
  [2.2, 300],
  [2.7, 400],
];

/** Names of the tree kinds (Russian is the main `name`). */
const FIR_NAMES: Record<string, Record<string, string>> = {
  spruce: { en: 'Norway spruce', kk: 'Кәдімгі шырша', zh: '欧洲云杉', es: 'Abeto rojo', hi: 'नॉर्वे स्प्रूस', ar: 'شجرة التنوب', pt: 'Abeto-falso', fr: 'Épicéa', de: 'Fichte', ja: 'ドイツトウヒ' },
  nordmann: { en: 'Nordmann fir', kk: 'Нордман самырсыны', zh: '高加索冷杉', es: 'Abeto Nordmann', hi: 'नॉर्डमैन फ़र', ar: 'تنوب نوردمان', pt: 'Abeto Nordmann', fr: 'Sapin Nordmann', de: 'Nordmanntanne', ja: 'ノルドマンモミ' },
  blue: { en: 'Blue spruce', kk: 'Көкшіл шырша', zh: '蓝云杉', es: 'Pícea azul', hi: 'नीला स्प्रूस', ar: 'تنوب أزرق', pt: 'Pícea-azul', fr: 'Épicéa bleu', de: 'Blaufichte', ja: 'コロラドトウヒ' },
  pine: { en: 'Pine', kk: 'Қарағай', zh: '松树', es: 'Pino', hi: 'चीड़', ar: 'صنوبر', pt: 'Pinheiro', fr: 'Pin', de: 'Kiefer', ja: '松' },
  snowy: { en: 'Snowy spruce', kk: 'Қарлы шырша', zh: '雪覆云杉', es: 'Abeto nevado', hi: 'बर्फ़ से ढका स्प्रूस', ar: 'تنوب مغطى بالثلج', pt: 'Abeto nevado', fr: 'Sapin enneigé', de: 'Verschneite Fichte', ja: '雪化粧のトウヒ' },
  white: { en: 'White artificial tree', kk: 'Ақ жасанды шырша', zh: '白色人造树', es: 'Árbol artificial blanco', hi: 'सफ़ेद कृत्रिम पेड़', ar: 'شجرة صناعية بيضاء', pt: 'Árvore artificial branca', fr: 'Sapin artificiel blanc', de: 'Weißer Kunstbaum', ja: '白い人工ツリー' },
};

function firs(): ItemDef[] {
  const out: ItemDef[] = [];
  for (const kind of FIR_KINDS) {
    for (const [height, price] of FIR_HEIGHTS) {
      const radius = Math.round(height * kind.spread * 1000) / 1000;
      const original = kind.key === 'spruce' && height === 2.2;
      const id = original ? 'ny-tree' : `ny-fir-${kind.key}-${Math.round(height * 100)}`;
      out.push({
        id,
        slug: original ? 'tree' : id.replace(/^ny-/, ''),
        module: M,
        category: 'trees',
        name: kind.name,
        price: Math.round((price * kind.price) / 10) * 10,
        currency: 'coins',
        placement: 'floor',
        visual: { kind: 'procedural', recipe: 'fir', params: { type: kind.type, height, radius } },
        // Narrower than the branches: small gifts may stand under them.
        collider: { shape: 'cylinder', radius: Math.round(radius * 0.62 * 1000) / 1000, height },
        hangSlots: treeSlots(height, radius),
        hangCone: treeCone(height, radius),
        maxPerSpace: 3,
        weight: 20,
        names: { ru: kind.name, ...FIR_NAMES[kind.key]! },
        components: { variant: { group: `ny-fir-${kind.key}`, value: height, unit: 'm' } },
      });
    }
  }
  return out;
}

/** Lengths a garland, tinsel or rain is sold in, metres. */
export const ROPE_LENGTHS = [1, 2, 3, 5, 10];

/** Sold by the metre and hung point by point. */
function rope(
  id: string,
  name: string,
  kind: 'lights' | 'tinsel' | 'rain',
  colors: string[],
  pricePerM: number,
  blink?: 'slow' | 'fast',
): ItemDef {
  return {
    id,
    slug: id.replace(/^ny-/, ''),
    module: M,
    category: kind === 'lights' ? 'garlands' : 'tinsel',
    name,
    price: pricePerM,
    currency: 'coins',
    placement: 'floor',
    visual: { kind: 'procedural', recipe: 'rope', color: colors.join(',') },
    collider: { shape: 'cylinder', radius: 0.02, height: 0.02 },
    weight: 3,
    components: {
      rope: { kind, colors, lengths: ROPE_LENGTHS, pricePerM },
      ...(blink ? { light: { color: colors[0]!, blink } } : {}),
    },
  };
}

/** A garland that spirals round the whole tree; takes one of its wrap slots. */
function spiral(id: string, name: string, color: string, price: number, light?: { color: string; blink: 'none' | 'slow' | 'fast' }): ItemDef {
  const base = hangItem(id, name, light ? 'spiral' : 'spiralMishura', color, price, {}, { r: 0.05, h: 0.05 }, light);
  return { ...base, weight: 6, components: { ...(base.components ?? {}), wrap: true } };
}

/**
 * Magic: effects rather than things — snowfall over a spot, star dust,
 * fairies, glints on a tree. Drawn by the game's MagicFx from
 * `components.magic`; the model is only a small marker to pick it by.
 */
function magic(
  id: string,
  name: string,
  price: number,
  spec: { kind: 'snowfall' | 'stardust' | 'glints' | 'fairy'; color?: string; radius?: number; height?: number },
): ItemDef {
  const onTree = spec.kind === 'glints';
  return {
    id,
    slug: id.replace(/^ny-/, ''),
    module: M,
    category: 'magic',
    name,
    price,
    currency: 'coins',
    placement: onTree ? 'hang' : 'floor',
    visual: { kind: 'procedural', recipe: 'magic', color: spec.color ?? '#ffffff' },
    collider: { shape: 'cylinder', radius: onTree ? 0.05 : 0.12, height: 0.05 },
    weight: spec.kind === 'snowfall' ? 4 : 3,
    maxPerSpace: spec.kind === 'snowfall' ? 3 : 6,
    components: { magic: spec, ...(onTree ? { wrap: true } : {}) },
  };
}

export const catalog: ItemDef[] = [
  // Real trees: six kinds, each sold in six heights (the 2.2 m spruce is the original "ny-tree").
  ...firs(),
  // Magic: effects, not things.
  magic('ny-magic-snow', 'Волшебный снегопад', 70, { kind: 'snowfall', radius: 1.1, height: 2.6 }),
  magic('ny-magic-stardust', 'Звёздная пыль', 50, { kind: 'stardust', color: '#ffd88a', radius: 0.45, height: 1.8 }),
  magic('ny-magic-glints', 'Искры на ёлке', 60, { kind: 'glints', color: '#fff3d0' }),
  magic('ny-magic-fairy', 'Снежная фея', 90, { kind: 'fairy', color: '#9fe8ff', radius: 0.75, height: 1.15 }),
  magic('ny-magic-fairy-rose', 'Розовая фея', 90, { kind: 'fairy', color: '#ffb3d9', radius: 0.6, height: 1.35 }),
  magic('ny-magic-fairy-gold', 'Золотая фея', 120, { kind: 'fairy', color: '#ffd27a', radius: 0.9, height: 0.95 }),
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
  // ——— On real walls and windows (AR finds them) ———
  {
    id: 'ny-wreath',
    slug: 'wreath',
    module: M,
    category: 'decor',
    name: 'Рождественский венок',
    price: 60,
    currency: 'coins',
    placement: 'wall',
    visual: { kind: 'procedural', recipe: 'wreath', color: '#b3121d', params: { radius: 0.18 } },
    collider: { shape: 'box', size: { x: 0.45, y: 0.5, z: 0.12 }, offset: { x: 0, y: 0, z: 0.06 } },
    weight: 2,
  },
  {
    id: 'ny-sticker-snowflake',
    slug: 'sticker-snowflake',
    module: M,
    category: 'decor',
    name: 'Наклейка-снежинка',
    price: 8,
    currency: 'coins',
    placement: 'wall',
    visual: { kind: 'procedural', recipe: 'sticker', color: '#ffffff', params: { size: 0.25, kind: 0 } },
    collider: { shape: 'box', size: { x: 0.25, y: 0.25, z: 0.06 }, offset: { x: 0, y: 0, z: 0.03 } },
    weight: 1,
  },
  {
    id: 'ny-sticker-star',
    slug: 'sticker-star',
    module: M,
    category: 'decor',
    name: 'Наклейка-звезда',
    price: 8,
    currency: 'coins',
    placement: 'wall',
    visual: { kind: 'procedural', recipe: 'sticker', color: '#f2c14e', params: { size: 0.22, kind: 1 } },
    collider: { shape: 'box', size: { x: 0.22, y: 0.22, z: 0.06 }, offset: { x: 0, y: 0, z: 0.03 } },
    weight: 1,
  },
  // ——— More ornaments ———
  ...([
    ['ny-ball-silver', 'Серебряный шар', '#9aa3b0', 20],
    ['ny-ball-green', 'Зелёный шар', '#2e7d4f', 20],
    ['ny-ball-glitter-red', 'Красный шар с блёстками', '#a3132b', 30],
    ['ny-ball-glitter-gold', 'Золотой шар с блёстками', '#d9a63c', 30],
    ['ny-ball-matte-white', 'Белый матовый шар', '#eef0f2', 25],
  ] as const).map(([id, name, color, price]) => ball(id, name, color, price)),
  hangItem('ny-ball-striped', 'Шар с узором', 'ballband', '#7a1f2b', 30, { radius: 0.055, band: 0 }, { r: 0.06, h: 0.13 }),
  hangItem('ny-ball-snowy', 'Снежный шар', 'ballband', '#1d3f73', 30, { radius: 0.055, band: 1 }, { r: 0.06, h: 0.13 }),
  hangItem('ny-bell', 'Колокольчик', 'bell', '#d9ad45', 25, {}, { r: 0.055, h: 0.13 }),
  hangItem('ny-icicle', 'Сосулька', 'icicle', '#cfe9ff', 20, { length: 0.22 }, { r: 0.035, h: 0.25 }),
  hangItem('ny-snowflake', 'Снежинка', 'snowflake', '#f2f6fb', 20, {}, { r: 0.08, h: 0.17 }),
  hangItem('ny-pinecone', 'Золотая шишка', 'pinecone', '#c8a04a', 25, {}, { r: 0.045, h: 0.14 }),
  hangItem('ny-drop', 'Игрушка-капля', 'drop', '#a3203a', 30, {}, { r: 0.04, h: 0.17 }),
  hangItem('ny-drop-blue', 'Синяя капля', 'drop', '#2a5aa8', 30, {}, { r: 0.04, h: 0.17 }),
  // ——— Sold by the metre, hung point by point ———
  rope('ny-lights-warm', 'Гирлянда тёплая', 'lights', ['#ffd48a'], 12, 'slow'),
  rope('ny-lights-color', 'Гирлянда разноцветная', 'lights', ['#ff5a5a', '#ffd04a', '#4ad06a', '#4aa0ff'], 14, 'fast'),
  rope('ny-lights-blue', 'Гирлянда холодная', 'lights', ['#bfe2ff'], 12, 'slow'),
  rope('ny-tinsel-silver', 'Мишура серебряная', 'tinsel', ['#dfe3ea', '#b9c0cc'], 8),
  rope('ny-tinsel-gold', 'Мишура золотая', 'tinsel', ['#e9c46a', '#c9993a'], 8),
  rope('ny-tinsel-red', 'Мишура красная', 'tinsel', ['#c8323c', '#e9c46a'], 8),
  rope('ny-tinsel-green', 'Мишура зелёная', 'tinsel', ['#2f8f4e', '#9fd3a8'], 8),
  rope('ny-rope-rain-silver', 'Дождик серебряный', 'rain', ['#e6e9ef'], 6),
  rope('ny-rope-rain-gold', 'Дождик золотой', 'rain', ['#e9c46a'], 6),
  rope('ny-rope-rain-color', 'Дождик разноцветный', 'rain', ['#e6e9ef', '#e05a5a', '#5aa0e0', '#e9c46a', '#6cc28a'], 7),
  // ——— Older fixed pieces: no longer sold, ones already hung stay ———
  // ——— Tinsel "rain" ———
  { ...hangItem('ny-rain-silver', 'Серебряный дождик', 'tinsel', '#e6e9ef', 15, {}, { r: 0.05, h: 0.35 }), retired: true },
  { ...hangItem('ny-rain-gold', 'Золотой дождик', 'tinsel', '#e9c46a', 15, {}, { r: 0.05, h: 0.35 }), retired: true },
  { ...hangItem('ny-rain-color', 'Цветной дождик', 'tinsel', '#e6e9ef,#e05a5a,#5aa0e0,#e9c46a,#6cc28a', 20, {}, { r: 0.05, h: 0.35 }), retired: true },
  // ——— Garlands ———
  { ...hangItem('ny-garland-warm', 'Гирлянда тёплая', 'garland', '#ffd48a', 40, { width: 0.5, sag: 0.13 }, { r: 0.05, h: 0.2 }, { color: '#ffd48a', blink: 'slow' }), retired: true },
  { ...hangItem('ny-garland-color', 'Гирлянда разноцветная', 'garland', '#ff5a5a,#ffd04a,#4ad06a,#4aa0ff', 45, { width: 0.5, sag: 0.13 }, { r: 0.05, h: 0.2 }, { color: '#ffd04a', blink: 'fast' }), retired: true },
  { ...hangItem('ny-garland-blue', 'Гирлянда холодная', 'garland', '#bfe2ff', 40, { width: 0.5, sag: 0.13 }, { r: 0.05, h: 0.2 }, { color: '#bfe2ff', blink: 'slow' }), retired: true },
  // ——— Spiral garlands round the whole tree ———
  spiral('ny-spiral-warm', 'Гирлянда на всю ёлку, тёплая', '#ffd48a', 120, { color: '#ffd48a', blink: 'slow' }),
  spiral('ny-spiral-color', 'Гирлянда на всю ёлку, разноцветная', '#ff5a5a,#ffd04a,#4ad06a,#4aa0ff', 140, { color: '#ffd04a', blink: 'fast' }),
  spiral('ny-spiral-blue', 'Гирлянда на всю ёлку, холодная', '#bfe2ff', 120, { color: '#bfe2ff', blink: 'slow' }),
  spiral('ny-spiral-mishura', 'Мишура на всю ёлку, золотая', '#e9c46a,#c9993a', 90),
  // ——— Tinsel ropes ———
  { ...hangItem('ny-mishura-silver', 'Серебряная мишура', 'mishura', '#dfe3ea,#b9c0cc', 30, { width: 0.5, sag: 0.12 }, { r: 0.05, h: 0.18 }), retired: true },
  { ...hangItem('ny-mishura-gold', 'Золотая мишура', 'mishura', '#e9c46a,#c9993a', 30, { width: 0.5, sag: 0.12 }, { r: 0.05, h: 0.18 }), retired: true },
  { ...hangItem('ny-mishura-red', 'Красная мишура', 'mishura', '#c8323c,#e9c46a', 30, { width: 0.5, sag: 0.12 }, { r: 0.05, h: 0.18 }), retired: true },
];

/** Item names in the supported languages (Russian is the main `name`). */
const NAMES: Record<string, Record<string, string>> = {
  'ny-ball-red': { en: 'Red bauble', kk: 'Қызыл шар', zh: '红色彩球', es: 'Bola roja', hi: 'लाल गेंद', ar: 'كرة حمراء', pt: 'Bola vermelha', fr: 'Boule rouge', de: 'Rote Kugel', ja: '赤いボール' },
  'ny-ball-gold': { en: 'Gold bauble', kk: 'Алтын шар', zh: '金色彩球', es: 'Bola dorada', hi: 'सुनहरी गेंद', ar: 'كرة ذهبية', pt: 'Bola dourada', fr: 'Boule dorée', de: 'Goldene Kugel', ja: '金のボール' },
  'ny-ball-blue': { en: 'Blue bauble', kk: 'Көк шар', zh: '蓝色彩球', es: 'Bola azul', hi: 'नीली गेंद', ar: 'كرة زرقاء', pt: 'Bola azul', fr: 'Boule bleue', de: 'Blaue Kugel', ja: '青いボール' },
  'ny-ball-glow': { en: 'Glowing bauble', kk: 'Жарқыраған шар', zh: '发光彩球', es: 'Bola luminosa', hi: 'चमकती गेंद', ar: 'كرة مضيئة', pt: 'Bola luminosa', fr: 'Boule lumineuse', de: 'Leuchtkugel', ja: '光るボール' },
  'ny-star': { en: 'Star', kk: 'Жұлдыз', zh: '星星', es: 'Estrella', hi: 'तारा', ar: 'نجمة', pt: 'Estrela', fr: 'Étoile', de: 'Stern', ja: '星' },
  'ny-crystal-star': { en: "Winner's crystal star", kk: 'Жеңімпаздың хрусталь жұлдызы', zh: '冠军水晶星', es: 'Estrella de cristal del ganador', hi: 'विजेता का क्रिस्टल तारा', ar: 'نجمة الفائز الكريستالية', pt: 'Estrela de cristal do vencedor', fr: 'Étoile de cristal du gagnant', de: 'Kristallstern der Sieger', ja: '優勝者のクリスタルスター' },
  'ny-gift': { en: 'Present', kk: 'Сыйлық', zh: '礼物', es: 'Regalo', hi: 'उपहार', ar: 'هدية', pt: 'Presente', fr: 'Cadeau', de: 'Geschenk', ja: 'プレゼント' },
  'ny-gift-big': { en: 'Big present', kk: 'Үлкен сыйлық', zh: '大礼物', es: 'Regalo grande', hi: 'बड़ा उपहार', ar: 'هدية كبيرة', pt: 'Presente grande', fr: 'Grand cadeau', de: 'Großes Geschenk', ja: '大きなプレゼント' },
  'ny-snowman': { en: 'Snowman', kk: 'Аққала', zh: '雪人', es: 'Muñeco de nieve', hi: 'हिममानव', ar: 'رجل الثلج', pt: 'Boneco de neve', fr: 'Bonhomme de neige', de: 'Schneemann', ja: '雪だるま' },
  'ny-table': { en: 'Little table', kk: 'Үстел', zh: '小桌子', es: 'Mesita', hi: 'छोटी मेज़', ar: 'طاولة صغيرة', pt: 'Mesinha', fr: 'Petite table', de: 'Tischchen', ja: '小さなテーブル' },
  'ny-wreath': { en: 'Christmas wreath', kk: 'Жаңажылдық шырша шеңбері', zh: '圣诞花环', es: 'Corona navideña', hi: 'क्रिसमस पुष्पमाला', ar: 'إكليل عيد الميلاد', pt: 'Guirlanda de Natal', fr: 'Couronne de Noël', de: 'Weihnachtskranz', ja: 'クリスマスリース' },
  'ny-sticker-snowflake': { en: 'Snowflake sticker', kk: 'Қар ұшқыны жапсырмасы', zh: '雪花贴纸', es: 'Pegatina de copo de nieve', hi: 'हिमकण स्टिकर', ar: 'ملصق ندفة ثلج', pt: 'Adesivo de floco de neve', fr: 'Autocollant flocon', de: 'Schneeflocken-Aufkleber', ja: '雪の結晶ステッカー' },
  'ny-sticker-star': { en: 'Star sticker', kk: 'Жұлдыз жапсырмасы', zh: '星星贴纸', es: 'Pegatina de estrella', hi: 'तारा स्टिकर', ar: 'ملصق نجمة', pt: 'Adesivo de estrela', fr: 'Autocollant étoile', de: 'Stern-Aufkleber', ja: '星のステッカー' },
  'ny-lantern': { en: 'Lantern', kk: 'Шамшырақ', zh: '灯笼', es: 'Farolillo', hi: 'लालटेन', ar: 'فانوس', pt: 'Lanterna', fr: 'Lanterne', de: 'Laterne', ja: 'ランタン' },
  'ny-sock': { en: 'Stocking', kk: 'Шұлық', zh: '圣诞袜', es: 'Calcetín', hi: 'मोज़ा', ar: 'جورب', pt: 'Meia', fr: 'Chaussette', de: 'Strumpf', ja: '靴下' },
  'ny-candycane': { en: 'Candy cane', kk: 'Кәмпит таяқша', zh: '拐杖糖', es: 'Bastón de caramelo', hi: 'कैंडी केन', ar: 'عصا الحلوى', pt: 'Bengala doce', fr: 'Sucre d’orge', de: 'Zuckerstange', ja: 'キャンディケイン' },
  'ny-gingerhouse': { en: 'Gingerbread house', kk: 'Пряник үй', zh: '姜饼屋', es: 'Casita de jengibre', hi: 'जिंजरब्रेड घर', ar: 'بيت الزنجبيل', pt: 'Casinha de gengibre', fr: 'Maison en pain d’épices', de: 'Lebkuchenhaus', ja: 'お菓子の家' },
  'ny-gingerman': { en: 'Gingerbread man', kk: 'Пряник адам', zh: '姜饼人', es: 'Galleta de jengibre', hi: 'जिंजरब्रेड मैन', ar: 'رجل الزنجبيل', pt: 'Homem de gengibre', fr: 'Bonhomme en pain d’épices', de: 'Lebkuchenmann', ja: 'ジンジャーブレッドマン' },
  'ny-mini-gift': { en: 'Tiny present', kk: 'Кішкентай сыйлық', zh: '小礼物', es: 'Regalito', hi: 'छोटा उपहार', ar: 'هدية صغيرة', pt: 'Presentinho', fr: 'Petit cadeau', de: 'Kleines Geschenk', ja: '小さなプレゼント' },
  'ny-magic-snow': { en: 'Magic snowfall', kk: 'Сиқырлы қар', zh: '魔法飘雪', es: 'Nevada mágica', hi: 'जादुई बर्फ़बारी', ar: 'تساقط ثلج سحري', pt: 'Neve mágica', fr: 'Neige magique', de: 'Zauberschnee', ja: '魔法の雪' },
  'ny-magic-stardust': { en: 'Stardust', kk: 'Жұлдыз шаңы', zh: '星尘', es: 'Polvo de estrellas', hi: 'तारों की धूल', ar: 'غبار النجوم', pt: 'Poeira estelar', fr: "Poussière d'étoiles", de: 'Sternenstaub', ja: '星くず' },
  'ny-magic-glints': { en: 'Tree sparkles', kk: 'Шыршадағы ұшқындар', zh: '树上的闪光', es: 'Destellos en el árbol', hi: 'पेड़ पर चमक', ar: 'بريق على الشجرة', pt: 'Brilhos na árvore', fr: 'Éclats sur le sapin', de: 'Glitzern am Baum', ja: 'ツリーのきらめき' },
  'ny-magic-fairy': { en: 'Snow fairy', kk: 'Қар перісі', zh: '雪仙子', es: 'Hada de la nieve', hi: 'बर्फ़ की परी', ar: 'جنية الثلج', pt: 'Fada da neve', fr: 'Fée des neiges', de: 'Schneefee', ja: '雪の妖精' },
  'ny-magic-fairy-rose': { en: 'Rose fairy', kk: 'Қызғылт пері', zh: '粉色仙子', es: 'Hada rosa', hi: 'गुलाबी परी', ar: 'الجنية الوردية', pt: 'Fada rosa', fr: 'Fée rose', de: 'Rosa Fee', ja: 'ピンクの妖精' },
  'ny-magic-fairy-gold': { en: 'Golden fairy', kk: 'Алтын пері', zh: '金色仙子', es: 'Hada dorada', hi: 'सुनहरी परी', ar: 'الجنية الذهبية', pt: 'Fada dourada', fr: 'Fée dorée', de: 'Goldene Fee', ja: '金の妖精' },
  'ny-ball-silver': { en: 'Silver bauble', kk: 'Күміс шар', zh: '银色彩球', es: 'Bola plateada', hi: 'चाँदी की गेंद', ar: 'كرة فضية', pt: 'Bola prateada', fr: 'Boule argentée', de: 'Silberne Kugel', ja: '銀のボール' },
  'ny-ball-glitter-red': { en: 'Red glitter bauble', kk: 'Жылтыр қызыл шар', zh: '红色闪粉彩球', es: 'Bola roja con purpurina', hi: 'लाल चमकीली गेंद', ar: 'كرة حمراء لامعة', pt: 'Bola vermelha com glitter', fr: 'Boule rouge pailletée', de: 'Rote Glitzerkugel', ja: '赤いラメのボール' },
  'ny-ball-glitter-gold': { en: 'Gold glitter bauble', kk: 'Жылтыр алтын шар', zh: '金色闪粉彩球', es: 'Bola dorada con purpurina', hi: 'सुनहरी चमकीली गेंद', ar: 'كرة ذهبية لامعة', pt: 'Bola dourada com glitter', fr: 'Boule dorée pailletée', de: 'Goldene Glitzerkugel', ja: '金のラメのボール' },
  'ny-ball-matte-white': { en: 'Matte white bauble', kk: 'Күңгірт ақ шар', zh: '哑光白色彩球', es: 'Bola blanca mate', hi: 'मैट सफ़ेद गेंद', ar: 'كرة بيضاء مطفأة', pt: 'Bola branca fosca', fr: 'Boule blanche mate', de: 'Matte weiße Kugel', ja: 'マットな白いボール' },
  'ny-ball-green': { en: 'Green bauble', kk: 'Жасыл шар', zh: '绿色彩球', es: 'Bola verde', hi: 'हरी गेंद', ar: 'كرة خضراء', pt: 'Bola verde', fr: 'Boule verte', de: 'Grüne Kugel', ja: '緑のボール' },
  'ny-ball-striped': { en: 'Patterned bauble', kk: 'Өрнекті шар', zh: '花纹彩球', es: 'Bola con dibujo', hi: 'नक्काशीदार गेंद', ar: 'كرة مزخرفة', pt: 'Bola decorada', fr: 'Boule décorée', de: 'Gemusterte Kugel', ja: '模様のボール' },
  'ny-ball-snowy': { en: 'Snowy bauble', kk: 'Қарлы шар', zh: '雪花彩球', es: 'Bola nevada', hi: 'बर्फ़ीली गेंद', ar: 'كرة ثلجية', pt: 'Bola nevada', fr: 'Boule enneigée', de: 'Schneekugel-Ornament', ja: '雪のボール' },
  'ny-bell': { en: 'Bell', kk: 'Қоңырау', zh: '铃铛', es: 'Campana', hi: 'घंटी', ar: 'جرس', pt: 'Sino', fr: 'Clochette', de: 'Glöckchen', ja: 'ベル' },
  'ny-icicle': { en: 'Icicle', kk: 'Сүңгі', zh: '冰柱', es: 'Carámbano', hi: 'हिमलंब', ar: 'قطعة جليد', pt: 'Pingente de gelo', fr: 'Glaçon', de: 'Eiszapfen', ja: 'つらら' },
  'ny-snowflake': { en: 'Snowflake', kk: 'Қар ұшқыны', zh: '雪花', es: 'Copo de nieve', hi: 'हिमकण', ar: 'ندفة ثلج', pt: 'Floco de neve', fr: 'Flocon', de: 'Schneeflocke', ja: '雪の結晶' },
  'ny-pinecone': { en: 'Golden pine cone', kk: 'Алтын бүршік', zh: '金色松果', es: 'Piña dorada', hi: 'सुनहरा पाइनकोन', ar: 'كوز صنوبر ذهبي', pt: 'Pinha dourada', fr: 'Pomme de pin dorée', de: 'Goldener Zapfen', ja: '金の松ぼっくり' },
  'ny-drop': { en: 'Glass drop', kk: 'Тамшы ойыншық', zh: '水滴挂饰', es: 'Gota de cristal', hi: 'कांच की बूंद', ar: 'قطرة زجاجية', pt: 'Gota de vidro', fr: 'Goutte en verre', de: 'Glastropfen', ja: 'しずくの飾り' },
  'ny-drop-blue': { en: 'Blue glass drop', kk: 'Көк тамшы', zh: '蓝色水滴', es: 'Gota azul', hi: 'नीली बूंद', ar: 'قطرة زرقاء', pt: 'Gota azul', fr: 'Goutte bleue', de: 'Blauer Glastropfen', ja: '青いしずく' },
  'ny-rain-silver': { en: 'Silver tinsel rain', kk: 'Күміс жаңбыр', zh: '银色雨丝', es: 'Lluvia plateada', hi: 'चाँदी की झालर', ar: 'شرائط فضية', pt: 'Chuva prateada', fr: 'Pluie argentée', de: 'Silberlametta', ja: '銀のモール雨' },
  'ny-rain-gold': { en: 'Gold tinsel rain', kk: 'Алтын жаңбыр', zh: '金色雨丝', es: 'Lluvia dorada', hi: 'सुनहरी झालर', ar: 'شرائط ذهبية', pt: 'Chuva dourada', fr: 'Pluie dorée', de: 'Goldlametta', ja: '金のモール雨' },
  'ny-rain-color': { en: 'Rainbow tinsel rain', kk: 'Түрлі түсті жаңбыр', zh: '彩色雨丝', es: 'Lluvia de colores', hi: 'रंगीन झालर', ar: 'شرائط ملونة', pt: 'Chuva colorida', fr: 'Pluie multicolore', de: 'Buntes Lametta', ja: 'カラフルなモール雨' },
  'ny-garland-warm': { en: 'Warm fairy lights', kk: 'Жылы гирлянда', zh: '暖光灯串', es: 'Guirnalda cálida', hi: 'गर्म रोशनी की लड़ी', ar: 'أضواء دافئة', pt: 'Pisca-pisca quente', fr: 'Guirlande chaude', de: 'Lichterkette warm', ja: '暖色のイルミネーション' },
  'ny-garland-color': { en: 'Colourful fairy lights', kk: 'Түрлі түсті гирлянда', zh: '彩色灯串', es: 'Guirnalda de colores', hi: 'रंगीन रोशनी की लड़ी', ar: 'أضواء ملونة', pt: 'Pisca-pisca colorido', fr: 'Guirlande multicolore', de: 'Bunte Lichterkette', ja: 'カラフルなイルミネーション' },
  'ny-garland-blue': { en: 'Cool fairy lights', kk: 'Салқын гирлянда', zh: '冷光灯串', es: 'Guirnalda fría', hi: 'ठंडी रोशनी की लड़ी', ar: 'أضواء باردة', pt: 'Pisca-pisca frio', fr: 'Guirlande froide', de: 'Lichterkette kaltweiß', ja: '寒色のイルミネーション' },
  'ny-spiral-warm': { en: 'Tree-wrap lights, warm', kk: 'Шыршаға толық гирлянда, жылы', zh: '整树暖光灯串', es: 'Luces para todo el árbol, cálidas', hi: 'पूरे पेड़ की गर्म रोशनी', ar: 'أضواء دافئة للشجرة كلها', pt: 'Luzes para a árvore toda, quentes', fr: 'Guirlande pour tout le sapin, chaude', de: 'Lichterkette für den ganzen Baum, warm', ja: 'ツリー全体のイルミネーション（暖色）' },
  'ny-spiral-color': { en: 'Tree-wrap lights, colourful', kk: 'Шыршаға толық гирлянда, түрлі түсті', zh: '整树彩色灯串', es: 'Luces para todo el árbol, de colores', hi: 'पूरे पेड़ की रंगीन रोशनी', ar: 'أضواء ملونة للشجرة كلها', pt: 'Luzes para a árvore toda, coloridas', fr: 'Guirlande pour tout le sapin, multicolore', de: 'Lichterkette für den ganzen Baum, bunt', ja: 'ツリー全体のイルミネーション（カラフル）' },
  'ny-spiral-blue': { en: 'Tree-wrap lights, cool', kk: 'Шыршаға толық гирлянда, салқын', zh: '整树冷光灯串', es: 'Luces para todo el árbol, frías', hi: 'पूरे पेड़ की ठंडी रोशनी', ar: 'أضواء باردة للشجرة كلها', pt: 'Luzes para a árvore toda, frias', fr: 'Guirlande pour tout le sapin, froide', de: 'Lichterkette für den ganzen Baum, kaltweiß', ja: 'ツリー全体のイルミネーション（寒色）' },
  'ny-spiral-mishura': { en: 'Tree-wrap gold tinsel', kk: 'Шыршаға толық алтын мишура', zh: '整树金色彩带', es: 'Espumillón dorado para todo el árbol', hi: 'पूरे पेड़ का सुनहरा टिनसेल', ar: 'زينة ذهبية للشجرة كلها', pt: 'Festão dourado para a árvore toda', fr: 'Guirlande dorée pour tout le sapin', de: 'Goldgirlande für den ganzen Baum', ja: 'ツリー全体の金のモール' },
  'ny-tinsel-green': { en: 'Green tinsel', kk: 'Жасыл мишура', zh: '绿色彩带', es: 'Espumillón verde', hi: 'हरा टिनसेल', ar: 'زينة خضراء', pt: 'Festão verde', fr: 'Guirlande verte', de: 'Grüne Girlande', ja: '緑のモール' },
  'ny-mishura-silver': { en: 'Silver tinsel', kk: 'Күміс мишура', zh: '银色彩带', es: 'Espumillón plateado', hi: 'चाँदी का टिनसेल', ar: 'زينة فضية', pt: 'Festão prateado', fr: 'Guirlande argentée', de: 'Silbergirlande', ja: '銀のモール' },
  'ny-mishura-gold': { en: 'Gold tinsel', kk: 'Алтын мишура', zh: '金色彩带', es: 'Espumillón dorado', hi: 'सुनहरा टिनसेल', ar: 'زينة ذهبية', pt: 'Festão dourado', fr: 'Guirlande dorée', de: 'Goldgirlande', ja: '金のモール' },
  'ny-mishura-red': { en: 'Red tinsel', kk: 'Қызыл мишура', zh: '红色彩带', es: 'Espumillón rojo', hi: 'लाल टिनसेल', ar: 'زينة حمراء', pt: 'Festão vermelho', fr: 'Guirlande rouge', de: 'Rote Girlande', ja: '赤いモール' },
};
NAMES['ny-lights-warm'] = NAMES['ny-garland-warm']!;
NAMES['ny-lights-color'] = NAMES['ny-garland-color']!;
NAMES['ny-lights-blue'] = NAMES['ny-garland-blue']!;
NAMES['ny-tinsel-silver'] = NAMES['ny-mishura-silver']!;
NAMES['ny-tinsel-gold'] = NAMES['ny-mishura-gold']!;
NAMES['ny-tinsel-red'] = NAMES['ny-mishura-red']!;
NAMES['ny-rope-rain-silver'] = NAMES['ny-rain-silver']!;
NAMES['ny-rope-rain-gold'] = NAMES['ny-rain-gold']!;
NAMES['ny-rope-rain-color'] = NAMES['ny-rain-color']!;
for (const def of catalog) {
  const n = NAMES[def.id];
  if (n) def.names = { ru: def.name, ...n };
}

/**
 * Real-life sizes: the models were drawn larger, these factors bring them to
 * what stands in a real room (a bauble 7 cm, a star 18 cm). Everything not
 * listed — trees, presents, the table, the snowman, garlands — is already
 * its real size. Colliders and surfaces follow the models.
 */
const GROW: Record<string, number> = {
  // Baubles: 7 cm across, the usual size on a home tree.
  'ny-ball-red': 0.64,
  'ny-ball-gold': 0.64,
  'ny-ball-blue': 0.64,
  'ny-ball-glow': 0.64,
  'ny-ball-silver': 0.64,
  'ny-ball-green': 0.64,
  'ny-ball-glitter-red': 0.64,
  'ny-ball-glitter-gold': 0.64,
  'ny-ball-matte-white': 0.64,
  'ny-ball-striped': 0.64,
  'ny-ball-snowy': 0.64,
  // Tree-top star about 18 cm.
  'ny-star': 0.7,
  'ny-crystal-star': 0.7,
  // Small ornaments 6–12 cm.
  'ny-sock': 0.65,
  'ny-bell': 0.5,
  'ny-icicle': 0.5,
  'ny-snowflake': 0.55,
  'ny-pinecone': 0.5,
  'ny-drop': 0.55,
  'ny-drop-blue': 0.55,
  // Tinsel strands about 30 cm long.
  'ny-rain-silver': 0.85,
  'ny-rain-gold': 0.85,
  'ny-rain-color': 0.85,
  // On a table: a gingerbread man 15 cm, a small present 12 cm.
  'ny-gingerman': 0.7,
  'ny-mini-gift': 0.65,
};
for (const def of catalog) {
  const k = GROW[def.id];
  if (!k || def.visual.kind !== 'procedural') continue;
  def.visual = { ...def.visual, params: { ...(def.visual.params ?? {}), scale: k } };
  const c = def.collider as unknown as { radius?: number; height?: number; size?: { x: number; y: number; z: number } };
  if (c.radius !== undefined) c.radius *= k;
  if (c.height !== undefined) c.height *= k;
  if (c.size) c.size = { x: c.size.x * k, y: c.size.y * k, z: c.size.z * k };
  if (def.surface) def.surface = { height: def.surface.height * k, size: { x: def.surface.size.x * k, z: def.surface.size.z * k } };
}

export const manifest: ModuleManifest = {
  id: M,
  name: 'Новый год',
  seasons: ['newyear-2027'],
  centrepieceItemId: 'ny-tree',
  limits: { maxItems: 300, radiusM: 20 },
  // Raise when item sizes or shapes change, so stored catalogues pick them up.
  catalogRevision: 8,
  catalog,
};

export default manifest;
