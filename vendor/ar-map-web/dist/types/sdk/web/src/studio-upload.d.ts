/**
 * Studio capture upload for the web (docs/contracts/studio-capture-v1.md, studio-upload-v1.md, studio-task-v1.md
 * "offline submission"). Same rules and the same bytes as the Unity SDK (StudioUpload.cs / StudioOutbox.cs): the
 * manifest is written in contract field order, the map draft is hashed and sent exactly as stored, and every retry
 * of a capture sends the same bytes with the same captureId. No token and no camera images are stored.
 */
export interface StudioCaptureInfo {
    /** Stable for every retry of the same bytes (newStudioCaptureId). */
    captureId: string;
    taskId: string;
    spaceId: string;
    mapId: string;
    frameId: string;
    baseRevision: string | null;
    generation: number;
    platform: 'android' | 'ios' | 'web' | 'unity-android' | 'unity-ios';
    provider: 'arcore' | 'arkit' | 'webxr' | 'native-vo' | 'wasm-vo' | 'marker';
    buildId: string;
    durationMs: number;
    frames: number;
    trackingFrames: number;
    /** 0..1 heuristic; null when unknown (never 0 for unknown). */
    coverage: number | null;
    positionSigmaM: number | null;
    /** Only with a measured positionSigmaM; a claim, not evidence. */
    calibrated: boolean;
}
export type StudioErrorCode = 'invalid' | 'unauthorized' | 'forbidden' | 'not-found' | 'conflict' | 'rate-limited' | 'network' | 'bad-response';
export declare class StudioError extends Error {
    readonly code: StudioErrorCode;
    readonly retryable: boolean;
    constructor(code: StudioErrorCode, retryable: boolean, message?: string);
}
export declare const STUDIO_MAX_MANIFEST_BYTES = 8192;
export declare const STUDIO_MAX_MAP_BYTES = 10485760;
export declare function newStudioCaptureId(): string;
export declare function sha256Hex(bytes: Uint8Array): Promise<string>;
/** The studio-capture-v1 manifest for the exact draft bytes, as UTF-8. Throws StudioError('invalid'). */
export declare function studioManifest(c: StudioCaptureInfo, map: Uint8Array): Promise<Uint8Array>;
/** studio-upload-v1 body: 4-byte big-endian manifest length, manifest, map bytes. */
export declare function frameStudioUpload(manifest: Uint8Array, map: Uint8Array): Uint8Array;
export interface StudioSubmitReceipt {
    candidateId: string;
    replayed: boolean;
}
/**
 * studio-upload-v1 statuses. Retry later with the same bytes: 401 (sign in again), 403 (the server also answers 403
 * for an expired or unknown session, so a capture is not dropped for it), 404 (route not enabled yet), 429, 5xx,
 * redirects. Final: 409 (task changed or another capture went in: needs a new assignment), 400/413/422.
 */
export declare function studioErrorForStatus(st: number): StudioError;
export interface StudioHttpOptions {
    /** https://host/ (http only for localhost). */
    baseUrl: string;
    /** A bearer token per request; never stored by the SDK. */
    getToken: () => Promise<string>;
    timeoutMs?: number;
    fetch?: typeof fetch;
}
/** POST …/studio/tasks/{taskId}/capture as application/octet-stream. No automatic retries (the outbox retries). */
export declare function submitStudioCapture(o: StudioHttpOptions, spaceId: string, mapId: string, taskId: string, body: Uint8Array): Promise<StudioSubmitReceipt>;
export type StudioOutboxState = 'pending' | 'submitted' | 'rejected';
export interface StudioOutboxItem {
    captureId: string;
    taskId: string;
    spaceId: string;
    mapId: string;
    state: StudioOutboxState;
    attempts: number;
    candidateId: string | null;
    replayed: boolean;
    lastError: string | null;
    /** The exact bytes kept for retries. */
    manifest: Uint8Array;
    map: Uint8Array;
}
/** Where the outbox keeps captures (IndexedDB in a browser, memory in tests). Must keep bytes exactly. */
export interface StudioOutboxStore {
    list(): Promise<StudioOutboxItem[]>;
    get(captureId: string): Promise<StudioOutboxItem | undefined>;
    put(item: StudioOutboxItem): Promise<void>;
    delete(captureId: string): Promise<void>;
}
export declare class MemoryStudioOutboxStore implements StudioOutboxStore {
    private readonly items;
    list(): Promise<{
        captureId: string;
        taskId: string;
        spaceId: string;
        mapId: string;
        state: StudioOutboxState;
        attempts: number;
        candidateId: string | null;
        replayed: boolean;
        lastError: string | null;
        /** The exact bytes kept for retries. */
        manifest: Uint8Array;
        map: Uint8Array;
    }[]>;
    get(id: string): Promise<{
        captureId: string;
        taskId: string;
        spaceId: string;
        mapId: string;
        state: StudioOutboxState;
        attempts: number;
        candidateId: string | null;
        replayed: boolean;
        lastError: string | null;
        /** The exact bytes kept for retries. */
        manifest: Uint8Array;
        map: Uint8Array;
    } | undefined>;
    put(item: StudioOutboxItem): Promise<void>;
    delete(id: string): Promise<void>;
}
export type StudioSubmit = (spaceId: string, mapId: string, taskId: string, body: Uint8Array) => Promise<StudioSubmitReceipt>;
/** Offline queue: a capture keeps its exact bytes until the server takes it or refuses it for good. */
export declare class StudioOutbox {
    private readonly store;
    constructor(store: StudioOutboxStore);
    /** Checks the capture now (manifest), so a bad one fails here, not later. */
    add(info: StudioCaptureInfo, map: Uint8Array): Promise<StudioOutboxItem>;
    items(): Promise<StudioOutboxItem[]>;
    /** Send one pending capture; a retryable failure leaves it pending for the next try with the same bytes. */
    submit(captureId: string, send: StudioSubmit): Promise<StudioOutboxItem>;
    /** Try every pending capture once; returns how many the server took. */
    submitPending(send: StudioSubmit): Promise<number>;
    remove(captureId: string): Promise<void>;
}
