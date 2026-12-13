/**
 * Printed-marker relocalization: pose of a square fiducial on the floor from
 * its four image corners, and a gravity-aligned room frame derived from it.
 * Pure math, no WebXR types, unit-tested with synthetic projections.
 *
 * Marker frame (as printed, looking at the paper): origin at the centre,
 * +X to the right, +Y up the page, +Z out of the paper. Corners are given in
 * the order the detector returns them: top-left, top-right, bottom-right,
 * bottom-left of the printed marker.
 *
 * Camera frames:
 *  - "CV" camera: x right, y down, z forward (pinhole model, pixels).
 *  - WebXR view space: x right, y up, looking along −z.
 *  cameraXR = Rx(180°) · cameraCV.
 */
import { type Pose, type Vec3 } from './math.ts';
export interface Intrinsics {
    fx: number;
    fy: number;
    cx: number;
    cy: number;
    width: number;
    height: number;
}
export interface Pt {
    x: number;
    y: number;
}
/**
 * Pinhole intrinsics of an image of size width×height that is aligned with a
 * WebXR view whose projection matrix is `p` (column-major, as XRView.projectionMatrix).
 * Image rows go top → bottom.
 */
export declare function intrinsicsFromProjection(p: ArrayLike<number>, width: number, height: number): Intrinsics;
/** Marker corners in the marker frame, detector order (TL, TR, BR, BL). */
export declare function markerCorners(sizeM: number): Vec3[];
/** Project a point given in the CV camera frame to pixels. */
export declare function projectCv(K: Intrinsics, p: Vec3): Pt;
/** Homography (row-major 3×3, h22 = 1) mapping 4 source points to 4 destination points. */
export declare function homography4(src: readonly Pt[], dst: readonly Pt[]): number[];
export interface MarkerPose {
    /** cameraXR ← marker. */
    cameraFromMarker: Pose;
    /** RMS reprojection error of the 4 corners, pixels. */
    reprojRmsPx: number;
}
/**
 * Planar pose from a homography (Zhang's decomposition), refined to the nearest
 * rotation by Gram–Schmidt on the first two columns. Adequate for a single
 * square marker seen at moderate obliquity; outliers are rejected downstream.
 */
export declare function markerPoseFromCorners(K: Intrinsics, cornersPx: readonly Pt[], sizeM: number): MarkerPose;
export declare const MAX_MARKER_TILT_DEG = 20;
/**
 * Gravity-aligned frame of a marker lying on the floor: origin at the marker
 * centre, +X = horizontal projection of the marker's +X, +Y up.
 * Throws FrameError if the marker normal is more than `maxTiltDeg` from vertical
 * (not on the floor, or a bad pose).
 */
export declare function flatMarkerFrame(sessionFromMarker: Pose, maxTiltDeg?: number): Pose;
export interface FlatEstimate {
    frame: Pose;
    /** Horizontal spread (RMS) of the accepted origins, metres. */
    spreadM: number;
    /** Spread of the accepted yaws, degrees. */
    spreadYawDeg: number;
    used: number;
}
/**
 * Collects per-frame flat marker frames and returns a robust average once
 * `needed` estimates agree with their median within the given tolerances.
 * Averaging over frames reduces corner-detection noise; the median gate
 * rejects occasional bad detections (blur, partial occlusion).
 */
export declare class MarkerAccumulator {
    readonly needed: number;
    readonly tolM: number;
    readonly tolYawDeg: number;
    readonly window: number;
    private samples;
    constructor(needed?: number, tolM?: number, tolYawDeg?: number, window?: number);
    push(flat: Pose): FlatEstimate | null;
    reset(): void;
}
export interface FlatFromRays {
    /** Gravity-aligned marker frame in session coordinates (origin = marker centre on the floor). */
    frame: Pose;
    /** Height of the marker plane below the camera, metres. */
    dropM: number;
    /** RMS misfit of the 4 corners to a perfect square of the given size, metres. */
    residualM: number;
}
/** Max RMS corner misfit, as a fraction of the marker size, before a detection is rejected as not lying flat. */
export declare const MAX_SQUARE_RESIDUAL = 0.08;
/**
 * Floor-marker frame from the 4 corner rays, using gravity from the tracker
 * instead of the marker's own (ill-conditioned) tilt:
 *  1. cast the corner rays onto a horizontal plane 1 m below the camera;
 *  2. the mean side length there gives the true drop: drop = size / side₁;
 *  3. a 2D Procrustes fit of the known square gives origin and yaw.
 * A small marker's tilt from a single homography is ambiguous (tens of degrees
 * with sub-pixel noise), but its position and heading on a known-horizontal
 * plane are well conditioned. A marker that is not flat shows up as a large
 * residual and is rejected.
 */
export declare function flatFrameFromCorners(sessionFromView: Pose, K: Intrinsics, cornersPx: readonly Pt[], sizeM: number): FlatFromRays;
