/**
 * Two-view triangulation with known metric camera poses. Metric scale comes
 * from the poses (marker-anchored or tracked from marker-anchored landmarks),
 * never from an essential matrix (ADR P0-07 §2).
 */
import { type Intrinsics, type Px } from './camera.ts';
import { type Rt, type Vec3 } from './geometry.ts';
export interface Triangulated {
    X: Vec3;
    /** Angle between the two viewing rays at the point, degrees. */
    parallaxDeg: number;
    /** Max reprojection error over both views, pixels. */
    reprojPx: number;
    /** Depth in the second view, metres. */
    depth: number;
}
/** Linear (DLT) two-view triangulation; null if behind a camera or degenerate. */
export declare function triangulate(K: Intrinsics, A: Rt, pa: Px, B: Rt, pb: Px): Triangulated | null;
/** Parallax (degrees) between the rays of the same pixel track seen from two poses, without triangulating. */
export declare function rayParallaxDeg(K: Intrinsics, A: Rt, pa: Px, B: Rt, pb: Px): number;
