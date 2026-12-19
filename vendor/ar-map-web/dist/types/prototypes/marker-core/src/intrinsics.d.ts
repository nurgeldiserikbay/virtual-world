/**
 * Camera intrinsics for a plain camera (getUserMedia), where no projection
 * matrix is available.
 *
 * Model: square pixels, zero skew, principal point at the image centre; only
 * the focal length f (pixels) is unknown. Each marker detection gives a
 * homography H ~ K [r1 r2 t] from the marker plane to centred pixel
 * coordinates; orthonormality of r1, r2 gives two equations linear in
 * w = 1/f² (Zhang 2000, restricted to one unknown):
 *   (h11 h12 + h21 h22) w = −h31 h32
 *   (h11² + h21² − h12² − h22²) w = h32² − h31²
 * Least squares over many frames. A fronto-parallel view carries no
 * information (both sides ≈ 0), so the estimate needs tilted views; until
 * enough tilt is seen the prior (typical phone main camera FOV) is used.
 *
 * Limitation: the principal-point and square-pixel assumptions are not
 * checked; a stream that is cropped off-centre by the browser would bias f.
 */
import { type Intrinsics, type Pt } from './pose.ts';
/** Typical horizontal FOV of a phone main camera in a 4:3 stream (≈ 26 mm equiv. lens). Hypothesis, not measured. */
export declare const PRIOR_HFOV_DEG = 65;
export declare function intrinsicsFromHfov(width: number, height: number, hfovDeg?: number): Intrinsics;
/**
 * Prior intrinsics when nothing is known about the camera. PRIOR_HFOV_DEG is the FOV across the LONG
 * side of the sensor (a landscape 4:3 stream). A portrait stream (height > width, e.g. 960×1280 from a
 * phone held upright) has the narrow side horizontal: applying 65° to its width would make f ~34 % too
 * short. The 2026-12-18 portrait runs on A51 / Note 13 Pro fell back to exactly that.
 */
export declare function priorIntrinsics(width: number, height: number): Intrinsics;
/** Horizontal FOV, degrees, of intrinsics. */
export declare const hfovDeg: (K: Intrinsics) => number;
export interface FocalEstimate {
    /** Focal length as a fraction of the image width (resolution-independent). */
    fOverWidth: number;
    /** Frames that contributed. */
    frames: number;
    /** Information gathered (Σ A²) relative to the minimum needed; ≥ 1 means the estimate replaced the prior. */
    information: number;
    /** Rough 1-σ relative uncertainty of f from the residuals, or null while on the prior. */
    relSigma: number | null;
    fromPrior: boolean;
}
/** Equations contributed by one detection, normalised by the image width. */
export declare function focalEquations(cornersPx: readonly Pt[], width: number, height: number, sizeM?: number): {
    A: number[];
    b: number[];
};
/**
 * Running least-squares estimate of f/width from marker detections.
 * `minInformation` is Σ A² needed before the data replaces the prior; the
 * default corresponds to ~10 frames tilted ~35° (see test/intrinsics.test.ts).
 */
export declare class FocalEstimator {
    readonly priorHfovDeg: number;
    readonly minInformation: number;
    private sAA;
    private sAb;
    private sbb;
    private n;
    constructor(priorHfovDeg?: number, minInformation?: number);
    add(cornersPx: readonly Pt[], width: number, height: number): void;
    estimate(): FocalEstimate;
    intrinsics(width: number, height: number): Intrinsics;
    reset(): void;
}
