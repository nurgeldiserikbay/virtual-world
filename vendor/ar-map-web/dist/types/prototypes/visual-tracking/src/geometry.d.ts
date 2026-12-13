/**
 * Small dense linear algebra and rigid-body geometry for the tracker.
 * Dependency-free on purpose: every routine here has a direct C++ counterpart
 * for the future portable core (ADR adr-core-and-tracking.md), and is covered
 * by test/geometry.test.ts.
 *
 * Conventions (spatial-frames-v1):
 *  - Map frame M: right-handed, metres, +Y up when the marker lies on the floor
 *    (see marker.ts for how it is attached to the printed marker).
 *  - Camera "CV" frame: +X right, +Y down, +Z forward (pinhole, pixels).
 *    Graphics camera (+X right, +Y up, −Z forward) = CV · diag(1, −1, −1).
 *  - Rt is cam_from_world: x_cam = R · x_world + t, R row-major 3×3.
 *  - Pose (public output) is {t, q} parent_from_child, q = [x, y, z, w].
 */
import { type Pose, type Quat, type Vec3 } from '../../marker-core/src/math.ts';
export type { Pose, Quat, Vec3 };
export type Mat3 = number[];
export interface Rt {
    R: Mat3;
    t: Vec3;
}
export declare const I3: Mat3;
export declare const vadd: (a: Vec3, b: Vec3) => Vec3;
export declare const vsub: (a: Vec3, b: Vec3) => Vec3;
export declare const vscale: (a: Vec3, s: number) => Vec3;
export declare const vdot: (a: Vec3, b: Vec3) => number;
export declare const vcross: (a: Vec3, b: Vec3) => Vec3;
export declare const vnorm: (a: Vec3) => number;
export declare const vunit: (a: Vec3) => Vec3;
export declare function mmul(A: Mat3, B: Mat3): Mat3;
export declare const mvec: (A: Mat3, v: Vec3) => Vec3;
export declare const mT: (A: Mat3) => Mat3;
export declare const mdet: (A: Mat3) => number;
/** Rodrigues: rotation matrix of the rotation vector w (axis · angle). */
export declare function expSO3(w: Vec3): Mat3;
/** Rotation vector of a rotation matrix (inverse of expSO3), robust near 0 and π. */
export declare function logSO3(R: Mat3): Vec3;
/** Angle of a rotation matrix, radians. */
export declare const rotAngle: (R: Mat3) => number;
/** Re-orthonormalise a nearly orthonormal matrix (Gram–Schmidt on rows). */
export declare function orthonormalize(R: Mat3): Mat3;
export declare const rtApply: (T: Rt, x: Vec3) => Vec3;
export declare const rtCompose: (A: Rt, B: Rt) => Rt;
export declare function rtInverse(T: Rt): Rt;
export declare const rtCopy: (T: Rt) => Rt;
export declare const rtIdentity: () => Rt;
/** Camera centre in world coordinates of a cam_from_world transform. */
export declare const cameraCenter: (T: Rt) => Vec3;
/** Translation (m) and rotation (rad) difference of two cam_from_world transforms, measured on camera centres. */
export declare function rtDistance(A: Rt, B: Rt): {
    dt: number;
    dr: number;
};
export declare function matFromQuat(q: Quat): Mat3;
export declare const poseFromRt: (T: Rt) => Pose;
export declare const rtFromPose: (p: Pose) => Rt;
/** Public pose map_from_cameraGL (graphics camera axes) of an internal cam_from_world (CV) transform. */
export declare function mapFromCameraGL(camFromWorld: Rt): Pose;
/** Inverse of mapFromCameraGL. */
export declare function camFromWorldOfGL(p: Pose): Rt;
/**
 * Interpolate between two transforms: s = 0 → A, s = 1 → B (geodesic on the
 * rotation, linear on the camera centre).
 */
export declare function rtInterpolate(A: Rt, B: Rt, s: number): Rt;
/**
 * Constant-velocity prediction: extrapolate the motion prev → last by the
 * ratio `alpha` = dt_next / dt_last (cam_from_world transforms).
 */
export declare function rtExtrapolate(prev: Rt, last: Rt, alpha: number): Rt;
/** Solve A x = b for symmetric positive definite A (n×n row-major) by Cholesky. Returns null if not PD. */
export declare function solveSPD(A: ArrayLike<number>, b: ArrayLike<number>, n: number): Float64Array | null;
/**
 * Eigen-decomposition of a symmetric n×n matrix by cyclic Jacobi rotations.
 * Returns eigenvalues ascending and the matching eigenvectors as rows.
 */
export declare function symEigen(Ain: ArrayLike<number>, n: number): {
    values: number[];
    vectors: number[][];
};
/**
 * Rigid transform (R, t) minimising Σ|R a_i + t − b_i|² (Horn's quaternion
 * method). Needs ≥ 3 non-collinear points. Returns b_from_a.
 */
export declare function absoluteOrientation(a: readonly Vec3[], b: readonly Vec3[]): Rt;
