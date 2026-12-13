/**
 * Adaptive performance for weak phones: device profiles (starting settings)
 * and a controller that trades tracking effort for frame rate at run time.
 *
 * Profiles are STARTING POINTS chosen from the CPU class of each phone, not
 * measurements: Galaxy A51 (Exynos 9611, 4× Cortex-A73 2.3 GHz) and Redmi
 * Note 13 Pro 4G (Helio G99, 2× Cortex-A76 2.2 GHz, no ARCore). They must be
 * replaced by the numbers from the test page runs.
 *
 * Controller: exponential average of the worker time per frame against a
 * budget (share of the camera frame interval). Over budget for `upMs` → one
 * level cheaper; well under budget for `downMs` → one level richer. Levels
 * only change knobs that are safe mid-session (no resolution change: that
 * would invalidate tracks and intrinsics).
 */
import type { TrackerConfig } from './tracker.ts';
export interface PerfLevel {
    maxTracks: number;
    /** Marker detector every N frames while tracking. */
    detectEvery: number;
    loopEvery: number;
    relocEvery: number;
    loopClosure: boolean;
}
/** Level 0 = richest. */
export declare const PERF_LEVELS: readonly PerfLevel[];
export interface DeviceProfile {
    id: string;
    label: string;
    /** Processing width, px (height follows the camera aspect). */
    width: number;
    startLevel: number;
    /** Frame rate to hold; the budget is a share of its interval. */
    targetFps: number;
    imuHz: number;
    note: string;
}
export declare const DEVICE_PROFILES: readonly DeviceProfile[];
export declare function profileById(id: string): DeviceProfile;
/** Tracker settings of a level (the detector cadence is applied by the caller). */
export declare function trackerKnobs(l: PerfLevel): Partial<TrackerConfig>;
export interface AdaptiveOptions {
    /** Share of the frame interval the worker may use (rest: capture, transfer, drawing). */
    budgetShare: number;
    upMs: number;
    downMs: number;
    /** "Well under budget" threshold, share of the budget. */
    downShare: number;
    alpha: number;
}
export declare class AdaptiveController {
    readonly targetFps: number;
    private ema;
    private overSince;
    private underSince;
    level: number;
    changes: number;
    readonly opts: AdaptiveOptions;
    constructor(targetFps: number, startLevel?: number, o?: Partial<AdaptiveOptions>);
    get budgetMs(): number;
    get current(): PerfLevel;
    get averageMs(): number | null;
    /** One processed frame: its worker time and the frame's time (ms). Returns true when the level changed. */
    update(frameMs: number, tMs: number): boolean;
}
