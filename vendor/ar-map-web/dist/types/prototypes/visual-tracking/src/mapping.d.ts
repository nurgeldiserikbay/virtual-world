import { type Pose, type Rt, type Vec3 } from './geometry.ts';
import type { Px } from './camera.ts';
import type { MapSnapshot, PriorLandmark, VisualTracker } from './tracker.ts';
import { type MoverMask } from './movers.ts';
/** Descriptor algorithm id of src/descriptor.ts, specified in docs/map-building.md (brief256-v1). */
export declare const DESCRIPTOR_ALGORITHM = "brief256-v1";
export interface MapBuildConfig {
    /** Angular measurement noise in pixels (tracking resolution) for σ. */
    sigmaPx: number;
    /** Focal length in pixels of the tracking resolution (σθ = sigmaPx / focalPx). */
    focalPx: number;
    /** Export only landmarks with at least this many inlier observations. */
    minObservations: number;
    /** Export only landmarks whose largest σ (metres) is at most this; null σ is never exported. */
    maxSigmaM: number;
    /** Reject landmarks with outliers / (seen + outliers) above this. */
    maxOutlierRatio: number;
    /** Export only landmarks verified against the marker (anchored). Default true: drifting points never enter a map. */
    anchoredOnly: boolean;
    /** Keep at most this many keyframes (oldest dropped). */
    maxKeyframes: number;
    /**
     * Coarse points (σ above `fineSigmaM`, e.g. far from the marker after drift
     * correction) are exported only where no fine point lies within
     * `coarseGapM`: they extend the map to the rest of the room without
     * diluting the accurate part (the draft format has no σ to weight them by).
     * 0 = export every point up to `maxSigmaM`.
     */
    fineSigmaM: number;
    coarseGapM: number;
    /** A point seen on a person/pet/vehicle (markMovers) in at least this share of its checks is not exported. */
    moverRatio: number;
    /** Mover masks are grown by this many cells before the lookup. */
    moverGrow: number;
}
export declare const DEFAULT_MAP_BUILD: MapBuildConfig;
export interface BuiltLandmark {
    /** Runtime id in the tracker session. */
    localId: number;
    X: Vec3;
    desc: Uint32Array;
    observations: number;
    outliers: number;
    anchored: boolean;
    createdMs: number;
    lastSeenMs: number;
    lastPx: Px;
    /** Extra 1σ (m) left by a drift correction, already included in cov; 0 = made with the marker in view. */
    driftM: number;
    /** Camera path without the marker when the point was made, m. */
    sinceMarkerM: number;
    /** Position covariance (row-major 3×3, m²) from the ray accumulator (+ driftM²); null when not observable yet. */
    cov: number[] | null;
    /** √ of the largest eigenvalue of cov, metres; null = unknown (never 0). */
    sigmaM: number | null;
}
export interface BuiltKeyframe {
    tMs: number;
    camFromMap: Rt;
    /** Same pose as the GL camera in the map frame (RH, Y-up, camera looks −Z). */
    mapFromCamera: Pose;
    created: number;
}
export interface LocalMap {
    convention: 'RH_Y_UP';
    landmarks: BuiltLandmark[];
    keyframes: BuiltKeyframe[];
    stats: MapBuildStats;
}
export interface MapBuildStats {
    seen: number;
    retained: number;
    rejected: number;
    exported: number;
    /** Why the retained landmarks were not exported. */
    filtered: {
        notAnchored: number;
        fewObservations: number;
        outliers: number;
        sigmaUnknown: number;
        sigmaTooLarge: number;
        outOfBounds: number;
        coarseNearFine: number;
        onMover: number;
    };
}
export interface DraftOptions {
    spaceId: string;
    mapId: string;
    frameId: string;
    baseRevision: string | null;
    producer: 'device' | 'synthetic';
    /**
     * Namespace for landmark ids of this export (contract: runtime numeric ids
     * alone are not stable). [A-Za-z0-9_]{1,40}.
     */
    session: string;
    /** Include brief256-v1 descriptors. Off until the packing is confirmed by the format owner. */
    descriptors: boolean;
}
/** map-draft-v1 as in schemas/map-draft-v1.schema.json. */
export interface MapDraftV1 {
    schema: 1;
    spaceId: string;
    mapId: string;
    baseRevision: string | null;
    frameId: string;
    convention: 'RH_Y_UP';
    producer: 'device' | 'synthetic';
    descriptorAlgorithm: null | 'brief256-v1';
    landmarks: {
        id: string;
        position: [number, number, number];
        descriptor: string | null;
        observations: number;
    }[];
}
/**
 * brief256-v1 wire encoding: 256 bits in test order i = 0..255; bit i is bit
 * (i mod 32) of uint32 word ⌊i/32⌋; each word is written little endian, so
 * byte k holds bits 8k..8k+7 (bit 8k in its LSB). 64 lowercase hex chars.
 */
export declare function descriptorToHex(d: Uint32Array): string;
export declare function descriptorFromHex(h: string): Uint32Array;
/** Covariance σθ² A⁻¹ of the multi-view ray solution; null when A is not well conditioned. */
export declare function landmarkCovariance(A: ArrayLike<number>, nObs: number, sigmaRad: number): number[] | null;
/**
 * Accumulates a session map. Call observe() after tracker.process() (every
 * frame or every few frames). Landmarks evicted by the tracker for memory are
 * kept here with their last state; landmarks the tracker rejected (outliers,
 * unverifiable drift) are dropped.
 */
export declare class MapBuilder {
    readonly cfg: MapBuildConfig;
    private lms;
    private kfs;
    private nSeen;
    private nRejected;
    /** Per landmark: [checks, times on a mover]. */
    private movers;
    constructor(cfg?: Partial<MapBuildConfig>);
    observe(tracker: VisualTracker): void;
    ingest(s: MapSnapshot): void;
    /**
     * A segmenter's mover mask for the frame at `tMs` (call after ingesting
     * that frame's snapshot). Every landmark seen in that frame gets a vote:
     * on a mover or not. `frameW/H`: tracking resolution (lastPx units).
     */
    markMovers(mask: MoverMask, frameW: number, frameH: number, tMs: number): number;
    /** Why a retained landmark is not exported, or null when it is. */
    private reject;
    /** Full local map (for the device, the bench and review); exported = landmarks passing the filters. */
    build(): LocalMap;
    /** Drop coarse points that have a fine point within coarseGapM (grid hash, O(n)). */
    private thinCoarse;
    /** Export to map-draft-v1. Throws when nothing passes the filters (an empty map is not a valid reference). */
    toDraft(o: DraftOptions): {
        draft: MapDraftV1;
        idMap: Map<string, number>;
        local: LocalMap;
    };
}
/** Landmarks of a draft (or published revision body) for VisualTracker.loadPriorMap. Needs descriptors. */
export declare function priorFromDraft(d: Pick<MapDraftV1, 'descriptorAlgorithm' | 'landmarks' | 'convention'>): PriorLandmark[];
/** Total keyframe path length (metres) — coverage indicator for review. */
export declare function keyframePathM(kfs: readonly BuiltKeyframe[]): number;
