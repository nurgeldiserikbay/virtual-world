/**
 * Scan coverage and a "where to look next" hint for the first scan of a room.
 *
 * A saved map is found again only from views that resemble the ones it was
 * built from: roughly the same viewing direction and a similar distance to the
 * surfaces (BRIEF descriptors survive about 1.5× change of scale). So coverage
 * is counted over viewing directions (yaw sectors around the vertical) and, in
 * each, over distance to what the camera looked at (near / far).
 *
 * Input is what any session already has: keyframe poses (camFromMap, CV axes,
 * map RH Y-up) and map points. No images. Engine- and project-independent.
 */
import { type Rt, type Vec3 } from './geometry.ts';
export interface ScanCoverageOptions {
    /** Number of yaw sectors (default 8, 45° each). */
    sectors: number;
    /** Views needed before a sector counts as covered (default 2). */
    minViews: number;
    /** Depth (m, median over points in view) from which a view counts as "far" (default 2.2). */
    farM: number;
    /** Depth below which a view counts as "near" (default 1.6). */
    nearM: number;
    /** Points in view needed for a view to count (default 10). */
    minPoints: number;
    /** Half field of view used to decide what a keyframe looked at, as tan (default 0.6 × 0.45). */
    tanX: number;
    tanY: number;
}
export declare const DEFAULT_SCAN_COVERAGE: ScanCoverageOptions;
export interface SectorCoverage {
    /** Centre of the sector: yaw of the viewing direction, degrees; 0 = looking along map −Z, +90 = along +X. */
    yawDeg: number;
    views: number;
    near: boolean;
    far: boolean;
}
export interface ScanCoverage {
    sectors: SectorCoverage[];
    /** 0..1: half for enough views in a sector, quarter each for a near and a far view, averaged over sectors. */
    score: number;
}
export type ScanHintKind = 'turn-left' | 'turn-right' | 'step-back' | 'step-closer' | 'keep-looking' | 'done';
export interface ScanHint {
    kind: ScanHintKind;
    /** Signed turn to the target sector, degrees (+ = right). 0 when no turn is needed. */
    turnDeg: number;
    /** Target sector (index into ScanCoverage.sectors), or −1 when done. */
    sector: number;
}
/** Yaw of a direction in degrees: 0 = −Z, +90 = +X, in (−180, 180]. */
export declare function yawDeg(d: Vec3): number;
export declare function scanCoverage(keyframes: readonly Rt[], points: readonly Vec3[], opts?: Partial<ScanCoverageOptions>): ScanCoverage;
/**
 * What to ask the user next, from the current pose: turn towards the nearest
 * sector that lacks views, or, when the current direction is short of a far
 * (near) view, step back (closer). `done` when every sector is covered.
 */
export declare function scanHint(cov: ScanCoverage, current: Rt, opts?: Partial<ScanCoverageOptions>): ScanHint;
/** Camera position of a keyframe, for overlays (where the user stood). */
export declare const keyframeCenter: (T: Rt) => Vec3;
