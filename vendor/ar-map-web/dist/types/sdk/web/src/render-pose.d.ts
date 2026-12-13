/**
 * Pose for the render frame from tracking samples (game-agnostic).
 *
 * Trackers without platform world tracking (the VO runtime) give a camera
 * pose 15–30 times a second, some tens of milliseconds after the picture was
 * taken, while the game renders at 60 Hz over a live camera picture. Drawing
 * the latest sample as is ("hold") makes virtual objects lag behind the
 * picture and step at the tracking rate. This filter:
 *  - predicts the pose to the render time with the filtered linear and angular
 *    velocity, at most `maxHorizonMs` ahead (no runaway after a stall);
 *  - hides the step between the old prediction and a new sample by blending
 *    the difference out over `correctionMs` (exponential), so a correction is
 *    a short glide, not a jump; corrections larger than `snapM` / `snapDeg`
 *    (relocalisation, map change) are applied at once;
 *  - resets on `null` (tracking lost): nothing is extrapolated through a loss.
 * With a gyroscope (`pushGyro`: angular velocity in the pose's own frame,
 * already on the tracking clock and without bias, as the VO runtime's onGyro
 * gives it) the rotation is predicted by integrating the measured rates
 * instead of the velocity filtered from the samples: no lag on fast turns.
 * Mode 'hold' (latest sample) and 'interpolate' (between the last two samples,
 * one sample period late: smooth, but adds latency) exist for comparison.
 * Times are in ms on one monotonic clock (performance.now()). Poses are
 * RigidPose (spatial-frames-v1); the filter does not care which frames.
 */
import { type Quat, type RigidPose, type Vec3 } from './math.ts';
export type RenderPoseMode = 'predict' | 'interpolate' | 'hold';
export interface RenderPoseOptions {
    mode?: RenderPoseMode;
    /** Longest prediction past the newest sample, ms. Default 60. */
    maxHorizonMs?: number;
    /** Weight of a new velocity estimate (0..1]; lower = smoother, slower to react. Default 0.5. */
    velocityAlpha?: number;
    /** Time constant of blending a correction away, ms. Default 60 (tuned on bench/render-run.ts --grid). */
    correctionMs?: number;
    /** Corrections larger than this are not blended (a relocalisation is a jump). Defaults 0.25 m, 15°. */
    snapM?: number;
    snapDeg?: number;
    /** Samples further apart than this restart the velocity estimate, ms. Default 250. */
    gapMs?: number;
    /** Gyroscope used for rotation only while its newest reading is at most this old at render time, ms. Default 100. */
    gyroMaxAgeMs?: number;
}
/** Rotation vector (axis · angle, rad) of a unit quaternion. */
export declare function quatLog(q: Quat): Vec3;
/** Unit quaternion of a rotation vector. */
export declare function quatExp(r: Vec3): Quat;
export declare function slerp(a: Quat, b: Quat, s: number): Quat;
export declare class RenderPoseFilter {
    private readonly o;
    private last;
    private prev;
    /** Filtered velocities: m/ms (world frame) and rad/ms (rotation vector, world frame: q' = exp(ω h) q). */
    private v;
    private w;
    /** Correction being blended away: display = offset ⊕ base; set when a sample arrives. */
    private offT;
    private offR;
    private offAtMs;
    /** Last pose handed out and when: the start of the next correction. */
    private shown;
    /** Gyroscope readings (time ms, rad/ms in the pose's frame), time-ordered, last ~1 s. */
    private gyro;
    constructor(o?: RenderPoseOptions);
    /** Forget the poses (the gyroscope history is kept). */
    reset(): void;
    /**
     * A tracking sample: pose at capture time `tMs`, handed over at `nowMs`
     * (default: tMs). `null` = no pose (lost): the filter resets.
     */
    push(tMs: number, pose: RigidPose | null, nowMs?: number): void;
    /**
     * A gyroscope reading at `tMs` (tracking clock): angular velocity, rad/s,
     * in the frame of the pose (body frame: q(t+dt) = q(t) · exp(ω dt)).
     */
    pushGyro(tMs: number, omega: Vec3): void;
    /** Rotation vector (body frame) integrated from the gyroscope over [a, b] ms; null without fresh readings. */
    private gyroDelta;
    /** Pose to draw at render time `renderMs`; null before the first sample or after a loss. */
    at(renderMs: number): RigidPose | null;
    private poseAt;
    private base;
}
