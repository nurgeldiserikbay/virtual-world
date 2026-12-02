import type { ItemDef } from './types.js';

/**
 * A seasonal module (New Year, garden, Halloween...). The core engine knows
 * nothing about trees: everything module-specific is data in the manifest.
 */
export interface ModuleManifest {
  id: string;
  name: string;
  /** Seasons in which the module's shop is open, e.g. ['newyear-2027']. */
  seasons: string[];
  /** Item that every space of this module starts with (e.g. the tree), if any. */
  centrepieceItemId?: string;
  limits: {
    maxItems: number;
    radiusM: number;
  };
  catalog: ItemDef[];
}

export function catalogLookup(manifests: ModuleManifest[]): (id: string) => ItemDef | undefined {
  const map = new Map<string, ItemDef>();
  for (const m of manifests) for (const d of m.catalog) map.set(d.id, d);
  return (id) => map.get(id);
}
