/**
 * Automatic arrangement of virtual items (furniture, decor, a pet bed) in a
 * real room: given room geometry (room-geometry-v0) and a list of items the
 * player has, find a pose for each so that
 *  - it stands on seen floor, inside the walls (as segments: the seen part
 *    plus 0.3 m, so L-shaped rooms keep both wings), off real furniture,
 *  - items do not overlap each other or the free space kept in front of them,
 *  - a walkway stays: the floor a person (walkwayM wide) can walk on is not
 *    split into new parts, and given points (a door, the player) stay
 *    connected,
 *  - it sits sensibly: 'wall' items with the back to a wall, 'corner' items
 *    in a corner, 'center' items in the middle of the free floor, 'floor'
 *    items out of the way near the walls.
 * Draft format room-arrange-v0 (not a contract). Deterministic, engine-free.
 *
 * Style is optional and separate: an AI model (any LLM, called by the game,
 * the SDK holds no keys) may get `arrangePrompt(...)` and answer with hints
 * (which wall, next to what, facing what, what to skip); `parseArrangeHints`
 * checks the answer. Hints only steer the choice: every pose still passes the
 * same geometric checks, so a wrong answer cannot put a sofa through a wall.
 *
 * Poses: map frame (RH, +Y up) or, with handedness 'lh', z flipped for
 * left-handed engines. In the output frame the item's front is its local +z
 * (as engine models face +Z): yaw maps local +x to (cos, 0, −sin) and the
 * front to (sin, 0, cos). Position = centre of the footprint on the floor.
 */
import { type RoomGeometry } from './room-geometry.ts';
import type { Vec3 } from './geometry.ts';
export type ArrangeKind = 'wall' | 'corner' | 'center' | 'floor';
export interface ArrangeItem {
    id: string;
    /** Width (side to side, item x), height, depth (back to front, item z), m. */
    size: [number, number, number];
    /** Default 'floor'. */
    kind?: ArrangeKind;
    /** Free floor kept in front of it (wardrobe doors, a seat), m. Default 0. */
    frontClearM?: number;
    /** Higher goes first. Default 0; ties: larger footprint first, then input order. */
    priority?: number;
    /** Free words for the AI step (e.g. 'sofa', 'plant'); not used by the geometry. */
    tags?: string[];
}
/** Style hints (from an AI model or the game). Unknown ids are ignored. */
export interface ArrangeHint {
    id: string;
    /** Replaces the item's kind. */
    kind?: ArrangeKind;
    /** Preferred wall (index in geometry.walls) for 'wall' and 'corner' items. */
    wall?: number;
    /** Put it close to this item (placed first). */
    near?: string;
    /** Turn its front to this item ('center' and 'floor' items). */
    face?: string;
    /** Do not place it. */
    skip?: boolean;
    /** Lower goes first; before priority. */
    order?: number;
}
export interface ArrangeOptions {
    /** Width of the walkway a person needs, m. Default 0.6. */
    walkwayM?: number;
    /** Gap between an item's back and the wall, m. Default 0.02. */
    wallGapM?: number;
    /** Minimum gap between items (and to real furniture), m. Default 0.05. */
    spacingM?: number;
    /** Floor the tracker has not seen: 'avoid' (default: allowed, at most half the footprint, penalised), 'allow', 'blocked'. */
    unknown?: 'avoid' | 'allow' | 'blocked';
    /** Points on the floor, map (x, z), that must stay reachable from each other (a door, where the player stands). */
    keepReachable?: [number, number][];
    /** Walkable parts smaller than this do not count as a split walkway, m². Default 0.3. */
    minWalkAreaM2?: number;
    /** Step of candidate positions, m. Default 0.1. */
    stepM?: number;
    /** Walkway checks per item before giving up. Default 150. */
    maxWalkChecks?: number;
    /** Poses (best-scoring that pass every check) compared by walkable floor left. Default 8. */
    pickBest?: number;
    hints?: ArrangeHint[];
    /** 'rh' (default): map frame. 'lh': z flipped for left-handed engines (Unity, Babylon default). */
    handedness?: 'rh' | 'lh';
}
export interface ArrangePlacement {
    id: string;
    kind: ArrangeKind;
    /** Centre of the footprint on the floor (y = floor). */
    position: Vec3;
    /** Rotation about +Y, radians, in the output frame. */
    yawRad: number;
    rotation: [number, number, number, number];
    /** Footprint corners on the floor (x, z), output frame. */
    footprint: [number, number][];
    /** Wall its back is against (index in geometry.walls), or null. */
    wall: number | null;
    /** Share of the footprint on floor not seen yet. */
    unknownShare: number;
}
export type ArrangeSkipReason = 'no-floor' | 'no-space' | 'walkway' | 'skipped';
export interface ArrangeResult {
    version: 'room-arrange-v0';
    placed: ArrangePlacement[];
    skipped: {
        id: string;
        reason: ArrangeSkipReason;
    }[];
    /** Walkable floor for a person (walkwayM wide), m², before and after. */
    walkableM2: {
        before: number;
        after: number;
    };
}
/**
 * Place the items. Greedy, in order (hint order, priority, larger footprint,
 * input order): for each item the best-scoring pose that passes the checks.
 * Items that did not fit get a second chance: each is tried first once, and
 * the order that places more items is kept.
 */
export declare function arrangeRoom(g: RoomGeometry, items: readonly ArrangeItem[], o?: ArrangeOptions): ArrangeResult;
/** JSON schema of the answer (for providers with structured output). */
export declare const ARRANGE_HINTS_SCHEMA: {
    readonly type: "object";
    readonly properties: {
        readonly hints: {
            readonly type: "array";
            readonly items: {
                readonly type: "object";
                readonly properties: {
                    readonly id: {
                        readonly type: "string";
                    };
                    readonly kind: {
                        readonly type: "string";
                        readonly enum: readonly ["wall", "corner", "center", "floor"];
                    };
                    readonly wall: {
                        readonly type: "integer";
                        readonly minimum: 0;
                    };
                    readonly near: {
                        readonly type: "string";
                    };
                    readonly face: {
                        readonly type: "string";
                    };
                    readonly skip: {
                        readonly type: "boolean";
                    };
                    readonly order: {
                        readonly type: "integer";
                    };
                };
                readonly required: readonly ["id"];
                readonly additionalProperties: false;
            };
        };
    };
    readonly required: readonly ["hints"];
    readonly additionalProperties: false;
};
/**
 * Text for an LLM: the room (walls, real furniture, free floor) and the items,
 * and how to answer. `style` is the player's or game's wish in any language
 * ("cosy", "a reading corner by the window wall"). Coordinates are rounded to
 * centimetres; nothing but geometry and item names leaves the device.
 */
export declare function arrangePrompt(g: RoomGeometry, items: readonly ArrangeItem[], style?: string): string;
/**
 * Check an LLM answer (text, possibly in a ```json block) and keep only valid
 * hints: known ids, known kinds, existing walls, near/face to another known
 * item. Never throws; problems go to `warnings`.
 */
export declare function parseArrangeHints(text: string, items: readonly ArrangeItem[], g: RoomGeometry): {
    hints: ArrangeHint[];
    warnings: string[];
};
