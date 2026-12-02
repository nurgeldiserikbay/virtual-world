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

/** Item names in the supported languages (Russian is the main `name`). */
const NAMES: Record<string, Record<string, string>> = {
  'ny-tree': { en: 'Christmas tree', kk: 'Шырша', zh: '圣诞树', es: 'Árbol', hi: 'क्रिसमस ट्री', ar: 'شجرة', pt: 'Árvore', fr: 'Sapin', de: 'Tannenbaum', ja: 'ツリー' },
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
  'ny-lantern': { en: 'Lantern', kk: 'Шамшырақ', zh: '灯笼', es: 'Farolillo', hi: 'लालटेन', ar: 'فانوس', pt: 'Lanterna', fr: 'Lanterne', de: 'Laterne', ja: 'ランタン' },
  'ny-sock': { en: 'Stocking', kk: 'Шұлық', zh: '圣诞袜', es: 'Calcetín', hi: 'मोज़ा', ar: 'جورب', pt: 'Meia', fr: 'Chaussette', de: 'Strumpf', ja: '靴下' },
  'ny-candycane': { en: 'Candy cane', kk: 'Кәмпит таяқша', zh: '拐杖糖', es: 'Bastón de caramelo', hi: 'कैंडी केन', ar: 'عصا الحلوى', pt: 'Bengala doce', fr: 'Sucre d’orge', de: 'Zuckerstange', ja: 'キャンディケイン' },
  'ny-gingerhouse': { en: 'Gingerbread house', kk: 'Пряник үй', zh: '姜饼屋', es: 'Casita de jengibre', hi: 'जिंजरब्रेड घर', ar: 'بيت الزنجبيل', pt: 'Casinha de gengibre', fr: 'Maison en pain d’épices', de: 'Lebkuchenhaus', ja: 'お菓子の家' },
  'ny-gingerman': { en: 'Gingerbread man', kk: 'Пряник адам', zh: '姜饼人', es: 'Galleta de jengibre', hi: 'जिंजरब्रेड मैन', ar: 'رجل الزنجبيل', pt: 'Homem de gengibre', fr: 'Bonhomme en pain d’épices', de: 'Lebkuchenmann', ja: 'ジンジャーブレッドマン' },
  'ny-mini-gift': { en: 'Tiny present', kk: 'Кішкентай сыйлық', zh: '小礼物', es: 'Regalito', hi: 'छोटा उपहार', ar: 'هدية صغيرة', pt: 'Presentinho', fr: 'Petit cadeau', de: 'Kleines Geschenk', ja: '小さなプレゼント' },
};
for (const def of catalog) {
  const n = NAMES[def.id];
  if (n) def.names = { ru: def.name, ...n };
}

/**
 * Sizes next to real furniture: ornaments, the star and small decorations are
 * bigger than their real-life counterparts so they read from a couple of
 * metres away through a phone camera. The tree, the table and the snowman keep
 * real sizes. Colliders and surfaces grow with the models.
 */
const GROW: Record<string, number> = {
  'ny-ball-red': 1.6,
  'ny-ball-gold': 1.6,
  'ny-ball-blue': 1.6,
  'ny-ball-glow': 1.6,
  'ny-star': 1.5,
  'ny-crystal-star': 1.5,
  'ny-sock': 1.5,
  'ny-candycane': 1.2,
  'ny-gingerman': 1.5,
  'ny-mini-gift': 1.4,
  'ny-lantern': 1.4,
  'ny-gift': 1.3,
  'ny-gift-big': 1.25,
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
  catalogRevision: 2,
  catalog,
};

export default manifest;
