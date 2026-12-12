import type { Intrinsics, Px } from './camera.ts';
import { type Gray } from './image.ts';
import { type Rt, type Vec3 } from './geometry.ts';
import { type Corr, type RefineResult } from './pnp.ts';
/** Corners in the map frame, detector order (TL, TR, BR, BL of the printed marker). */
export declare function markerCornersInMap(sizeM: number): Vec3[];
export interface MarkerPose {
    /** cam_from_map (CV axes). */
    T: Rt;
    rmsPx: number;
    /** Mean side length, pixels. */
    sidePx: number;
    corrs: Corr[];
    refine: RefineResult;
}
export declare const meanSidePx: (c: readonly Px[]) => number;
export declare function markerCorrs(corners: readonly Px[], sizeM: number, weight?: number): Corr[];
/** Metric camera pose from the four marker corners; null when degenerate. */
export declare function markerPose(K: Intrinsics, corners: readonly Px[], sizeM: number): MarkerPose | null;
/**
 * Sub-pixel marker corners. js-aruco2 returns integer corners (±0.5 px), which
 * at 30–60 px marker sides is a 1–3 % range error. Refine: along each side,
 * find the black→white edge across the side (parabolic peak of the intensity
 * derivative), fit a line (total least squares), intersect adjacent lines.
 * Returns null when the edges are not found (blur, occlusion): the caller
 * then keeps the integer corners or drops the detection.
 */
export declare function refineMarkerCorners(g: Gray, corners: readonly Px[]): Px[] | null;
