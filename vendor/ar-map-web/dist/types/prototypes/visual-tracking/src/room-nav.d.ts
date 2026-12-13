/**
 * Walking on the real floor: a navigation grid from the room geometry
 * (room-geometry-v0) and paths around real furniture and walls, for a pet or
 * a character that walks in the room. Draft format room-nav-v0 (not a
 * contract yet). Map frame, metres, the floor plane (x, z).
 *
 * A cell is walkable when the agent's disc around its centre touches no
 * obstacle, no outside cell and no wall. Floor the tracker has not seen is
 * walkable at a higher cost (the sparse map leaves gaps on plain floors),
 * unless `unknown: 'blocked'`.
 */
import { type RoomGeometry } from './room-geometry.ts';
export interface NavOptions {
    /** Agent radius, m. Default 0.15. */
    agentRadiusM?: number;
    /** Unseen floor: walkable at this cost per metre (default 3), or 'blocked'. */
    unknown?: number | 'blocked';
}
export interface NavGrid {
    version: 'room-nav-v0';
    cellM: number;
    x0: number;
    z0: number;
    cols: number;
    rows: number;
    agentRadiusM: number;
    /** Cost per metre of each cell; 0 = not walkable. */
    cost: Float32Array;
}
export declare const BLOCKED = 0;
export declare function buildNavGrid(g: RoomGeometry, o?: NavOptions): NavGrid | null;
/** Can the agent stand at (x, z)? */
export declare function canStand(n: NavGrid, x: number, z: number): boolean;
/** Straight segment between two points crosses only walkable cells (sampled at a quarter cell). */
export declare function lineWalkable(n: NavGrid, a: [number, number], b: [number, number]): boolean;
export interface NavPath {
    /** Waypoints, map (x, z), from the (snapped) start to the (snapped) goal. */
    points: [number, number][];
    lengthM: number;
    /** Share of the path's length over floor the tracker has not seen. */
    unknownShare: number;
}
/**
 * Shortest path (A*, 8-connected, no corner cutting, cost per metre per cell)
 * from `from` to `to`, then shortened by line of sight. Start and goal snap to
 * walkable floor within `snapM` (default 0.5 m). Null when there is no way.
 */
export declare function findPath(n: NavGrid, from: [number, number], to: [number, number], snapM?: number): NavPath | null;
