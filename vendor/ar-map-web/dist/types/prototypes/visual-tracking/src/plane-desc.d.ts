/**
 * Plane-rectified descriptors: a landmark that lies on a locally flat surface
 * (wall, facade, floor, paving) gets, besides its ordinary rotated BRIEF, a
 * descriptor sampled on the surface itself, in metric units and with a fixed
 * in-plane orientation (horizontal axis of the surface, or world X on a floor).
 * Seen later from another side or angle, the same pattern is projected
 * through the predicted pose and sampled again: the bits agree where the
 * ordinary descriptor, measured in image pixels, does not (opposite direction
 * on a street, 45° to a wall, twice the distance).
 *
 * The surface normal comes from neighbouring map points (PCA); points without
 * a clear plane keep only the ordinary descriptor.
 */
import type { Intrinsics } from './camera.ts';
import { type Rt, type Vec3 } from './geometry.ts';
export interface PlaneFrame {
    /** In-plane axes (unit), u horizontal where possible; normal = u × v. */
    u: Vec3;
    v: Vec3;
    n: Vec3;
    /** Metres per pattern unit. */
    s: number;
}
/**
 * Normal of the surface around X from map points within `radiusM`: smallest
 * principal axis, accepted when the points are clearly planar (λmin below
 * `flatness` × λmid) and spread in two directions. Null otherwise.
 */
export declare function surfaceNormal(X: Vec3, points: Iterable<Vec3> | Float64Array, radiusM: number, minPoints?: number, flatness?: number): Vec3 | null;
/** In-plane axes: u horizontal (up × n) on walls, world +X projected on floors and ceilings. */
export declare function planeFrame(n: Vec3, s: number): PlaneFrame;
/**
 * Local affine of plane → image at X for camera cam_from_world T: pattern
 * offset (a, b) ↦ pixel offset. Null when the surface is seen too obliquely
 * (|cos| between its normal and the viewing ray below `minCos`) or behind.
 */
export declare function planeAffine(K: Intrinsics, T: Rt, X: Vec3, f: PlaneFrame, minCos?: number): number[] | null;
