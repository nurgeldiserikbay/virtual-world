/**
 * Minimal rigid-transform math for the P0-02 prototype.
 *
 * EXPERIMENTAL CONVENTIONS (isolated here until P0-01 is approved by review):
 *  - Units: metres, radians internally (degrees only in UI/records).
 *  - All frames are right-handed with +Y up (gravity-aligned), as WebXR
 *    `local-floor` and three.js. This is NOT ENU (ENU is +Z up). Conversion to
 *    ENU/geo frames is out of scope for a single unreferenced room.
 *  - Quaternions are [x, y, z, w] (same order as WebXR DOMPointReadOnly and
 *    docs/anchor-format.md), unit length, Hamilton product, active rotation:
 *    v' = q v q*.
 *  - A Pose {t, q} maps child coordinates into parent coordinates:
 *    p_parent = q · p_child + t. Naming: `sessionFromRoom` maps room → session.
 *
 * Room frame (method "reference-points-2pt"):
 *  - origin = floor mark R1 (as hit-tested on the floor);
 *  - +X = horizontal projection of the direction R1 → R2;
 *  - +Y = up (gravity from the platform tracker);
 *  - +Z = X × Y.
 */
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export interface Pose {
    t: Vec3;
    q: Quat;
}
export declare const IDENTITY: Pose;
export declare const add: (a: Vec3, b: Vec3) => Vec3;
export declare const sub: (a: Vec3, b: Vec3) => Vec3;
export declare const scale: (a: Vec3, s: number) => Vec3;
export declare const dot: (a: Vec3, b: Vec3) => number;
export declare const cross: (a: Vec3, b: Vec3) => Vec3;
export declare const norm: (a: Vec3) => number;
export declare const horizontalNorm: (a: Vec3) => number;
export declare function qNormalize(q: Quat): Quat;
export declare function qMul(a: Quat, b: Quat): Quat;
export declare const qConj: (q: Quat) => Quat;
export declare function qRotate(q: Quat, v: Vec3): Vec3;
/** Rotation by `angle` radians about +Y (counter-clockwise looking down from +Y). */
export declare function qFromYaw(angle: number): Quat;
/**
 * Yaw (rotation about +Y) of a quaternion, radians in (-π, π].
 * Defined as the heading of the rotated +X axis projected onto the XZ plane.
 */
export declare function yawOf(q: Quat): number;
/** Smallest signed difference a − b of two angles, radians in (-π, π]. */
export declare function angleDiff(a: number, b: number): number;
export declare function apply(p: Pose, v: Vec3): Vec3;
/** (a ∘ b): first b, then a. If a = parentFromMid and b = midFromChild, result = parentFromChild. */
export declare function compose(a: Pose, b: Pose): Pose;
export declare function invert(p: Pose): Pose;
export declare const MIN_BASELINE_M = 0.5;
export declare const MAX_HEIGHT_DIFF_M = 0.1;
export declare class FrameError extends Error {
    readonly code: 'baseline-too-short' | 'marks-not-level' | 'marker-not-flat';
    constructor(code: 'baseline-too-short' | 'marks-not-level' | 'marker-not-flat', message: string);
}
/**
 * Build the room frame from two floor marks given in session coordinates.
 * Returns sessionFromRoom. Throws FrameError for degenerate input:
 *  - horizontal distance R1–R2 below MIN_BASELINE_M (yaw would be too noisy);
 *  - height difference above MAX_HEIGHT_DIFF_M (marks are not both on the floor).
 */
export declare function frameFromTwoFloorPoints(r1: Vec3, r2: Vec3): Pose;
/**
 * First-order prediction of the horizontal RMS error that frame re-registration
 * adds to a point at room coordinates (x, z), when each mark is aimed at with
 * isotropic horizontal noise `sigmaTap` per axis (n1 at R1, n2 at R2) and the
 * marks are `baseline` = L metres apart along room +X.
 *
 * Origin error is n1; yaw error is δθ ≈ −(n2z − n1z)/L. Rotating (x, z) by δθ
 * adds (δθ·z, −δθ·x). Because n1 enters both terms, they are correlated:
 *
 *   e_x = n1x + (z/L)·n1z − (z/L)·n2z
 *   e_z = (1 − x/L)·n1z + (x/L)·n2z
 *   E|e|² = σ² · [1 + 2z²/L² + (1 − x/L)² + x²/L²]
 *
 * Points between the marks (0 ≤ x ≤ L, z ≈ 0) are best constrained; error
 * grows linearly with distance perpendicular to the baseline. Does not include
 * tracker drift or the error of the anchor-creation tap. Verified against a
 * Monte Carlo simulation in test/math.test.ts. Used to sanity-check measured
 * results and to choose mark placement (long baseline, targets near it).
 */
export declare function predictedReRegistrationRms(sigmaTap: number, baseline: number, x: number, z: number): number;
export declare function poseIsFinite(p: Pose): boolean;
/** Row-major 3×3 rotation matrix → unit quaternion [x, y, z, w] (Shepperd's method). */
export declare function quatFromMatrix(m: readonly number[]): Quat;
/**
 * Gravity-aligned frame with the given origin and heading: +X = horizontal
 * projection of `heading`, +Y up. Same construction as the two-point frame.
 */
export declare function frameFromOriginAndHeading(origin: Vec3, heading: Vec3): Pose;
