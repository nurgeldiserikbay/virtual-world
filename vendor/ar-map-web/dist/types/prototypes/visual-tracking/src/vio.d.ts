/**
 * Loosely coupled visual-inertial odometry: an error-state Kalman filter
 * (ESKF) driven by the gyroscope and accelerometer and corrected by the poses
 * of the visual tracker.
 *
 * What it is for (ADR P0-07 §4, "IMU only after the visual baseline"):
 *  - prediction of the next camera pose (KLT guesses, pose initialisation):
 *    fast turns that the constant-velocity model misses;
 *  - bridging short visual outages (blur, covered lens) with an inertial pose,
 *    flagged `limited`, for at most `bridgeMs` and only while its own
 *    position uncertainty is small;
 *  - gravity in the map frame and gyroscope / accelerometer biases.
 *
 * What it is NOT: tightly coupled VIO (MSCKF / VINS). The camera remains the
 * only source of position; the accelerometer only carries the pose between
 * visual fixes. Metric scale comes from the marker as before, never from the
 * accelerometer. Every number from it on phones must be measured (browser
 * sensor rates ~60 Hz, timestamps with jitter, unknown biases).
 *
 * State (nominal): p, v in the map frame, R = R_wd (map ← device), gyroscope
 * bias bg, accelerometer bias ba, gravity g in the map frame. Error state
 * δx = [δp δv δθ δbg δba δg] (18), rotation error on the right:
 * R_true = R · Exp(δθ). Gravity starts from the accelerometer average
 * (GravityEstimator) and is refined by the filter (its norm is kept at
 * GRAVITY): a gravity direction wrong by a few degrees would otherwise be
 * absorbed into the accelerometer bias, which is in the DEVICE frame and so
 * stops compensating it as soon as the phone turns.
 *
 * Time: everything in camera-clock ms. IMU samples are converted by the
 * caller (t_cam = t_imu − offset). Visual measurements are queued and applied
 * when the IMU stream has caught up with their time (delayed update), so no
 * IMU data is lost to sensor latency; predictions for the newest frame are
 * made on a copy of the state.
 */
import { type Mat3, type Rt, type Vec3 } from './geometry.ts';
import { type ImuSample } from './imu.ts';
export interface VioConfig {
    /** Gyroscope white noise density, rad/s/√Hz. */
    gyroNoise: number;
    /** Accelerometer white noise density, m/s²/√Hz. */
    accelNoise: number;
    gyroBiasWalk: number;
    accelBiasWalk: number;
    /** Mahalanobis gate (6 dof) for a visual pose; above it the measurement is rejected. */
    gateChi2: number;
    /** Consecutive rejected visual poses after which the filter is re-initialised from vision. */
    maxRejects: number;
    /** Without a visual update for this long the filter is reset (ms). */
    maxBlindMs: number;
}
export declare const DEFAULT_VIO: VioConfig;
export interface VisualMeasurement {
    tMs: number;
    /** cam_from_map of the visual pose. */
    T: Rt;
    /** 1σ position (m) and rotation (rad) noise. */
    sigmaP: number;
    sigmaTh: number;
    /**
     * The pose is tied to the marker (absolute). Poses from the map alone drift
     * slowly, and that slow rotation drift looks exactly like a gyroscope bias:
     * such updates leave the biases alone (Schmidt "consider" states), so the
     * gyroscope stays an independent check of the visual rotation.
     */
    anchored?: boolean;
}
export declare class InertialFilter {
    readonly Rcd: Mat3;
    readonly cfg: VioConfig;
    private x;
    private queue;
    private pending;
    private lastVisualMs;
    private rejects;
    /** Last IMU reading applied (held for extrapolation). */
    private lastImu;
    private prevMeas;
    gravity: Vec3 | null;
    stats: {
        updates: number;
        rejected: number;
        resets: number;
        imu: number;
    };
    constructor(Rcd: Mat3, cfg?: Partial<VioConfig>);
    get initialized(): boolean;
    /** Gravity in the map frame as currently estimated (filter state, else the initial estimate). */
    get gravityMap(): Vec3 | null;
    get biases(): {
        bg: Vec3;
        ba: Vec3;
    } | null;
    /** Last time a visual pose corrected the filter (camera clock, ms). */
    get lastVisualTime(): number;
    /** 1σ of the gyroscope bias estimate, rad/s (largest axis). */
    get gyroBiasSigma(): number | null;
    /**
     * The map frame was corrected by the rigid map transform D (X_new = D(X_old)):
     * carry the state over instead of restarting (keeps velocity and biases).
     */
    applyMapTransform(D: Rt): void;
    reset(): void;
    /** Initial gyroscope bias (e.g. from the time-offset estimator). */
    initialGyroBias: Vec3;
    /** Its 1σ, rad/s. */
    initialGyroBiasSigma: number;
    /** IMU sample already converted to camera-clock time. */
    addImu(s: ImuSample): void;
    addVisual(m: VisualMeasurement): void;
    /**
     * Pose predicted for camera time t (cam_from_map) with its 1σ position
     * uncertainty, from a copy of the state propagated with the held last IMU
     * reading beyond the newest sample. Null when not initialised.
     */
    predict(tMs: number): {
        T: Rt;
        sigmaP: number;
        sigmaTh: number;
        vel: Vec3;
    } | null;
    /** Drop the state if vision has been away too long. */
    checkBlind(nowMs: number): void;
    private tryInit;
    /** Advance the committed state through queued IMU samples, applying visual measurements at their times. */
    private drain;
    private applyVisual;
    /** Propagate state s to time t with the reading of sample `imu` (held constant). */
    private propagate;
    /** Pose update. Returns false when gated out (state unchanged). */
    private update;
}
