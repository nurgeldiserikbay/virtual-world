/**
 * Pyramidal Lucas–Kanade point tracking (inverse compositional, translation +
 * brightness offset), with a forward–backward consistency check.
 *
 * The brightness offset absorbs the auto-exposure steps of phone cameras.
 * The template gradient is computed once per point per level, so each
 * iteration is one bilinear sample per window pixel.
 */
import type { Gray } from './image.ts';
export interface KltOptions {
    /** Window half size (window = 2r+1). */
    radius?: number;
    iterations?: number;
    /** Max mean |residual| after convergence, grey levels. */
    maxResidual?: number;
    /** Max forward–backward disagreement, pixels (level 0). Infinity disables the check. */
    maxFbPx?: number;
    /** Minimum template gradient energy (per pixel, grey²) to attempt tracking. */
    minEigen?: number;
}
export interface KltResult {
    x: number;
    y: number;
    ok: boolean;
    residual: number;
}
/**
 * Track one point from `prev` to `next` pyramids (level 0 first). `guess` is
 * the initial position in `next` (e.g. predicted by the motion model).
 */
export declare function trackPoint(prev: readonly Gray[], next: readonly Gray[], px: number, py: number, gx: number, gy: number, o?: KltOptions, scratch?: Float64Array): KltResult;
export interface TrackedPoint {
    x: number;
    y: number;
    ok: boolean;
    residual: number;
    fb: number;
}
/** Track many points with an optional forward–backward check. */
export declare function trackPoints(prev: readonly Gray[], next: readonly Gray[], pts: readonly {
    x: number;
    y: number;
}[], guesses: readonly ({
    x: number;
    y: number;
} | null)[] | null, o?: KltOptions): TrackedPoint[];
/**
 * Drift-free refinement against the track's ORIGINAL patch: inverse
 * compositional alignment with an affine warp + brightness offset (Baker &
 * Matthews 2004; Shi & Tomasi 1994 "monitoring"). Frame-to-frame KLT gives
 * the coarse position; this step removes its accumulated drift (about
 * 0.1 px/frame on perspective-deformed texture in the synthetic tests), which
 * otherwise bends the map. Template, steepest-descent images and the inverse
 * Hessian are computed once, at the birth of the track.
 */
export declare class AffineTemplate {
    readonly r: number;
    private readonly T;
    private readonly SD;
    private readonly Hinv;
    /** Current warp: x' = A·(i, j) + c. A row-major [a, b, c, d] meaning [[a, b], [c, d]]. */
    A: [number, number, number, number];
    bias: number;
    readonly ok: boolean;
    constructor(g: Gray, x: number, y: number, r?: number);
    /**
     * Align to image `g` starting from position (x, y) with the current A.
     * Returns the refined position or null if it does not converge / the patch changed too much.
     */
    align(g: Gray, x: number, y: number, maxResidual?: number, iterations?: number): {
        x: number;
        y: number;
        residual: number;
    } | null;
}
