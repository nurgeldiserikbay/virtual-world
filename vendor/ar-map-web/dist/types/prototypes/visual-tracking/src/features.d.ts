/**
 * Corner detection for KLT tracking: Shi–Tomasi minimum-eigenvalue score of
 * the 2×2 gradient structure tensor over a (2r+1)² window, computed with
 * integral images (O(1) per pixel), then one best corner per grid cell
 * (bucketing keeps features spread over the image, which conditions PnP).
 */
import type { Gray } from './image.ts';
export interface Corner {
    x: number;
    y: number;
    score: number;
}
export interface DetectOptions {
    /** Grid cell size, pixels. */
    cell?: number;
    /** Window half size for the structure tensor. */
    radius?: number;
    /**
     * Minimum Shi–Tomasi score per window pixel (grey levels²). The default 60
     * ≈ an RMS gradient of ~8 grey levels in the weaker direction: rejects flat
     * walls and sensor noise (σ ≈ 2 gives ≈ 4).
     */
    minScore?: number;
    /** Border kept free, pixels. */
    border?: number;
    /** Cells already covered (row-major over the grid); covered cells are skipped. */
    occupied?: Uint8Array | null;
    /** Max corners returned (best first). */
    max?: number;
}
export interface ScoreMap {
    w: number;
    h: number;
    s: Float32Array;
}
/** Shi–Tomasi score map (per-pixel-normalised minimum eigenvalue). */
export declare function shiTomasi(g: Gray, radius?: number, out?: ScoreMap): ScoreMap;
export declare const gridSize: (w: number, h: number, cell: number) => {
    cols: number;
    rows: number;
};
/** Best corner per free grid cell, local maximum in a 3×3 neighbourhood, sorted by score. */
export declare function detectCorners(g: Gray, o?: DetectOptions, scores?: ScoreMap): Corner[];
/** Occupancy grid of cells that already hold a point. */
export declare function occupancy(w: number, h: number, cell: number, pts: Iterable<{
    x: number;
    y: number;
}>): Uint8Array;
/** Fraction of grid cells with a usable corner: a cheap texture measure reported to the UI. */
export declare function textureCoverage(g: Gray, cell?: number, minScore?: number, scores?: ScoreMap): number;
