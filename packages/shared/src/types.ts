/**
 * Core data types shared by the game client, the server and the admin panel.
 *
 * Coordinate system of a space ("local ENU", metres, relative to the anchor):
 *   x — east, y — up (from the floor found by AR), z — north.
 * This matches Babylon.js (left-handed, y up): looking north, east is on the right.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Quaternion as [x, y, z, w]. */
export type Quat = [number, number, number, number];

export type Currency = 'coins';

/** Simple collision shape, positioned relative to the item origin (bottom centre). */
export type ColliderDef =
  | { shape: 'box'; size: Vec3; offset?: Vec3 }
  | { shape: 'cylinder'; radius: number; height: number; offset?: Vec3 };

/** Where an item may be placed. */
export type PlacementKind =
  /** Stands on the floor of the space. */
  | 'floor'
  /** Hangs in a slot of another item (an ornament on the tree). */
  | 'hang'
  /** Stands on the top surface of another item (a gift on a table). */
  | 'surface';

/** A flat top surface other items can stand on. Centred on the item origin. */
export interface SurfaceDef {
  height: number;
  size: { x: number; z: number };
}

/** How the item looks. Procedural recipes let us prototype without 3D assets. */
export type VisualDef =
  | { kind: 'procedural'; recipe: string; color?: string; params?: Record<string, number> }
  | {
      kind: 'glb';
      url: string;
      lodUrls?: string[];
      /** Uniform scale applied after import (models should be in metres). */
      scale?: number;
      /** Extra turn around the vertical axis, so the model faces +z. */
      yawDeg?: number;
      /** Outline thickness in metres; 0 turns it off. Default depends on size. */
      outline?: number;
    };

/** Data-driven behaviour, extended by modules (see architecture doc, "components"). */
/** A garland, tinsel or "rain" bought by length. */
export interface RopeSpec {
  kind: 'lights' | 'tinsel' | 'rain';
  /** Bulb / strand colours, repeated along the length. */
  colors: string[];
  /** Lengths on sale, metres. */
  lengths: number[];
  pricePerM: number;
}

export interface ItemComponents {
  light?: { color: string; blink?: 'none' | 'slow' | 'fast' };
  /**
   * Wraps around the whole host (a garland spiralling round the tree) instead
   * of hanging at one spot: it takes one of the host's wrap slots.
   */
  wrap?: boolean;
  /** Sold by length and hung point by point (see rope.ts). */
  rope?: RopeSpec;
  animated?: { clip: string };
  interactive?: { action: string };
  variants?: { colors: string[] };
  adSlot?: { width: number; height: number };
  needs?: Record<string, { decayPerHour: number }>;
  growth?: { stages: number; hoursPerStage: number };
  [key: string]: unknown;
}

export interface ItemDef {
  id: string;
  slug: string;
  module: string;
  category: string;
  name: string;
  /** Translations of the name by language code (e.g. en, kk); `name` is the fallback. */
  names?: Record<string, string>;
  price: number;
  currency: Currency;
  placement: PlacementKind;
  visual: VisualDef;
  collider: ColliderDef;
  /** Hang slots (positions relative to the item origin). */
  hangSlots?: Vec3[];
  /** Top surface other items can stand on. */
  surface?: SurfaceDef;
  maxPerSpace?: number;
  /** Not sold in the shop: only given as a reward (e.g. to season winners). */
  shopHidden?: boolean;
  /** Taken out of the catalogue by an admin: not sold any more, existing ones stay. */
  retired?: boolean;
  /** Render cost used for the per-space budget. */
  weight?: number;
  components?: ItemComponents;
}

export interface Placement {
  id: string;
  spaceId: string;
  itemDefId: string;
  /** Parent placement for 'hang' and 'surface' items; position is relative to it. */
  parentId: string | null;
  /** Slot index on the parent for 'hang' items. */
  slotIndex: number | null;
  pos: Vec3;
  rot: Quat;
  scale: number;
  /** 'placed' — in the scene; 'stored' — detached into the space storage. */
  status: 'placed' | 'stored';
  state?: Record<string, unknown>;
  placedBy: string;
  version: number;
  updatedAt: string;
}

export interface Anchor {
  lat: number;
  lng: number;
  /** Compass heading (degrees clockwise from north) the camera faced at creation. */
  headingDeg: number;
  accuracyM: number;
  createdAt: string;
}

export type SpaceVisibility = 'private' | 'link' | 'public';

export interface Space {
  id: string;
  ownerId: string;
  module: string;
  title: string;
  anchor: Anchor | null;
  radiusM: number;
  visibility: SpaceVisibility;
  maxItems: number;
  version: number;
}

export type Role = 'owner' | 'editor' | 'contributor' | 'viewer';
