/**
 * What changed in the room between two visits: things that appeared, were
 * taken away or moved, from two room geometries in the same map frame (the
 * same printed marker, or a map relocalised into the same frame). Draft
 * format, synthetic only.
 *
 * Only cells seen in both visits are compared (free in one, obstacle in the
 * other); floor the tracker did not see in either visit says nothing.
 */
import { type RoomGeometry } from './room-geometry.ts';
export interface RoomChange {
    /** Floor footprint, map (x, z). */
    min: [number, number];
    max: [number, number];
    areaM2: number;
}
export interface RoomChanges {
    appeared: RoomChange[];
    removed: RoomChange[];
    /** A removed and an appeared footprint of about the same size: the same thing moved. */
    moved: {
        from: RoomChange;
        to: RoomChange;
        distanceM: number;
    }[];
    /** Share of the later grid that could be compared (seen in both visits). */
    comparedShare: number;
}
export interface RoomChangeOptions {
    /** Smaller changes are noise, m². Default 0.06 (about 25 × 25 cm). */
    minAreaM2?: number;
    /** A change must be at least this many cells across in both directions. Default 2. */
    minCells?: number;
    /** Sizes within this ratio make a move. Default 0.5 (half to double). */
    moveSizeRatio?: number;
}
export declare function roomChanges(before: RoomGeometry, after: RoomGeometry, opts?: RoomChangeOptions): RoomChanges | null;
