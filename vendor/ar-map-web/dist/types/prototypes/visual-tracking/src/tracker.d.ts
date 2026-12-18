/**
 * P0-07 experimental tracker: marker-initialised monocular visual odometry.
 *
 * Pipeline per frame (all DOM-free, runs in a worker or in Node):
 *  1. Marker (optional per frame): sub-pixel corners → metric pose. The marker
 *     fixes the map frame and the metric scale.
 *  2. KLT tracks from the previous frame (motion-model guesses for mapped points).
 *  3. Pose from mapped tracks (3D landmark ↔ 2D) by robust Gauss–Newton from
 *     the constant-velocity prediction; RANSAC-P3P if that fails.
 *  4. Fusion with the marker when both exist; the VO-vs-marker difference on
 *     re-acquisition is the measured drift. Large disagreement with a
 *     confident map is reported as a conflict, never silently "corrected".
 *  5. Mapping only in state `tracking`: triangulate tracks with enough
 *     parallax between their birth pose and now (metric, from metric poses),
 *     spawn new tracks in empty grid cells. Bounded landmark set.
 *  6. Lost → relocalise by the marker, or by BRIEF matching against landmarks
 *     + RANSAC-P3P.
 *
 * Not full SLAM: no persistent map between sessions. Local BA, a pose graph
 * over keyframes and markerless loop closure (`tryLoop`) correct drift inside
 * one session (docs/p0-07-visual-tracking.md).
 */
import { type Intrinsics, type Px } from './camera.ts';
import { type Pose, type Rt, type Vec3 } from './geometry.ts';
import { type Gray } from './image.ts';
import { type VisionKernels } from './vision.ts';
import type { BaSolve } from './ba-wasm.ts';
import { type ImuSample } from './imu.ts';
import { type VioConfig } from './vio.ts';
export type TrackingState = 'initializing' | 'tracking' | 'limited' | 'lost';
/** 'inertial': carried by the IMU through a short visual outage (state `limited`, never mapped). */
export type PoseSource = 'marker' | 'marker+map' | 'map' | 'relocalization' | 'inertial';
export type Consistency = 'unverified' | 'consistent' | 'conflict';
export interface TrackerConfig {
    markerId: number;
    markerSizeM: number;
    maxTracks: number;
    /** Grid cell for spawning features, as a fraction of the image width. */
    cellFrac: number;
    pyramidLevels: number;
    kltRadius: number;
    /** Inliers needed for `tracking` / `limited`. */
    minInliers: number;
    /** Image scales searched by global relocalisation in a session (1 = as is; 0.67 enlarges, 1.5 shrinks). */
    relocScales: number[];
    /**
     * Scales searched while finding a loaded prior map before the first pose of
     * the session: the second visit may stand 1–2 m from where the map was made,
     * and BRIEF does not survive a 1.5× change of distance (bench/print-run.ts).
     */
    priorRelocScales: number[];
    limitedInliers: number;
    /** Assumed image noise of tracked points, px (uncalibrated). */
    assumedSigmaPx: number;
    /** Max predicted relative pose std (rad or fraction of depth, see pnp.ts relStd1px) for `tracking`. */
    maxRelStd: number;
    /** Mapping continues in `limited` while the predicted std is within this factor of maxRelStd. */
    limitedMapFactor: number;
    /** Map inliers needed to skip the marker detector on a frame (see detectorSkippable). */
    detectSkipMinInliers: number;
    /** Inlier reprojection threshold, pixels (at the tracking resolution). */
    reprojPx: number;
    /** Rotation-compensated ray angle needed to triangulate, degrees. */
    minParallaxDeg: number;
    /** New landmarks farther than this from the camera are not created (bad depth from a short baseline). */
    maxTriDepthM: number;
    /**
     * Far scene (outdoors, halls): when the median depth of the tracked map
     * points exceeds `farSceneDepthM`, mapping switches to the far values below.
     * Walking towards points 5–40 m away gives little ray angle, and the pose's
     * relative std (a fraction of depth) is larger, so the room thresholds stop
     * mapping and the tracks die out. Hysteresis: back to room values below 0.7×.
     */
    farSceneDepthM: number;
    /** In a far scene, a new point at least this far away may be made with farMinParallaxDeg. */
    farPointDepthM: number;
    farMinParallaxDeg: number;
    farMaxTriDepthM: number;
    farLimitedMapFactor: number;
    maxLandmarks: number;
    maxKeyframes: number;
    /** Weight of each marker corner in the fused pose. */
    markerWeight: number;
    /** Marker detections smaller than this (mean side, px) are ignored. */
    minMarkerSidePx: number;
    /** Max RMS corner reprojection of an accepted marker pose, px. */
    maxMarkerRmsPx: number;
    /** Marker unseen this long → next sighting is a re-acquisition (drift measured). */
    markerGapMs: number;
    /**
     * After a marker reacquisition, for this long (ms), landmarks that the correction moved but
     * that disagree with the marker when they come into view (the correction is spread over the
     * walk by keyframe or time and misses walls first seen early and seen again at the return)
     * are moved once more, by the current map ↔ marker difference. 0 = off.
     */
    postReacqMs: number;
    /** ... only when that difference exceeds this, m (well above the marker pose noise). */
    postReacqGateM: number;
    /** VO vs marker disagreement gate: base + per metre travelled since the marker was last seen. */
    conflictGateM: number;
    conflictGatePerM: number;
    conflictGateDeg: number;
    conflictGateDegPerM: number;
    /** 'smooth': displayed pose glides to the corrected one; 'reset': jumps. */
    correction: 'smooth' | 'reset';
    smoothMs: number;
    /** Lost: keep publishing the last pose (frozen, flagged) this long for the UI. */
    holdMs: number;
    /** Frame gap beyond which the motion model is not trusted. */
    maxPredictMs: number;
    /** Try descriptor relocalisation every N lost frames. */
    relocEvery: number;
    /** Seed of the RANSAC sampler (reproducible runs). */
    seed: number;
    /** Use IMU samples given to addImu() (prediction, outage bridging, guided re-acquisition). */
    imu: boolean;
    /** screen.orientation.angle at start (camera ← device axes). */
    screenAngleDeg: number;
    /** Known IMU − camera clock offset, ms (device profile); null = estimate it from the gyroscope first. */
    imuOffsetPriorMs: number | null;
    /** Publish an inertial pose for at most this long after the last visual fix, ms (0 = never). */
    bridgeMs: number;
    /** … and only while the filter's 1σ position uncertainty is below this, m. */
    bridgeMaxSigmaM: number;
    /** Guided re-acquisition: search radius around the predicted landmark projection, px. */
    guidedRadiusPx: number;
    /**
     * Plane-rectified descriptors (src/plane-desc.ts) for landmarks on a locally flat surface,
     * used by guided matching (loop closure, re-acquisition): re-finding points from another
     * side or angle.
     */
    planeDescriptors: boolean;
    vio: Partial<VioConfig>;
    /** Loop closure against older parts of the map (no marker needed). */
    loopClosure: boolean;
    /** Try loop detection every N frames while posed from the map without the marker (tracking or limited). */
    loopEvery: number;
    /** Landmarks must be at least this old (ms) to be a loop candidate; candidates within this radius (m) of the camera. */
    loopMinAgeMs: number;
    loopRadiusM: number;
    loopMinInliers: number;
    /** Cap of the guided search radius around each predicted landmark pixel (tracking resolution). */
    loopSearchPx: number;
    /** No new loop attempt for this long after a closed loop (the same place would only re-fit noise). */
    loopCooldownMs: number;
    /** The loop pose may be this much less certain than a `tracking` pose (maxRelStd × factor). */
    loopRelStdFactor: number;
    /** Plausibility gate on the correction: base + per metre of path since the matched keyframe (m, deg). */
    loopGateM: number;
    loopGatePerM: number;
    loopGateDeg: number;
    loopGateDegPerM: number;
    /** Consecutive agreeing detections needed (false-positive protection) and their agreement (m, deg). */
    loopConfirm: number;
    loopAgreeM: number;
    loopAgreeDeg: number;
    /** Corrections smaller than this are not applied (the map already agrees), m. */
    loopMinCorrectionM: number;
    /**
     * Corrections smaller than this many predicted position σ of the loop pose
     * itself (relStd × σpx × mean depth of the matched points) are not applied:
     * a far-away loop pose is noisier than the drift it would fix (synthetic
     * room-scan: a 4.6 cm "correction" at σ 16 cm made the true error 1.3 → 5.4 cm).
     */
    loopMinCorrectionSigma: number;
    /**
     * Gyroscope attitude check: the camera rotation integrated from the gyroscope
     * since the last reference (marker / loop) is fused with the visual rotation,
     * weighted by their uncertainties, and the difference is spread over the
     * keyframe chain (pose graph). Stops the slow rotation drift of the map that
     * vision alone cannot see. Every N frames; corrections below minDeg are skipped.
     */
    /**
     * Local bundle adjustment (src/ba.ts) over the last `baWindow` BA keyframes, with
     * gyroscope constraints on their relative rotations when the IMU is synced. A BA
     * keyframe is taken after `baMinMoveM` of motion, `baMinTurnDeg` of turning (with the gyroscope only) or
     * `baMaxGapMs`; BA runs when one is added and the marker is not in view.
     */
    localBA: boolean;
    baWindow: number;
    baMinMoveM: number;
    baMinTurnDeg: number;
    baMaxGapMs: number;
    /** Use the gyroscope relative rotations in BA. */
    baGyro: boolean;
    /** Reject an adjustment that moves the current pose more than this. */
    baMaxStepM: number;
    baMaxStepDeg: number;
    /**
     * Outdoor mode, set by the app (e.g. a street game, or when GPS anchoring is on): the
     * floor (map y = 0, where the marker lies) holds the metric scale where monocular VO
     * loses it over long walks with far points, and keeps tracking through a turn on the
     * spot. Off indoors: there the established map already holds the scale and the floor
     * prior made rooms worse in the bench (walk-3m 4 → 27 cm max). Not detected
     * automatically: a long hall looks like a street to the depth statistics.
     */
    outdoor: boolean;
    /**
     * Floor prior in BA (outdoor): free points within ±`floorBandM` of y = 0 and at least
     * `floorMinBelowM` under the camera are pulled to y = 0 with 1σ `floorPriorSigmaM`.
     */
    floorPriorSigmaM: number;
    floorBandM: number;
    floorMinBelowM: number;
    /**
     * Floor seeding (outdoor): an unmapped track whose ray goes down to the floor within
     * `floorSeedMaxM` of the camera becomes a landmark at once, at the ray's floor point,
     * without waiting for parallax (0 = off). While the map runs out (a turn at the end of
     * a street) unmapped tracks that cannot be seeded give their slots to new corners on
     * the paving. A seed that is not on the floor stops reprojecting once the camera moves
     * and is dropped as an outlier. (Seeding farther, 10 m, while the map runs out bridged
     * the turn too but made the walk back 2.5× worse.)
     */
    floorSeedMaxM: number;
    /** A weak visual pose confirmed by the inertial prediction counts as tracking (mapping goes on). */
    imuVerify: boolean;
    gyroClosure: boolean;
    gyroClosureEvery: number;
    gyroClosureMinDeg: number;
    /** Visual rotation drift model: 1σ = deg0 + degPerM · path since the reference. */
    voRotDriftDeg0: number;
    voRotDriftDegPerM: number;
}
export declare const DEFAULT_CONFIG: TrackerConfig;
export interface MarkerInput {
    id: number;
    corners: Px[];
    /** Corners are already sub-pixel (refined on a higher-resolution image). */
    refined?: boolean;
}
export interface FrameInput {
    /** Monotonic capture time, ms. */
    tMs: number;
    /** Level-0 grey image at the tracking resolution. */
    gray: Gray;
    K: Intrinsics;
    /** Marker detections in this image's pixel coordinates; null = detector not run on this frame. */
    markers: MarkerInput[] | null;
}
export interface DriftEvent {
    tMs: number;
    /** VO camera position vs marker, metres. */
    driftM: number;
    driftDeg: number;
    /** Camera path length while the marker was not seen, metres. */
    pathM: number;
    /** Time the marker was not seen, ms. */
    gapMs: number;
    /** Accepted as a correction, or rejected as a conflict. */
    accepted: boolean;
}
export type TrackerEvent = 'initialized' | 'lost' | 'relocalized' | 'marker-reacquired' | 'marker-conflict' | 'duplicate-frame' | 'frame-gap' | 'drifting-map-dropped' | 'inertial-bridge' | 'imu-synced' | 'loop-closed' | 'loop-rejected' | 'gyro-corrected';
export interface LoopEvent {
    tMs: number;
    /** Correction applied (or refused), metres / degrees. */
    correctionM: number;
    correctionDeg: number;
    inliers: number;
    /** Path since the matched keyframe, m. */
    pathM: number;
    accepted: boolean;
    /** Why it was refused: 'gate' (implausibly large), 'inconsistent' (detections disagree). */
    reason?: 'gate' | 'inconsistent';
}
/** IMU status per frame (null fields until known). */
export interface ImuStatus {
    samples: number;
    rateHz: number;
    /** IMU − camera clock, ms, and whether the estimate is confident. */
    offsetMs: number | null;
    offsetConfident: boolean;
    gyroBias: Vec3 | null;
    accelBias: Vec3 | null;
    /** Gravity direction in the map frame (unit), from the accelerometer. */
    gravityMap: Vec3 | null;
    /** 'off': no samples; 'syncing': estimating the time offset / gravity; 'running': the filter runs. */
    vio: 'off' | 'syncing' | 'running';
    /** Filter 1σ position uncertainty at this frame, m. */
    sigmaM: number | null;
}
export interface Timings {
    kltMs: number;
    markerMs: number;
    poseMs: number;
    mapMs: number;
    relocMs: number;
    totalMs: number;
}
export interface FrameOutput {
    tMs: number;
    state: TrackingState;
    /** Display pose map ← camera (graphics axes), smoothed through corrections; null when not tracking. */
    pose: Pose | null;
    /** Last pose, frozen, during the hold time after a loss (for the UI only). */
    hold: Pose | null;
    /** Raw estimate cam_from_map (CV axes) used internally and by the bench; null when lost. */
    camFromMap: Rt | null;
    source: PoseSource | null;
    consistency: Consistency;
    markerVisible: boolean;
    /** Path length and time since the marker was last seen (0 while visible). */
    sinceMarker: {
        pathM: number;
        ms: number;
    };
    events: TrackerEvent[];
    drift: DriftEvent | null;
    /** Loop closure decided on this frame. */
    loop: LoopEvent | null;
    reasons: string[];
    stats: {
        tracks: number;
        mapped: number;
        inliers: number;
        rmsPx: number;
        conditioning: number;
        relStd: number;
        landmarks: number;
        keyframes: number;
        newLandmarks: number;
        ignoredMarkers: number;
    };
    timings: Timings;
    imu: ImuStatus;
    /** Positions of current tracks for the overlay (mapped / unmapped). */
    tracks: {
        x: number;
        y: number;
        mapped: boolean;
        inlier: boolean;
    }[];
    markerCorners: Px[] | null;
}
/**
 * Read-only copy of a landmark for map building (src/mapping.ts). No image
 * data: position, descriptor, observation statistics and the ray accumulator
 * from which the position covariance follows (Σ ≈ σθ² A⁻¹).
 */
export interface LandmarkSnapshot {
    /** Runtime id, unique within this tracker session only. */
    id: number;
    X: Vec3;
    desc: Uint32Array;
    createdMs: number;
    anchored: boolean;
    prior: boolean;
    lastSeenMs: number;
    lastPx: Px;
    seen: number;
    outliers: number;
    /** Σ w (I − d dᵀ), row-major 3×3, w = 1/range². */
    A: Float64Array;
    nObs: number;
    /** Extra isotropic 1σ (metres) left by a drift correction; 0 or absent for points made with the marker in view. */
    driftM?: number;
    /** Camera path without the marker when the point was made, m. */
    sinceMarkerM?: number;
}
export interface KeyframeSnapshot {
    tMs: number;
    camFromMap: Rt;
    /** Landmarks created at this keyframe. */
    created: number;
}
export interface MapSnapshot {
    landmarks: LandmarkSnapshot[];
    keyframes: KeyframeSnapshot[];
    /** Ids rejected since the previous snapshot (outliers, unverifiable drift) — not plain evictions. */
    rejected: number[];
}
/** Landmark loaded from a prior map (e.g. a published revision) for relocalisation. */
export interface PriorLandmark {
    X: Vec3;
    desc: Uint32Array;
}
export declare class VisualTracker {
    readonly cfg: TrackerConfig;
    private prevPyr;
    private curPyr;
    private hasPrev;
    private tracks;
    private landmarks;
    private keyframes;
    private nextId;
    private state;
    /** A prior map was loaded and this session has not yet had a pose. */
    private priorLoaded;
    private everPosed;
    private lastT;
    private prevT;
    private lastTMs;
    private prevTMs;
    private lastGoodMs;
    private lastPose;
    private lostFrames;
    private lastMarkerMs;
    private pathSinceMarker;
    /** Time of the last accepted marker reacquisition with a drift correction (postReacqMs). */
    private reacqAt;
    private recorrected;
    private offset;
    private lastOut;
    private trainCache;
    private rejected;
    private readonly rng;
    private readonly Rcd;
    private imuBuf;
    private timeSync;
    private gravityEst;
    private filter;
    private imuOffset;
    /** IMU samples (IMU clock) already forwarded to the filter up to this time. */
    private fedUntil;
    private frameImuSigma;
    private odometer;
    private ref;
    private loopTick;
    private loopCands;
    private lastLoopMs;
    /** Median depth of the tracked map points (EMA) and the far-scene switch (see farSceneDepthM). */
    private sceneDepthM;
    private farScene;
    private planePts;
    private planePtsFor;
    /** Why loop attempts stopped (diagnostics for the bench). */
    readonly loopStats: Record<string, number>;
    private loopWhy;
    /** Gyroscope-integrated camera rotation since the reference, with its 1σ (rad). */
    private gyroChain;
    private gyroTick;
    /** Window of BA keyframes: pose, observed landmarks (pixel), marker in view. */
    private baFrames;
    baStats: {
        runs: number;
        ms: number;
        maxMs: number;
        msList: number[];
    };
    /** Local BA implementation: src/ba.ts by default, the C++/WASM core via setBaSolver (src/ba-wasm.ts). */
    private baSolve;
    /** Swap the local BA implementation (same contract as src/ba.ts localBundleAdjust). */
    setBaSolver(solve: BaSolve | null): void;
    /** Per-frame image kernels: TypeScript (src/vision.ts) by default, the C++/WASM core via setVision (src/vision-wasm.ts). */
    private vision;
    /**
     * Swap the KLT / template / detector / PnP implementation (same results).
     * Takes effect from a clean state: existing tracks hold templates of the old
     * implementation, so they are dropped (the map and the pose are kept).
     */
    setVision(v: VisionKernels | null): void;
    get visionImpl(): 'ts' | 'wasm';
    constructor(cfg?: Partial<TrackerConfig>);
    get trackingState(): TrackingState;
    /**
     * Whether the caller may skip the marker detector on the next frame (detectEvery > 1).
     * Only while the map itself carries a well-supported pose: right after initialisation the
     * pose is the marker's alone (a frame without it is lost), and while the map support is
     * thinning out (e.g. walking back onto the marker, old landmarks leaving the view) the
     * marker frame must not come one or two frames late, after the map pose has failed: the
     * drift could then not be measured and the whole map made since the marker would be
     * dropped (walk-3m at 15 fps, detector every 3rd frame).
     */
    get detectorSkippable(): boolean;
    /** Change run-time knobs (adaptive performance); only settings that are safe mid-session. */
    tune(k: Partial<Pick<TrackerConfig, 'maxTracks' | 'loopEvery' | 'relocEvery' | 'loopClosure'>>): void;
    /** Forget everything (new session epoch). */
    reset(): void;
    /**
     * One IMU reading (IMU clock, see imu.ts). Can be called at any rate,
     * between frames; samples must be in time order.
     */
    addImu(s: ImuSample): void;
    /** Forward buffered IMU samples to the filter (camera clock) once the offset is known. */
    private feedFilter;
    /**
     * Pose prediction for a frame at tMs. VIO when running; else, with a known
     * time offset, gyroscope rotation + constant-velocity translation; else
     * null (caller uses the constant-velocity model).
     */
    private imuPredict;
    /** After a frame with a visual pose: time sync, gravity, filter update. */
    private imuAfterVisual;
    private imuStatus;
    /**
     * Copy of the current map for the map builder. Drains the list of rejected
     * ids, so call it from one consumer only.
     */
    /** Map point positions and how often each was seen (room geometry); cheap, no descriptors. */
    /** Current keyframe poses (camFromMap), for scan coverage (scan-coverage.ts); cheap, no landmarks. */
    keyframePoses(): Rt[];
    mapPoints(): {
        X: Vec3;
        seen: number;
    }[];
    mapSnapshot(): MapSnapshot;
    /**
     * Start a session from a prior map instead of the marker: the landmarks are
     * frozen, and the tracker relocalises against them by descriptors from the
     * first frame. The marker, when it comes into view, is still checked against
     * the map (conflict gate) like in an ordinary session.
     */
    loadPriorMap(points: readonly PriorLandmark[]): void;
    /** Landmarks for visualisation / export (map frame, metres). */
    landmarkPoints(): {
        X: Vec3;
        anchored: boolean;
    }[];
    process(f: FrameInput): FrameOutput;
    private finish;
    private spawnTracks;
    private blurred;
    private blurredFor;
    private blurredImage;
    /** Plane-rectified descriptor of a landmark, when its neighbours show a flat surface. */
    private describePlane;
    /** Median camera depth of the tracked map points, smoothed; switches the far-scene mapping values. */
    private updateSceneDepth;
    /** Floor seeding allowed from this pose: outdoor mode, camera well above the floor. */
    private floorSeedOk;
    /**
     * Map running out while floor seeding is on (a turn at the end of a street): free the
     * track slots held by unmapped tracks that cannot be seeded (above the floor band), so
     * new corners on the paving get tracks and seeds on the next frames.
     */
    private freeSlotsForSeeding;
    /** Place an unmapped track on the floor (y = 0) where its ray meets it; true when made. */
    private seedOnFloor;
    /** Triangulate unmapped tracks with enough parallax; returns the number of new landmarks. */
    private extendMap;
    /**
     * Add the current observation to the landmark's ray accumulator and update
     * its position. Landmarks made with the marker in view are only updated
     * while the marker is in view, so drifting poses never bend the metric part
     * of the map.
     */
    private refineLandmark;
    private evictLandmarks;
    private removeLandmark;
    /**
     * Spread the observed correction over the landmarks created since the marker
     * was last seen, linearly in creation time (drift grows with time/path).
     */
    /**
     * The marker came back within the drift gate: the whole trip is now checked
     * against it. Points made on the trip before the correction's reference
     * keyframe (already moved by a markerless loop closure, so applyCorrection
     * does not touch them) count as anchored too, with the drift-level σ.
     */
    private anchorVerifiedLandmarks;
    /**
     * Second pass of a reacquisition's drift correction (see postReacqMs): the landmarks the map
     * pose of this frame was computed from, moved by that correction, are moved again by the
     * remaining map ↔ marker difference, once each.
     */
    private recorrectAfterReacq;
    private correctDriftingLandmarks;
    private dropDriftingLandmarks;
    private startSmoothing;
    /**
     * Pose-graph drift correction. The chain is: reference (fixed) → keyframes
     * made since → the current frame, whose pose becomes `Ttrue`. Every
     * landmark created at a keyframe of the chain moves rigidly with that
     * keyframe; the motion model and track birth poses move with the current
     * frame. `markAnchored`: the correction comes from the marker (metric
     * reference), so the corrected landmarks count as anchored.
     */
    private applyCorrection;
    /**
     * Take a BA keyframe when the camera moved enough; then adjust the window
     * (poses and the points they see) and return the corrected current pose.
     */
    private localBA;
    /** Advance the gyroscope-integrated rotation to this frame (restart at a new reference). */
    private stepGyroChain;
    /**
     * Fuse the visual rotation with the gyroscope chain; when they disagree by
     * more than the visual drift model allows, correct the keyframe chain since
     * the reference. Returns the corrected current pose.
     */
    private tryGyroClosure;
    /**
     * Loop closure. Landmarks made long ago near the camera but not tracked
     * now are projected with the current pose and matched by descriptor only
     * against corners within the drift the gate allows; RANSAC-P3P gives
     * the pose in the older part of the map. Protection against false loops
     * (repeated textures, similar rooms):
     *  1. enough inliers, spread over the image, from ≥ 2 keyframes;
     *  2. plausibility: the implied correction must be within what drift can
     *     explain for the path since the matched keyframe (like the marker gate);
     *  3. consistency: `loopConfirm` consecutive detections must imply the same
     *     correction (a chance match is not repeatable from a moving camera).
     * Only then the pose graph is corrected.
     */
    private tryLoop;
    /**
     * Re-acquisition around a predicted pose (inertial): each landmark that
     * projects into the image is matched only against corners within
     * `guidedRadiusPx` of its predicted position, then the pose is refined from
     * the prediction (RANSAC-P3P if that fails). Much cheaper and less
     * ambiguous than the global search, and works right after a covered lens or
     * a blurred whip while the IMU still knows roughly where the camera is.
     */
    private relocalizeGuided;
    /**
     * Descriptor matching guided by a predicted pose: each landmark that projects
     * into the image is compared only with corners within `radiusPx` of its
     * predicted pixel (best must beat the second best by `ratio`); a corner keeps
     * its best landmark. Returns corner index → landmark.
     */
    private guidedMatch;
    private relocalize;
}
