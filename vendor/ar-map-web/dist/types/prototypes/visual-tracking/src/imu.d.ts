/**
 * IMU (gyroscope + accelerometer) for the P0-07 tracker: axes, buffering,
 * camera ↔ IMU time offset and gyroscope bias estimation.
 *
 * DOM-free (runs in the worker, in Node and in the future C++ core).
 *
 * Device frame D (W3C DeviceMotion / Generic Sensor API, Android sensor
 * coordinates): +X right, +Y towards the top of the screen, +Z out of the
 * screen towards the user, in the device's NATURAL orientation (portrait on a
 * phone). The rear camera looks along −Z.
 *
 * Accelerometer = specific force INCLUDING gravity (a phone lying face up
 * reads ≈ (0, 0, +9.81)): f = R_dw · (a_w − g_w).
 *
 * Time: every timestamp here is in ms of the page's monotonic clock
 * (performance.now()). Sensor timestamps are when the browser stamped the
 * reading, not exactly when the sensor measured it, and camera frame times are
 * when the frame reached the page: the two streams are offset by an unknown,
 * device-dependent amount (tens of ms). `TimeOffsetEstimator` measures it by
 * aligning gyroscope rotation with the rotation found by the camera.
 */
import { type Mat3, type Rt, type Vec3 } from './geometry.ts';
export interface ImuSample {
    /** Monotonic time of the reading (sensor timestamp where available), ms. */
    tMs: number;
    /** Angular velocity, rad/s, device frame. */
    gyro: Vec3;
    /** Specific force including gravity, m/s², device frame. */
    accel: Vec3;
}
export declare const GRAVITY = 9.80665;
/**
 * Rotation camera(CV) ← device of the rear camera for a screen rotated by
 * `screenAngleDeg` (screen.orientation.angle: 0 portrait, 90 landscape with
 * the top of the phone to the left, 270 to the right). The video the page
 * gets is already rotated to the screen, so image +X is screen-right.
 */
export declare function cameraFromDevice(screenAngleDeg?: number): Mat3;
/** Time-ordered sample buffer, bounded by age. */
export declare class ImuBuffer {
    readonly keepMs: number;
    private s;
    constructor(keepMs?: number);
    /** Out-of-order or duplicate samples are dropped (counted). */
    dropped: number;
    push(x: ImuSample): void;
    get length(): number;
    get last(): ImuSample | undefined;
    get samples(): readonly ImuSample[];
    /** Samples with t0 < tMs ≤ t1. */
    range(t0: number, t1: number): ImuSample[];
    /** Mean sample rate over the buffer, Hz. */
    rateHz(): number;
    /** Is the buffer complete up to time t (IMU-clock)? */
    covers(t: number): boolean;
    /** Gyroscope reading at time t, linearly interpolated (held beyond the ends). */
    gyroAt(t: number): Vec3 | null;
    /**
     * Integrated device rotation between IMU-clock times t0 and t1:
     * R_wd(t1) = R_wd(t0) · ΔR. Samples are point readings of the rate at
     * their timestamps; between them the rate is interpolated linearly
     * (midpoint rule per segment), beyond the last sample it is held. Returns
     * null without samples.
     */
    integrateGyro(t0: number, t1: number, bias?: Vec3): Mat3 | null;
}
/** Rotation of a cam_from_world transform after the device turned by ΔR_d (device frame). */
export declare function rotateCamByGyro(camFromWorld: Mat3, dRd: Mat3, Rcd: Mat3): Mat3;
export interface TimeOffsetEstimate {
    /** IMU clock − camera clock, ms: the IMU reading for camera time t is stamped t + offsetMs. */
    offsetMs: number;
    /** Gyroscope bias, rad/s, device frame. */
    bias: Vec3;
    /** RMS of the remaining rotation-rate mismatch over the windows, rad/s. */
    rmsRadS: number;
    /** Windows used and the total visual rotation in them, rad. */
    pairs: number;
    excitationRad: number;
    /** Cost ratio at ±20 ms vs the minimum (≥ 1.5 = the offset is observable). */
    sharpness: number;
    /**
     * 1σ uncertainty of offsetMs from the cost curvature (least-squares Fisher
     * estimate, overlapping windows counted once), ms.
     */
    sigmaMs: number;
    confident: boolean;
}
/**
 * Camera ↔ IMU time offset and gyroscope bias from the camera's own rotation.
 * Visual orientations of good frames are grouped into windows of ~0.5 s; for
 * each candidate offset the gyroscope is integrated over every shifted window
 * and compared with the visual rotation. The bias is the mean remaining rate,
 * the cost the spread. Coarse-to-fine search, parabolic refinement. Longer
 * windows than one frame pair matter: the effect of an offset δ on a window
 * is ≈ (ω(end) − ω(start))·δ, which grows with the window, while the noise
 * of the integrated gyroscope grows only with its square root.
 * The estimate is `confident` only with enough rotation and a sharp minimum.
 */
export declare class TimeOffsetEstimator {
    readonly opts: {
        /** Search range of the offset, ms. */
        minMs: number;
        maxMs: number;
        /** Window length and step, ms. */
        windowMs: number;
        windowStepMs: number;
        /** Total visual rotation in the windows needed for a confident estimate, rad. */
        minExcitationRad: number;
        /** Re-solve at most this often, ms (camera clock). */
        everyMs: number;
        /** History kept, ms. */
        keepMs: number;
        /** Accept an estimate only if the mismatch is below this, rad/s. */
        maxRmsRadS: number;
        /**
         * Accept when the offset is known to this 1σ, ms. An offset error δ costs
         * |ω|·δ of rotation: where the motion is too slow to pin the offset down,
         * the offset also matters little.
         */
        maxSigmaMs: number;
    };
    private frames;
    private est;
    private lastSolveMs;
    constructor(opts?: {
        /** Search range of the offset, ms. */
        minMs: number;
        maxMs: number;
        /** Window length and step, ms. */
        windowMs: number;
        windowStepMs: number;
        /** Total visual rotation in the windows needed for a confident estimate, rad. */
        minExcitationRad: number;
        /** Re-solve at most this often, ms (camera clock). */
        everyMs: number;
        /** History kept, ms. */
        keepMs: number;
        /** Accept an estimate only if the mismatch is below this, rad/s. */
        maxRmsRadS: number;
        /**
         * Accept when the offset is known to this 1σ, ms. An offset error δ costs
         * |ω|·δ of rotation: where the motion is too slow to pin the offset down,
         * the offset also matters little.
         */
        maxSigmaMs: number;
    });
    get estimate(): TimeOffsetEstimate | null;
    /** Stored good frames: camera time and world_from_device rotation (oldest first). */
    get history(): readonly {
        t: number;
        Rwd: Mat3;
    }[];
    /** Orientation of a good visual frame (cam_from_world rotation) at camera time t. */
    addFrame(t: number, Rcw: Mat3, Rcd: Mat3): void;
    /** Compatibility: a visual rotation between two good frames. */
    addVisual(t0: number, R0: Mat3, t1: number, R1: Mat3, Rcd: Mat3): void;
    /** Windows of contiguous frames (no gap > 200 ms) of about windowMs. */
    private windows;
    /** Re-estimate when due. Returns the current estimate. */
    update(buf: ImuBuffer, nowMs: number): TimeOffsetEstimate | null;
    private costAt;
}
/** Accelerometer gravity direction in the map frame, averaged over quiet moments while the pose is known. */
export declare class GravityEstimator {
    readonly minSamples: number;
    private sum;
    private n;
    /** g_w, m/s² (norm GRAVITY), map frame; null until enough samples. */
    gravity: Vec3 | null;
    constructor(minSamples?: number);
    /** f: accelerometer sample, R_wd: device orientation in the map at its time, w: gyro (rad/s). */
    add(f: Vec3, Rwd: Mat3, w: Vec3): void;
    get samples(): number;
}
/** cam_from_world of a device pose (R_wd, position p) for the rear camera (lever arm ignored, ~1 cm). */
export declare function camFromDevicePose(Rwd: Mat3, p: Vec3, Rcd: Mat3): Rt;
