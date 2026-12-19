import type { Intrinsics } from './camera.ts';
import { type FrameOutput, type TrackerConfig } from './tracker.ts';
import type { ImuSample } from './imu.ts';
import type { BaSolve } from './ba-wasm.ts';
import type { VisionKernels } from './vision.ts';
import { type RoomGeometry } from './room-geometry.ts';
import { type ScanCoverage, type ScanHint } from './scan-coverage.ts';
import { type MapDraftV1, type MapBuildStats } from './mapping.ts';
export interface StartMsg {
    type: 'start';
    cfg: Partial<TrackerConfig>;
    /** Fixed horizontal FOV, degrees; null = estimate from marker views, prior after `focalTimeoutMs`. */
    hfovDeg: number | null;
    focalTimeoutMs: number;
    /** Run the marker detector every N frames while tracking (every frame otherwise). */
    detectEvery: number;
    /** Send a grey copy of every frame back for the local recording (explicit user consent only). */
    recordGray: boolean;
    /** Adaptive performance (adaptive.ts): target frame rate and start level; null = fixed settings. */
    adaptive?: {
        targetFps: number;
        startLevel: number;
    } | null;
    /** Local BA implementation: 'wasm' (C++ core, when the worker loaded it; default) or 'ts' (src/ba.ts, A/B runs). */
    ba?: 'ts' | 'wasm';
    /** KLT, templates, detector, PnP refine: 'wasm' (C++ core, when loaded; default) or 'ts' (src/vision.ts, A/B runs). */
    vision?: 'ts' | 'wasm';
}
export interface FrameMsg {
    type: 'frame';
    seq: number;
    tMs: number;
    width: number;
    height: number;
    /** RGBA, transferred; handed back in the reply. */
    buffer: ArrayBuffer;
    /**
     * The page may send a downscaled ImageBitmap instead of pixels (lab.ts 'bitmap' grab); the worker
     * script (worker.ts) reads it into `buffer` before the frame reaches WorkerCore. Never set in WorkerCore.
     */
    bitmap?: ImageBitmap;
    /** IMU samples received by the page since the previous frame message (imu.ts conventions). */
    imu?: ImuSample[];
    /** Do not send the grey copy back for this frame (the page's recording is full). */
    noGray?: boolean;
    /**
     * Replay of a recording (bench/replay-rec.ts): use this performance level (adaptive.ts PERF_LEVELS index) for
     * this frame instead of the adaptive controller, so a replay sees the knobs the phone used.
     */
    forceLevel?: number;
}
export interface ResetMsg {
    type: 'reset';
}
/** Ask for the current map (landmark positions + descriptors) — kept in the page, for the relocalisation test. */
export interface SnapshotMsg {
    type: 'snapshot';
}
/** Room geometry (floor, walls, obstacles, free floor) from the current map: room-geometry.ts. */
export interface GeometryMsg {
    type: 'geometry';
    id: number;
    /** Floor height in the map frame: 0 when the marker lies on the floor (default), null = estimate. */
    floorY?: number | null;
}
/** Scan coverage of the current map and a hint from the last posed frame: scan-coverage.ts. */
export interface CoverageMsg {
    type: 'coverage';
    id: number;
}
/** Restart the tracker from a prior map (relocalisation test, no marker needed). */
export interface PriorMsg {
    type: 'prior';
    landmarks: {
        X: [number, number, number];
        desc: Uint32Array;
    }[];
}
/**
 * Room capture (AR Map Studio): the session's map as a map draft (map-draft-v1 with brief256-v1 descriptors, built
 * by MapBuilder from snapshots the worker takes while tracking). Only map points: no camera images.
 */
export interface DraftMsg {
    type: 'draft';
    id: number;
    spaceId: string;
    mapId: string;
    frameId: string;
}
export type ToWorker = StartMsg | FrameMsg | ResetMsg | SnapshotMsg | PriorMsg | GeometryMsg | CoverageMsg | DraftMsg;
export type LiteOutput = Omit<FrameOutput, 'camFromMap'>;
export interface FrameReply {
    type: 'frame';
    seq: number;
    out: LiteOutput;
    K: Intrinsics;
    intrinsics: 'fixed' | 'estimated' | 'prior' | 'calibrating';
    detectorRan: boolean;
    detectMs: number;
    /** Markers the detector decoded on this frame (any id; null when it did not run). */
    seen: {
        id: number;
        sidePx: number;
    }[] | null;
    workerMs: number;
    /** Worker time to read a sent ImageBitmap into pixels, ms (bitmap grab only; set by worker.ts). */
    readMs?: number;
    /** Set by worker.ts when it can accept transferred ImageBitmap frames. */
    bitmapSupported?: boolean;
    /** Adaptive performance state (null when off). */
    perf: {
        level: number;
        avgMs: number | null;
        budgetMs: number;
        changes: number;
    } | null;
    /** Local BA: implementation in use, calls so far, time of a call made on this frame (ms, null if none). */
    ba: {
        impl: 'ts' | 'wasm';
        runs: number;
        ms: number | null;
    };
    /** Per-frame vision kernels in use (stage times are in out.timings). */
    vision: {
        impl: 'ts' | 'wasm';
    };
    buffer: ArrayBuffer;
    /** Grey copy for the optional recording (only when requested by the page). */
    gray?: Uint8Array;
}
export interface ErrorReply {
    type: 'error';
    seq: number;
    message: string;
    buffer?: ArrayBuffer;
}
export interface SnapshotReply {
    type: 'snapshot';
    landmarks: {
        X: [number, number, number];
        desc: Uint32Array;
    }[];
}
export interface GeometryReply {
    type: 'geometry';
    id: number;
    /** Null before a map exists. */
    geometry: RoomGeometry | null;
    /** Time to build it in the worker, ms. */
    ms: number;
    /** Correlated computation failure (optional, independent of frame errors). */
    error?: string;
}
export interface CoverageReply {
    type: 'coverage';
    id: number;
    /** Null before a map exists. */
    coverage: ScanCoverage | null;
    /** Null without a pose in the last frame. */
    hint: ScanHint | null;
    /** Correlated computation failure (optional, independent of frame errors). */
    error?: string;
}
export interface DraftReply {
    type: 'draft';
    id: number;
    /** Null when nothing passes the export filters yet (error says why). */
    draft: MapDraftV1 | null;
    stats: MapBuildStats | null;
    error: string | null;
}
export type FromWorker = FrameReply | ErrorReply | SnapshotReply | GeometryReply | CoverageReply | DraftReply;
/** Frames between the worker's map snapshots for the draft (MapBuilder keeps points the tracker later evicts). */
export declare const DRAFT_SNAPSHOT_EVERY = 15;
export declare class WorkerCore {
    private readonly now;
    private tracker;
    private start;
    private readonly det;
    private focal;
    private K;
    private Ksource;
    private firstMs;
    private gray;
    private n;
    private adaptive;
    private detectEvery;
    private forcedLevel;
    wantGray: boolean;
    private wasmBa;
    private wasmVision;
    /** Source of the last pose: the detector may be skipped only while the map carries the pose. */
    /** camFromMap of the last processed frame (null when not posed), for the scan hint. */
    private lastT;
    private builder;
    constructor(now: () => number);
    /** The C++/WASM local BA (src/ba-wasm.ts), once the worker has loaded it. */
    setWasmBa(solve: BaSolve | null): void;
    /** The C++/WASM vision kernels (src/vision-wasm.ts): a factory per tracker over one workspace, and its largest frame. */
    setWasmVision(v: {
        make: () => VisionKernels;
        maxPixels: number;
    } | null): void;
    private visionImpl;
    private baImpl;
    handle(msg: ToWorker): {
        reply: FromWorker | null;
        transfer: ArrayBuffer[];
    };
    private reset;
    private intrinsics;
    private frame;
}
