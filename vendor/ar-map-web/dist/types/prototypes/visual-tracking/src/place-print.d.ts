import { type Gray } from './image.ts';
import { type Rt, type Vec3 } from './geometry.ts';
import type { Intrinsics } from './camera.ts';
export interface PlacePrint {
    version: 'place-print-v0';
    /** Intrinsics of the image the corners are in. */
    K: Intrinsics;
    /** Camera pose in the map frame (CV camera, cam_from_map). */
    camFromMap: Rt;
    /** x, y per corner, pixels. */
    pts: Float32Array;
    /** DESC_WORDS words per corner (brief256). */
    desc: Uint32Array;
}
export interface PrintOptions {
    maxCorners?: number;
    /** Corner grid cell, px. */
    cell?: number;
    /** Pyramid levels and scale between them. Default 4 × 1.25 (up to ~2× distance change). */
    levels?: number;
    scaleStep?: number;
}
/** A print of one camera image whose pose in the map frame is known (e.g. while the marker is seen). */
export declare function makePlacePrint(g: Gray, K: Intrinsics, camFromMap: Rt, o?: PrintOptions): PlacePrint;
export declare const placePrintBytes: (p: PlacePrint) => number;
interface Ray {
    origin: Vec3;
    dir: Vec3;
}
/** Where one spot is from its live rays; null when too parallel, behind a camera or inconsistent. */
export declare function triangulateRays(rays: Ray[], minParallax?: number, maxErr?: number, maxDist?: number): Vec3 | null;
/** Ry(yaw)·v, about the map's +Y (up). */
export declare const turnY: (yaw: number, v: Vec3) => Vec3;
/** world = Ry(yaw)·map + t. */
export interface MapInWorld {
    yaw: number;
    t: Vec3;
}
export interface SpotMatch {
    /** Where the spot is in the live world. */
    world: Vec3;
    /** Direction from the print's camera to it, map frame (unit). */
    dir: Vec3;
}
/**
 * The map's place in the world from spots seen by one print camera (centre
 * `c` in the map frame). For a turn ψ the print camera's centre in the world,
 * p = Ry(ψ)·c + t, is the point closest to the lines through each spot along
 * Ry(ψ)·dir — a small linear problem. Turns on a grid, pairs of spots by
 * RANSAC, then refinement (same scheme as the game's solveRoot).
 */
export declare function solveMapInWorld(c: Vec3, matches: SpotMatch[], o?: {
    inlierAngle?: number;
    seed?: number;
    pairs?: number;
}): (MapInWorld & {
    inliers: number;
    errRad: number;
}) | null;
export interface PrintFix extends MapInWorld {
    print: number;
    inliers: number;
    spots: number;
    errRad: number;
}
export interface PrintRelocOptions {
    /** Spots needed for an answer. Default 10. */
    minSpots?: number;
    /** Least angle between live rays to one spot, radians. Default 0.07 (~4°). */
    minParallax?: number;
    /** Live rays kept per spot. Default 8. */
    maxRays?: number;
    liveCorners?: number;
}
/**
 * Feeds live frames (image + camera pose in the live world, metric, +Y up);
 * returns where the map is in that world once a print is found.
 */
export declare class PrintRelocalizer {
    private readonly prints;
    private frames;
    private readonly o;
    constructor(prints: readonly PlacePrint[], o?: PrintRelocOptions);
    addFrame(g: Gray, K: Intrinsics, camFromWorld: Rt): {
        spots: number;
        fix: PrintFix | null;
    };
}
/** cam_from_map of a live frame once the map is placed in the world (cam_from_world ∘ world_from_map). */
export declare function camFromMapVia(fix: MapInWorld, camFromWorld: Rt): Rt;
export {};
