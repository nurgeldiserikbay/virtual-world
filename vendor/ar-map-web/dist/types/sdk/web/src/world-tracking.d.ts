/**
 * World tracking state for every source a game uses (game-agnostic).
 *
 * Games run several trackers: native WebXR, a third-party SLAM, the ar-map VO
 * runtime. Each reports tracking in its own way; this module turns them into
 * one state the game shows the player:
 *   initializing  started, never tracked yet (look for the floor / marker),
 *   tracking      6DoF pose is good,
 *   limited       pose exists but is degraded (rotation-only, emulated
 *                 position, VO without enough structure),
 *   lost          was tracking, now no pose (show "move slowly, more light").
 * Raw readings flicker frame to frame, so a worse state is reported only after
 * it has lasted `downgradeMs` and a better one after `upgradeMs`. Times are ms
 * on one monotonic clock (performance.now() or XRFrame time). No timers: the
 * state is computed when asked.
 * The marker room fix (MarkerSpatialSession) is a separate layer on top.
 */
import type { WorldTracking } from './session.ts';
export type WorldTrackingState = 'initializing' | 'tracking' | 'limited' | 'lost';
/** WebXR: XRFrame.getViewerPose(refSpace) result. No pose = lost; emulatedPosition = rotation only (limited). */
export declare function xrWorldTracking(viewerPose: {
    emulatedPosition: boolean;
} | null | undefined): WorldTracking;
/** 8th Wall XR engine 'reality.trackingstatus' event: status NORMAL | LIMITED | NOT_AVAILABLE (others = lost). */
export declare function eighthWallWorldTracking(status: string | null | undefined): WorldTracking;
/** ar-map VO runtime (LiteOutput.state): before the first marker view it has no world yet ('none'). */
export declare function voWorldTracking(state: 'initializing' | 'tracking' | 'limited' | 'lost'): WorldTracking;
export interface WorldTrackingMonitorOptions {
    /** A worse raw state must last this long before it is reported, ms. Default 400. */
    downgradeMs?: number;
    /** A better raw state must last this long before it is reported, ms. Default 150. */
    upgradeMs?: number;
    /** Optional maximum age of a sample (ms). At this deadline hide stale tracking immediately; default disabled. */
    maxSampleAgeMs?: number;
}
export declare class WorldTrackingMonitor {
    private readonly o;
    private shown;
    private shownSince;
    private raw;
    private rawSince;
    private everTracked;
    private lastSampleMs;
    constructor(startMs: number, o?: WorldTrackingMonitorOptions);
    /** A reading of the tracker at `tMs`. 'none' (no world tracking at all) counts as lost. */
    update(tMs: number, world: WorldTracking): void;
    /** The state to show at `nowMs`. */
    state(nowMs: number): WorldTrackingState;
    /** How long the shown state has lasted at `nowMs`, ms. */
    sinceMs(nowMs: number): number;
    /** Back to 'initializing' (a new session, the tracker restarted). */
    reset(nowMs: number): void;
    private expire;
    private settle;
}
