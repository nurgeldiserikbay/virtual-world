/**
 * Local bundle adjustment over a small window of keyframes, with optional
 * gyroscope constraints on the relative rotation of consecutive keyframes.
 *
 * Unknowns: cam_from_map poses (6 DoF, left perturbation T ← exp(δ)·T, δ =
 * [ω, v]) and map points (3 DoF). Fixed poses and fixed points only
 * constrain the others (gauge and metric scale come from them: the oldest
 * keyframes of the window and the points made with the marker in view).
 *
 * Cost: Σ ρ(‖π(T_i X_j) − u_ij‖² / σ_px²) + Σ ‖log(ΔR_ij · R_i · R_jᵀ)‖² / σ_ij²
 * where ΔR_ij = R_j R_iᵀ is the camera rotation from i to j measured by the
 * gyroscope (ρ = Huber). Gauss–Newton with Levenberg damping; the points are
 * eliminated per point (3×3 blocks, Schur complement), the reduced pose
 * system is dense (6·n_free ≤ ~60 unknowns).
 *
 * Small and DOM-free: the same code is the reference for a C++/WASM port, if
 * profiling on the phones shows that the window is too slow in JS.
 */
import { type Mat3, type Rt, type Vec3 } from './geometry.ts';
import type { Intrinsics } from './camera.ts';
export interface BaObservation {
    pose: number;
    point: number;
    x: number;
    y: number;
}
export interface BaRotationPrior {
    /** Poses i → j; rel = R_j · R_iᵀ (cam_from_map rotations), 1σ in rad. */
    i: number;
    j: number;
    rel: Mat3;
    sigma: number;
}
export interface BaPlanePrior {
    /** Point index; residual n·X + d (metres), 1σ in metres. Only free points are affected. */
    point: number;
    n: Vec3;
    d: number;
    sigma: number;
}
export interface BaProblem {
    K: Intrinsics;
    poses: Rt[];
    poseFixed: boolean[];
    points: Vec3[];
    pointFixed: boolean[];
    obs: BaObservation[];
    rotPriors: BaRotationPrior[];
    /** Soft plane constraints on points (e.g. floor points at y = 0, which holds the metric scale). */
    planePriors?: BaPlanePrior[];
    /** 1σ of a corner position, px; Huber threshold in px. */
    sigmaPx: number;
    huberPx: number;
    iterations?: number;
}
export interface BaResult {
    poses: Rt[];
    points: Vec3[];
    /** Cost before / after (normalised). */
    cost0: number;
    cost: number;
    iterations: number;
    /** Observations with a final error above 3·huber (outliers). */
    outliers: number;
}
export declare function localBundleAdjust(p: BaProblem): BaResult;
