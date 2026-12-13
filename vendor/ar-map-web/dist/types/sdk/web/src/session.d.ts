/**
 * MarkerSpatialSession — the web implementation of SpatialSession
 * (docs/contracts/sdk-v1.md) over the local marker relocalization of
 * prototypes/marker-core. Game-agnostic: any web game uses the same API.
 *
 * The caller feeds one FrameSample per camera frame (or per relocalization):
 * the platform's own world tracking state and marker-core's relocalize()
 * outcome. The session turns that into PoseEstimate events of
 * T_session_from_map and TrackingState changes, with the contract's rules:
 *  - STANDARD (6DoF world tracking from WebXR or another SLAM): the room pose
 *    stays valid while the world tracks; world loss drops it (the session
 *    frame may reset) and the next fix starts a new epoch.
 *  - LIGHT / marker-relative (plain camera, no world tracking): a pose exists
 *    only while a marker is seen; it is held for `freezeMs`, then the state is
 *    `lost` and no pose is emitted. Never pretends to track.
 *  - Estimates are uncalibrated (`calibrated: false`, `covariance6: null`):
 *    marker-core's agreement is consistency evidence, not authentication.
 *  - Bounded queue: events are delivered asynchronously, latest wins; no
 *    callbacks after stop(); stop() is idempotent; pending localize() calls
 *    are cancelled.
 * Server anchors (sdk-server-v1): with a MapContext and an anchor transport
 * (ChatGPT's reference client contracts/sdk-anchor-client.mjs, or any object
 * of the same shape) createAnchor / resolveAnchor go to the anchors-v2 API,
 * bound to that context; without them they are UNSUPPORTED. Nearby and scene
 * check stay UNSUPPORTED until the server has them (no fake results).
 * Anchor edits and sync (anchor-lifecycle-v1, spatial-sync-client-v1):
 * updateAnchor / deleteAnchor are compare-and-set on the anchor version and
 * the map head, never retried automatically. With a sync transport
 * (contracts/spatial-sync-client.mjs) syncAnchors() and startAnchorSync()
 * keep a full view of the map's anchors; a failed or running refresh shows no
 * anchors rather than stale ones, a map generation change or lost
 * authorization ends the sync (create a new session for the new context).
 */
import { type RigidPose } from './math.ts';
import { type AnchorCreate, type AnchorDeleteReceipt, type AnchorPage, type AnchorRecord, type AnchorSyncEvent, type AnchorSyncSnapshot, type AnchorUpdate, type LocalizationRequest, type NearbyQuery, type SceneCheckRequest, type SceneCheckResult, type SpatialSession, type CapabilitySnapshot, type MapContext, type PoseEstimate, type TrackingState } from './sdk-types.ts';
export declare const LOCAL_CONVENTION = "ar-map/local-rh-y-up/v1";
/** Structural subset of marker-core's RelocOutcome. */
export type RoomFix = {
    kind: 'ok';
    sessionFromRoom: RigidPose;
    consistency: 'consistent' | 'unverified';
} | {
    kind: 'conflict';
} | {
    kind: 'none';
};
export type WorldTracking = 'tracking' | 'limited' | 'lost' | 'none';
export interface FrameSample {
    /** Monotonic capture time (performance.now() or XRFrame time), ms. */
    captureMonotonicMs: number;
    /** World tracking of the platform for this frame; 'none' for a plain camera (LIGHT). */
    world: WorldTracking;
    fix: RoomFix;
}
/**
 * Anchor transport bound to one MapContext: the shape of createAnchorClient()
 * in contracts/sdk-anchor-client.mjs (ChatGPT). Errors carry a `code` of the
 * contract's SDKError and `retryable`.
 */
export interface AnchorTransport {
    create(input: {
        idempotencyKey: string;
        t: [number, number, number];
        q: [number, number, number, number];
    }, signal?: AbortSignal): Promise<{
        anchorId: string;
        replayed: boolean;
    }>;
    resolve(anchorId: string, signal?: AbortSignal): Promise<AnchorRecord>;
    /** PATCH (anchor-lifecycle-v1). Optional: without it updateAnchor is UNSUPPORTED. */
    update?(input: {
        anchorId: string;
        anchorVersion: string;
        t: [number, number, number];
        q: [number, number, number, number];
    }, signal?: AbortSignal): Promise<{
        anchorId: string;
        anchorVersion: string;
        deleted: boolean;
    }>;
    /** DELETE (anchor-lifecycle-v1). Optional: without it deleteAnchor is UNSUPPORTED. */
    remove?(input: {
        anchorId: string;
        anchorVersion: string;
    }, signal?: AbortSignal): Promise<{
        anchorId: string;
        anchorVersion: string;
        deleted: boolean;
    }>;
}
/**
 * Sync transport bound to the same MapContext: the shape of
 * createSpatialSyncClient() in contracts/spatial-sync-client.mjs.
 * refresh() must be called serially; the session guarantees that.
 */
export interface AnchorSyncTransport {
    snapshot(): {
        status: string;
        cursor: string | null;
        anchors: readonly AnchorRecord[];
    };
    refresh(signal?: AbortSignal): Promise<{
        status: string;
        cursor: string | null;
        anchors: readonly AnchorRecord[];
    }>;
    close(): void;
}
export interface AnchorSyncOptions {
    /** Poll period while healthy, ms; 1000–60000, default 3000 (spatial-sync-client-v1 suggests 2–5 s). */
    intervalMs?: number;
    /** ±fraction of random jitter on every delay; 0–0.5, default 0.2. */
    jitter?: number;
    /** Upper bound of the exponential backoff after transient failures, ms; default 60000. */
    maxBackoffMs?: number;
    /** Test hooks. */
    random?: () => number;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (handle: unknown) => void;
}
export interface MarkerSessionOptions {
    /** Legacy local marker session: mapId doubles as an ephemeral frame id (sdk-server-v1 §2); nothing can be persisted. */
    mapId?: string;
    mapRevision?: string;
    /** Server map context. Required for anchors; the map FrameRef id is then context.frameId. */
    context?: MapContext;
    /** Anchor transport created for the same context. */
    anchors?: AnchorTransport;
    /** Sync transport created for the same context (and the same principal). Closed by stop(). */
    sync?: AnchorSyncTransport;
    /** true: the platform supplies 6DoF world tracking (STANDARD); false: plain camera (LIGHT marker-relative). */
    worldTracking: boolean;
    /** LIGHT: how long the last marker pose is held after the marker leaves view, ms. Default 300. */
    freezeMs?: number;
    /** Provenance label of the estimates. Default 'marker-core'. */
    source?: string;
    /** Event scheduler; default queueMicrotask. Tests may pass a manual one. */
    schedule?: (fn: () => void) => void;
    /** Session id for the session FrameRef; default random. */
    sessionId?: string;
}
type PoseHandler = (p: PoseEstimate) => void;
type StateHandler = (s: TrackingState) => void;
/**
 * T_map_from_anchor for AnchorCreate from a placement in the session frame
 * (what a game sees: a hit point, the camera, an object it put down) and the
 * current estimate T_session_from_map. sdk-server-v1 forbids sending the
 * session pose itself.
 */
export declare function anchorPoseFromSession(estimate: PoseEstimate, sessionFromAnchor: RigidPose): RigidPose;
export declare class MarkerSpatialSession implements SpatialSession {
    private readonly opts;
    private readonly context;
    private readonly anchors;
    private readonly sync;
    private syncRun;
    private syncLoop;
    private readonly inflight;
    private poseHandlers;
    private stateHandlers;
    private waiters;
    private stopped;
    private state;
    private deliveredState;
    private pending;
    private flushQueued;
    private epoch;
    /** The next emitted pose opens a new epoch (at start and after every loss). */
    private fresh;
    private room;
    private consistency;
    private lastSeenMs;
    private lastCaptureMs;
    constructor(options: MarkerSessionOptions);
    get trackingState(): TrackingState;
    get sessionEpoch(): string;
    capabilities(): CapabilitySnapshot;
    subscribePose(handler: PoseHandler): () => void;
    subscribeState(handler: StateHandler): () => void;
    /** Feed one frame. Returns false when the sample was ignored (stopped, stale or invalid). */
    push(sample: FrameSample): boolean;
    /** LIGHT: advance time without a camera frame (e.g. camera paused) so a held pose expires. */
    tick(nowMonotonicMs: number): void;
    private stepStandard;
    private stepLight;
    private loseRoom;
    private emit;
    private setState;
    private queueFlush;
    private flush;
    /** Resolves with the next tracking estimate of this session's map. */
    localize(input?: LocalizationRequest, signal?: AbortSignal): Promise<PoseEstimate>;
    /**
     * anchors-v2 create, then a read-back (sdk-server-v1 §2). input.t/q is
     * T_map_from_anchor (use anchorPoseFromSession for a session-frame
     * placement). After an ambiguous failure repeat with the same key and pose.
     */
    createAnchor(input: AnchorCreate, signal?: AbortSignal): Promise<AnchorRecord>;
    resolveAnchor(id: string, signal?: AbortSignal): Promise<AnchorRecord>;
    /**
     * Pose change of an existing anchor (PATCH), then a read-back. input.t/q is
     * T_map_from_anchor. CONFLICT: the anchor or the map head moved since
     * input.anchorVersion was read; re-read and decide, nothing is retried.
     */
    updateAnchor(id: string, input: AnchorUpdate, signal?: AbortSignal): Promise<AnchorRecord>;
    /** Tombstones an anchor (DELETE). Repeating with the same anchorVersion on the same map head succeeds. */
    deleteAnchor(id: string, anchorVersion: string, signal?: AbortSignal): Promise<AnchorDeleteReceipt>;
    /** The last committed view; anchors only while status is 'ready'. */
    anchorSnapshot(): AnchorSyncSnapshot;
    /**
     * One refresh of the anchor view. Concurrent calls share the running
     * refresh (its first caller's signal cancels it for everyone).
     * REVISION_MISMATCH (the map moved to a new generation) and UNAUTHORIZED
     * clear the view; recover by creating a session for the new context.
     */
    syncAnchors(signal?: AbortSignal): Promise<AnchorSyncSnapshot>;
    /**
     * Background polling of syncAnchors() with jitter and exponential backoff
     * (60 s after a rate limit). The handler gets every committed snapshot and
     * every error; final errors (anything not retryable) end the loop. Returns
     * the function that ends it; stop() of the session ends it as well. One
     * loop per session.
     */
    startAnchorSync(handler: (e: AnchorSyncEvent) => void, options?: AnchorSyncOptions): () => void;
    /** Refresh soon (after a local edit or a spatial-stream notification). No-op without a running loop. */
    requestAnchorSync(): void;
    private checkSnapshot;
    private requireAnchors;
    /** Runs one transport call that stop() and the caller's signal both cancel; maps transport errors to SDK errors. */
    private call;
    nearbyAnchors(_input: NearbyQuery, _signal?: AbortSignal): Promise<AnchorPage>;
    checkScene(_input: SceneCheckRequest): Promise<SceneCheckResult>;
    private unsupported;
    /** Idempotent. After the returned promise resolves no handler is called again. */
    stop(): Promise<void>;
}
export {};
