/**
 * Room geometry from the tracker's sparse map (DOM-free, game-agnostic).
 *
 * Input: map points (landmark positions in the map frame: right-handed, Y up,
 * metres; with a marker on the floor the floor is near y = 0). Output: what a
 * game needs to place things and move characters:
 *  - floor height (and ceiling when seen),
 *  - walls: vertical planes with their extent,
 *  - obstacles: occupied cells of a floor grid and their boxes (furniture),
 *  - free floor: cells seen as floor, inside the walls, away from obstacles.
 * Sparse VO points are only where the picture has texture: plain walls and
 * floors give few points, so everything here is "what was seen", never a
 * claim about what was not. Confidence fields say how much supports each item.
 *
 * Steps: height histogram for horizontal planes (floor = lowest strong peak),
 * sequential RANSAC of vertical planes on the points between floor and
 * ceiling, the remaining points above the floor binned into a grid and joined
 * into obstacles. Deterministic (seeded RANSAC).
 */
import type { Vec3 } from './geometry.ts';
export interface MapPoint {
    X: Vec3;
    /** Frames the point was seen in; few = less reliable. */
    seen?: number;
}
export interface RoomGeometryOptions {
    /** Known floor height (marker on the floor: 0); refined from the points near it. Null = estimate. */
    floorY?: number | null;
    /** Points seen in fewer frames are ignored. Default 3. */
    minSeen?: number;
    /** Grid cell, m. Default 0.1. */
    cellM?: number;
    /** Plane inlier distance, m. Default 0.03. */
    planeTolM?: number;
    /** A wall needs this much horizontal extent and this many points. Defaults 0.6 m, 15. */
    wallMinSpanM?: number;
    wallMinPoints?: number;
    /** Inliers further apart than this along the line split it; only the longest run can be a wall. Default 0.6 m. */
    wallMaxGapM?: number;
    /** A wall must reach this high above the floor (furniture sides don't). Default 1.0 m. */
    wallMinTopM?: number;
    /** Points lower than this above the floor are floor texture or map noise (the sparse map floor is not flat to ±15 cm far from the marker), not obstacles. Default 0.2 m. */
    obstacleMinH?: number;
    /** Points higher than this above the floor are not obstacles for walking (lamps, shelves above head). Default 1.9 m. */
    obstacleMaxH?: number;
    /** Cells with fewer points are noise. Default 1 (the cluster size filters noise). */
    obstacleCellPoints?: number;
    /** Occupied cells this close join one obstacle (sparse points on furniture), m. Default 0.25. */
    obstacleLinkM?: number;
    /** Floor counts as seen this far from a floor point (sparse points), m. Default 0.3. */
    floorReachM?: number;
    /** Points this close to a wall belong to it (map noise, skirting, pictures), m. Default 0.12. */
    wallBandM?: number;
    /** Obstacles lower than this are dropped (a rug, map noise on the floor), m. Default 0.25. */
    obstacleMinTopM?: number;
    /** Obstacles with fewer points are dropped. Default 8. */
    obstacleMinPoints?: number;
    seed?: number;
}
export interface Wall {
    /** Unit horizontal normal (x, z), pointing into the room (towards the map origin). */
    normal: [number, number];
    /** Plane: normal · (x, z) = d. */
    d: number;
    /** Ends of the seen part of the wall on the floor, map (x, z). */
    from: [number, number];
    to: [number, number];
    /** Heights seen, m (map y). */
    yMin: number;
    yMax: number;
    points: number;
    /** RMS distance of its points to the plane, m. */
    rmsM: number;
}
export interface Obstacle {
    /** Axis-aligned box in the map frame. */
    min: Vec3;
    max: Vec3;
    points: number;
}
export interface FloorGrid {
    cellM: number;
    /** Map (x, z) of the corner of cell (0, 0). */
    x0: number;
    z0: number;
    cols: number;
    rows: number;
    /**
     * Per cell (row-major, row = z): 0 unknown, 1 free floor (floor seen,
     * inside the walls, no obstacle), 2 obstacle, 3 outside the walls.
     */
    cells: Uint8Array;
}
export interface RoomGeometry {
    version: 'room-geometry-v0';
    /** Map points used / given. */
    points: {
        used: number;
        total: number;
    };
    floor: {
        y: number;
        points: number;
    } | null;
    ceiling: {
        y: number;
        points: number;
    } | null;
    walls: Wall[];
    obstacles: Obstacle[];
    grid: FloorGrid | null;
}
export declare const FREE = 1;
export declare const OBSTACLE = 2;
export declare const OUTSIDE = 3;
export declare function buildRoomGeometry(input: readonly MapPoint[], o?: RoomGeometryOptions): RoomGeometry;
/**
 * Is a disc of `radiusM` around map (x, z) clear for putting something down?
 * 'free': all cells under it are seen free floor; 'blocked': it touches an
 * obstacle or a wall; 'unknown': part of it was never seen (plain floor, not
 * looked at yet). Games decide what to do with unknown.
 */
export declare function floorSpot(g: RoomGeometry, x: number, z: number, radiusM: number): 'free' | 'blocked' | 'unknown';
