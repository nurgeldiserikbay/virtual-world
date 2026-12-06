import { z } from 'zod';
import type { ItemDef, ModuleManifest } from '@vw/shared';
import type { Db } from './db.js';
import { ApiError } from './errors.js';

const vec3 = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() });
const positive = z.number().finite().positive().max(50);

/** Validation of an item definition edited in the admin panel. */
export const itemDefSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/),
  slug: z.string().regex(/^[a-z0-9-]{1,60}$/),
  module: z.string().min(1).max(50),
  category: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(60),
  names: z.record(z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/), z.string().trim().min(1).max(80)).optional(),
  price: z.number().int().min(0).max(1_000_000),
  currency: z.literal('coins'),
  placement: z.enum(['floor', 'hang', 'surface', 'wall']),
  visual: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('procedural'), recipe: z.string().min(1).max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), params: z.record(z.string(), z.number()).optional() }),
    z.object({
      kind: z.literal('glb'),
      url: z.string().max(500).regex(/^(\/api\/assets\/[a-f0-9]{64}\.glb|https:\/\/[^\s]+\.glb)$/),
      lodUrls: z.array(z.string().max(500)).max(4).optional(),
      scale: z.number().positive().max(100).optional(),
      yawDeg: z.number().min(-360).max(360).optional(),
      outline: z.number().min(0).max(0.1).optional(),
    }),
  ]),
  collider: z.discriminatedUnion('shape', [
    z.object({ shape: z.literal('box'), size: z.object({ x: positive, y: positive, z: positive }), offset: vec3.optional() }),
    z.object({ shape: z.literal('cylinder'), radius: positive, height: positive, offset: vec3.optional() }),
  ]),
  hangSlots: z.array(vec3).max(200).optional(),
  surface: z.object({ height: positive, size: z.object({ x: positive, z: positive }) }).optional(),
  maxPerSpace: z.number().int().min(1).max(1000).optional(),
  shopHidden: z.boolean().optional(),
  weight: z.number().min(0).max(1000).optional(),
  components: z.record(z.string(), z.unknown()).optional(),
});

interface Row {
  id: string;
  module: string;
  data: ItemDef;
  enabled: boolean;
  sort: number;
}

export interface AdminCatalogItem {
  def: ItemDef;
  enabled: boolean;
  sort: number;
}

/**
 * The catalogue lives in the database so admins can change prices, add
 * items and upload models without a release. Items from the code modules are
 * seeded on start (new ones only — admin edits are kept). Reads go to an
 * in-memory copy, refreshed after edits and periodically (for several servers).
 */
export class CatalogStore {
  private items = new Map<string, ItemDef>();
  private rows: Row[] = [];
  private refreshMs = 30_000;
  private loadedAt = 0;
  private loading: Promise<void> | null = null;
  version = 0;

  constructor(
    private readonly db: Db,
    private readonly modules: ModuleManifest[],
  ) {}

  async init(refreshMs = 30_000): Promise<void> {
    for (const m of this.modules) {
      const rev = m.catalogRevision ?? 1;
      for (const [i, def] of m.catalog.entries()) {
        await this.db.query(
          `INSERT INTO catalog_items (id, module, data, sort, module_rev) VALUES ($1, $2, $3::jsonb, $4, $5) ON CONFLICT (id) DO NOTHING`,
          [def.id, m.id, JSON.stringify(def), (i + 1) * 10, rev],
        );
        // New geometry from the module (sizes, colliders, slots) replaces the
        // stored one; names, prices and the rest stay as the admin left them.
        // An uploaded model that replaced a built-in one is kept.
        const geom: Record<string, unknown> = { collider: def.collider, category: def.category };
        if (def.surface) geom.surface = def.surface;
        if (def.hangSlots) geom.hangSlots = def.hangSlots;
        // Taking an item off sale is part of the module's design too.
        if (def.retired) geom.retired = true;
        await this.db.query(
          `UPDATE catalog_items
              SET data = (data - 'collider' - 'surface' - 'hangSlots') || $2::jsonb
                         || CASE WHEN data->'visual'->>'kind' = 'procedural' THEN jsonb_build_object('visual', $3::jsonb) ELSE '{}'::jsonb END,
                  module_rev = $4
            WHERE id = $1 AND module_rev < $4`,
          [def.id, JSON.stringify(geom), JSON.stringify(def.visual), rev],
        );
        // Items added before translations existed get the missing languages;
        // names an admin already set win over the module's.
        if (def.names) {
          await this.db.query(
            `UPDATE catalog_items
                SET data = jsonb_set(data, '{names}', $2::jsonb || COALESCE(data->'names', '{}'::jsonb))
              WHERE id = $1 AND ($2::jsonb || COALESCE(data->'names', '{}'::jsonb)) IS DISTINCT FROM data->'names'`,
            [def.id, JSON.stringify(def.names)],
          );
        }
      }
    }
    this.refreshMs = refreshMs;
    await this.load();
  }

  /**
   * Picks up edits made through other server instances. Called on incoming
   * requests rather than on a timer, so an idle server sends no queries and a
   * serverless database (Neon) can scale to zero.
   */
  refreshIfStale(): void {
    if (this.refreshMs <= 0 || this.loading || Date.now() - this.loadedAt < this.refreshMs) return;
    this.loading = this.load()
      .catch(() => undefined)
      .finally(() => {
        this.loading = null;
      });
  }

  async load(): Promise<void> {
    const { rows } = await this.db.query<Row>('SELECT id, module, data, enabled, sort FROM catalog_items ORDER BY module, sort, id');
    this.rows = rows;
    this.items = new Map(rows.map((r) => [r.id, this.toDef(r)]));
    this.loadedAt = Date.now();
    this.version++;
  }

  private toDef(r: Row): ItemDef {
    return { ...r.data, id: r.id, module: r.module, ...(r.enabled ? {} : { retired: true }) };
  }

  /** Every item, including retired ones (placed copies must still render and collide). */
  readonly defs = (id: string): ItemDef | undefined => this.items.get(id);

  manifest(moduleId: string): ModuleManifest & { catalogVersion: number } {
    const base = this.modules.find((m) => m.id === moduleId);
    if (!base) throw new ApiError('not_found');
    const catalog = this.rows.filter((r) => r.module === moduleId).map((r) => this.toDef(r));
    return { ...base, catalog, catalogVersion: this.version };
  }

  adminList(moduleId?: string): AdminCatalogItem[] {
    return this.rows.filter((r) => !moduleId || r.module === moduleId).map((r) => ({ def: { ...r.data, id: r.id, module: r.module }, enabled: r.enabled, sort: r.sort }));
  }

  async save(raw: unknown, enabled: boolean, sort: number | null, mustExist: boolean): Promise<AdminCatalogItem> {
    const parsed = itemDefSchema.safeParse(raw);
    if (!parsed.success) throw new ApiError('bad_request', { issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    const def = parsed.data as ItemDef;
    if (!this.modules.some((m) => m.id === def.module)) throw new ApiError('bad_request', { issues: ['module: unknown module'] });
    if (def.placement === 'surface' && def.surface) throw new ApiError('bad_request', { issues: ['surface: surface items cannot carry other items'] });
    const exists = this.items.has(def.id);
    if (mustExist && !exists) throw new ApiError('not_found');
    if (!mustExist && exists) throw new ApiError('bad_request', { issues: ['id: already exists'] });
    const nextSort = sort ?? (this.rows.filter((r) => r.module === def.module).reduce((m, r) => Math.max(m, r.sort), 0) + 10);
    await this.db.query(
      `INSERT INTO catalog_items (id, module, data, enabled, sort) VALUES ($1, $2, $3::jsonb, $4, $5)
       ON CONFLICT (id) DO UPDATE SET module = $2, data = $3::jsonb, enabled = $4, sort = $5, updated_at = now()`,
      [def.id, def.module, JSON.stringify(def), enabled, nextSort],
    );
    await this.load();
    return { def, enabled, sort: nextSort };
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    if (!this.items.has(id)) throw new ApiError('not_found');
    await this.db.query('UPDATE catalog_items SET enabled = $2, updated_at = now() WHERE id = $1', [id, enabled]);
    await this.load();
  }
}
