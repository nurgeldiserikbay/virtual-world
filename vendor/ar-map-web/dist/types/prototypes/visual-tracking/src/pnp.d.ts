/**
 * Camera pose from 3D–2D correspondences.
 *  - p3p(): Grunert's minimal solver (Haralick et al. 1994), up to 4 solutions.
 *    Works for planar scenes (a floor), unlike linear DLT.
 *  - ransacPnP(): P3P in RANSAC with a 4th-point check, for relocalization
 *    when there is no motion prior.
 *  - refinePose(): Gauss–Newton with Huber weights from an initial guess, with
 *    a conditioning measure so ill-posed solutions can be rejected.
 */
import { type Intrinsics, type Px } from './camera.ts';
import { type Rt, type Vec3 } from './geometry.ts';
export interface Corr {
    X: Vec3;
    p: Px;
    /** Relative weight (default 1). */
    w?: number;
}
/** Real roots of a polynomial given by coefficients, highest degree first (degree ≤ 4 is the use here). */
export declare function realRoots(coeffs: readonly number[]): number[];
/**
 * Grunert's P3P. `f` are unit bearings in the CV camera frame, `P` world points.
 * Returns all real cam_from_world solutions (0–4).
 */
export declare function p3p(f: readonly [Vec3, Vec3, Vec3], P: readonly [Vec3, Vec3, Vec3]): Rt[];
export interface RefineOptions {
    iterations?: number;
    /** Huber threshold, pixels. */
    huberPx?: number;
    /** Final inlier threshold, pixels. */
    inlierPx?: number;
}
export interface RefineResult {
    T: Rt;
    inliers: boolean[];
    nInliers: number;
    /** RMS reprojection error of the inliers, pixels. */
    rmsPx: number;
    /** Gauss–Newton information matrix J^T W J (6×6 row-major, [ω, v] in the camera frame). */
    H: Float64Array;
    /**
     * Smallest eigenvalue of the information matrix normalised per inlier, with
     * the rotation block in rad and translation in m scaled by the median depth:
     * a scale-free conditioning measure (0 = unobservable direction).
     */
    conditioning: number;
    /**
     * Predicted 1-σ error of the worst-determined pose direction for 1 px image
     * noise, relative (rad, or fraction of the median depth). Multiply by the
     * assumed pixel noise. Uncalibrated: a first-order estimate, not a covariance.
     */
    relStd1px: number;
}
/** Robust Gauss–Newton pose refinement (left perturbation x_c ← Exp(ω)·x_c + v). */
export declare function refinePose(K: Intrinsics, corrs: readonly Corr[], init: Rt, o?: RefineOptions): RefineResult;
export interface RansacOptions {
    thresholdPx?: number;
    maxIterations?: number;
    confidence?: number;
    minInliers?: number;
    rng?: () => number;
}
/** Prior-free robust pose: P3P + RANSAC, then refinePose on the inliers. */
export declare function ransacPnP(K: Intrinsics, corrs: readonly Corr[], o?: RansacOptions): RefineResult | null;
