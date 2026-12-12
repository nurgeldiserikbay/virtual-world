/**
 * Types of docs/contracts/sdk-v1.md (owned by ChatGPT), copied verbatim where the
 * contract spells them out. This adapter builds against them and does not
 * redefine them: when a shared TS package of the contract appears, these
 * declarations are replaced by an import.
 *
 * CapabilitySnapshot and the request/record shapes are fixed by
 * docs/contracts/sdk-server-v1.md (same owner).
 */
export type FrameRef = {
    kind: 'session' | 'map' | 'anchor' | 'marker' | 'enu' | 'ecef' | 'camera';
    id: string;
    revision: string;
    convention: string;
};
export type Pose = {
    parent: FrameRef;
    child: FrameRef;
    t: [number, number, number];
    q: [number, number, number, number];
};
export type TrackingState = 'initializing' | 'tracking' | 'limited' | 'lost' | 'stopped';
export type PoseEstimate = {
    pose: Pose;
    covariance6: readonly number[] | null;
    observedDofs: readonly boolean[];
    source: string;
    correlationGroup: string;
    captureMonotonicMs: number;
    sessionEpoch: string;
    tracking: TrackingState;
    consistency: 'unverified' | 'consistent' | 'conflict';
    calibrated: boolean;
};
export type SDKErrorCode = 'UNSUPPORTED' | 'PERMISSION_DENIED' | 'TRACKING_LOST' | 'REVISION_MISMATCH' | 'CONFLICT' | 'UNAUTHORIZED' | 'RATE_LIMITED' | 'NETWORK' | 'INVALID_ARGUMENT' | 'NOT_FOUND' | 'CANCELLED' | 'INTERNAL';
/**
 * Why the server answered 409 (sdk-server-v1). STALE_VERSION: the anchor or map head
 * moved since it was read; re-read (resolve or sync) and retry with fresh state.
 * IDEMPOTENCY_CONFLICT: the Idempotency-Key was already used for a different request;
 * retry with a new key. Absent when the server sent none or an unknown value.
 */
export type ConflictReason = 'STALE_VERSION' | 'IDEMPOTENCY_CONFLICT';
export type SDKError = {
    code: SDKErrorCode;
    retryable: boolean;
    requestId?: string;
    reason?: ConflictReason;
};
/** Thrown by the adapter: an Error that carries the contract's SDKError fields. */
export declare class ArMapSdkError extends Error implements SDKError {
    readonly code: SDKErrorCode;
    readonly retryable: boolean;
    readonly reason?: ConflictReason;
    constructor(code: SDKErrorCode, message: string, retryable?: boolean, reason?: ConflictReason);
}
export type CapabilityFlag = 'camera' | 'orientation' | 'metric6dof' | 'persistentRelocalization' | 'planeHitTest' | 'depth' | 'lightEstimate' | 'markerDetection' | 'backgroundTracking' | 'geoPosition' | 'sharedAnchors';
export type Availability = {
    status: 'available' | 'unavailable' | 'unknown';
    reason?: string;
};
export type Mode = 'FULL' | 'STANDARD' | 'LIGHT' | 'VIRTUAL';
/** sdk-server-v1 §1. */
export type CapabilitySnapshot = {
    flags: Record<CapabilityFlag, Availability>;
    mode: Mode;
    submode?: 'marker-relative' | 'orientation-only';
    reason?: string;
    epoch: string;
};
/** Server map the session is bound to at start. Map FrameRef.id is frameId, not mapId. */
export type MapContext = {
    spaceId: string;
    mapId: string;
    frameId: string;
    mapRevision: string;
    generation: number;
};
/** Optional fields mean "the configured context", never arbitrary access. */
export type LocalizationRequest = {
    spaceId?: string;
    mapId?: string;
    methods?: readonly string[];
};
/** Pose is T_map_from_anchor in metres, Hamilton xyzw. Never T_session_from_anchor. */
export type AnchorCreate = {
    t: [number, number, number];
    q: [number, number, number, number];
    idempotencyKey: string;
};
/** Child (anchor) revision = immutable creation revision; parent (map) revision = current resolved revision. */
export type AnchorRecord = {
    id: string;
    pose: Pose;
    createdRevision: string;
    mapRevision: string;
    generation: number;
    covariance6: null | readonly number[];
    /** Per-anchor edit version (anchor-lifecycle-v1), decimal string ≥ 1. Needed for update/delete. Additive. */
    anchorVersion?: string;
};
/** Pose change of an existing anchor: compare-and-set on the version the caller last saw. */
export type AnchorUpdate = {
    anchorVersion: string;
    t: [number, number, number];
    q: [number, number, number, number];
};
export type AnchorDeleteReceipt = {
    anchorId: string;
    anchorVersion: string;
};
/**
 * Synchronized view of every anchor of the session's map context
 * (spatial-sync-client-v1). `anchors` is empty unless status is 'ready': a
 * failed or running refresh never exposes stale or partial data.
 */
export type AnchorSyncStatus = 'idle' | 'syncing' | 'ready' | 'stale' | 'reset' | 'unauthorized' | 'closed';
export type AnchorSyncSnapshot = {
    status: AnchorSyncStatus;
    cursor: string | null;
    anchors: readonly AnchorRecord[];
};
export type AnchorSyncEvent = {
    kind: 'snapshot';
    snapshot: AnchorSyncSnapshot;
} | {
    kind: 'error';
    error: SDKError;
    final: boolean;
};
export type NearbyQuery = {
    center: [number, number, number];
    radiusM: number;
    cursor?: string;
};
export type AnchorPage = {
    anchors: readonly AnchorRecord[];
    cursor?: string;
    approximate: boolean;
};
export type SceneCheckRequest = {
    pose: PoseEstimate;
};
export type SceneCheckResult = {
    correction: Pose | null;
    covariance6: readonly number[] | null;
    reason: string;
};
/** The contract interface, verbatim from sdk-v1 ("Language-neutral interface"). */
export interface SpatialSession {
    capabilities(): CapabilitySnapshot;
    subscribePose(handler: (p: PoseEstimate) => void): () => void;
    subscribeState(handler: (s: TrackingState) => void): () => void;
    localize(input: LocalizationRequest, signal?: AbortSignal): Promise<PoseEstimate>;
    createAnchor(input: AnchorCreate, signal?: AbortSignal): Promise<AnchorRecord>;
    resolveAnchor(id: string, signal?: AbortSignal): Promise<AnchorRecord>;
    nearbyAnchors(input: NearbyQuery, signal?: AbortSignal): Promise<AnchorPage>;
    checkScene(input: SceneCheckRequest): Promise<SceneCheckResult>;
    stop(): Promise<void>;
}
