/**
 * Embeddable VO runtime: the same pipeline as the demo page (main.ts) without
 * its UI, for any web game or app that needs 6DoF tracking where WebXR / ARCore
 * is missing. Game-agnostic: the caller gives a <video> element and the
 * printed marker, and gets one result per processed frame.
 *
 * Pipeline: getUserMedia → downscaled RGBA (at most one frame in flight, the
 * newest wins) → tracking worker (marker + VO + optional IMU) → onFrame.
 * The pose is map ← camera in graphics axes (−Z forward), map = marker frame
 * (Y up when the marker lies on the floor). Feed it to the SDK with
 * voFrameSample / voCameraPose (sdk/web/src/vo-source.ts).
 *
 * Privacy: frames stay in this page and its worker; nothing is recorded.
 */
import type { Intrinsics } from './camera.ts';
import type { FrameReply, LiteOutput } from './protocol.ts';
import { type ImuSample } from './imu.ts';
import { type Mat3, type Vec3 } from './geometry.ts';
import type { RoomGeometry } from './room-geometry.ts';
import type { ScanCoverage, ScanHint } from './scan-coverage.ts';
import { type ImuSource } from './sensors.ts';
import { type FrameLoopStats } from './frame-loop.ts';
export interface VoTrackingOptions {
    /** Element that shows the camera picture; the runtime sets its srcObject unless `stream` is given and already attached. */
    video: HTMLVideoElement;
    /** Camera stream to use; when absent the runtime opens the rear camera and stops it on stop(). */
    stream?: MediaStream;
    /** Printed ArUco 36h12 marker that starts the map (id 0..249, side in metres). */
    marker: {
        id: number;
        sizeM: number;
    };
    /** Processing width in pixels (height follows the camera aspect). Default 480. */
    width?: number;
    /** Use the IMU (gyroscope + accelerometer) when the browser gives it. Default true. */
    imu?: boolean;
    /** Fixed horizontal field of view, degrees; null = estimated from marker views. */
    hfovDeg?: number | null;
    /** Adaptive performance (adaptive.ts); null = fixed settings. Default target 24 fps, level 1. */
    adaptive?: {
        targetFps: number;
        startLevel: number;
    } | null;
    /** Without adaptive performance: run the marker detector every N frames while tracking. Default 1. */
    detectEvery?: number;
    /** Local BA and vision kernels: 'wasm' (C++ core when it loads; default) or 'ts'. */
    core?: 'wasm' | 'ts';
    /**
     * Outdoor mode (street, park): the floor under the marker holds the map's scale over
     * long walks and tracking survives turning round on the spot. Leave off indoors, where
     * it makes rooms worse. Default false.
     */
    outdoor?: boolean;
    /** Worker factory (bundlers may need their own); default `new Worker(new URL('./worker.ts', import.meta.url))`. */
    createWorker?: () => Worker;
}
/** One processed frame. */
export interface VoFrame {
    out: LiteOutput;
    K: Intrinsics;
    intrinsics: FrameReply['intrinsics'];
    workerMs: number;
    perf: FrameReply['perf'];
    core: {
        ba: 'ts' | 'wasm';
        vision: 'ts' | 'wasm';
    };
}
export interface VoTrackingInfo {
    width: number;
    height: number;
    camera: {
        width: number;
        height: number;
        fps: number | null;
    };
    imu: ImuSource['info']['api'];
}
export interface VoTracking {
    readonly info: VoTrackingInfo;
    /** Subscribe to processed frames; returns the unsubscribe function. */
    onFrame(cb: (f: VoFrame) => void): () => void;
    /**
     * Gyroscope readings for render-rate prediction (RenderPoseFilter.pushGyro):
     * time on the camera clock (ms, the tracker's IMU time offset applied),
     * angular velocity in rad/s in the camera's graphics frame (the frame of
     * voCameraPose), gyroscope bias removed. Silent until the tracker has
     * measured the IMU time offset, and without a gyroscope.
     */
    onGyro(cb: (tMs: number, omega: Vec3) => void): () => void;
    /**
     * Room geometry from the current map (room-geometry.ts): floor, walls,
     * obstacles, free floor, in the map frame (marker frame, floor y = 0 with
     * the marker on the floor). Built in the worker (tens of ms on a laptop,
     * more on a phone: ask every few seconds, not every frame). Null before a map, on error/timeout, or after reset/stop.
     */
    roomGeometry(o?: {
        floorY?: number | null;
    }): Promise<RoomGeometry | null>;
    /**
     * How much of the room the map covers (viewing directions × near/far, see
     * scan-coverage.ts) and what to ask the user next from the current pose
     * ('turn-left' / 'turn-right' / 'step-back' / 'step-closer' / 'keep-looking' / 'done').
     * For the first scan of a room, so the room is found again from any side. Cheap; ask about once a second.
     * Null on error/timeout or after reset/stop.
     */
    scanCoverage(): Promise<{
        coverage: ScanCoverage | null;
        hint: ScanHint | null;
    } | null>;
    /** Frame/query errors and fatal worker errors. Queries settle null on error/timeout; fatal errors stop the runtime. */
    onError(cb: (message: string) => void): () => void;
    /** Frame timing and drop counters since start. */
    stats(): FrameLoopStats;
    /** Forget the map; the next marker view starts a new one. */
    reset(): void;
    /** Stops the loop, the worker, the IMU and (when the runtime opened it) the camera. Idempotent. */
    stop(): void;
}
/**
 * One gyroscope reading as the render filter wants it: camera clock and
 * camera graphics axes (x right, y up, z back), bias removed.
 * `Rcd` = cameraFromDevice(screen angle); offsetMs = IMU − camera clock;
 * biasDevice in rad/s, device frame.
 */
export declare function cameraGyro(x: ImuSample, Rcd: Mat3, offsetMs: number, biasDevice: Vec3 | null): {
    tMs: number;
    omega: Vec3;
};
export declare function startVoTracking(o: VoTrackingOptions): Promise<VoTracking>;
