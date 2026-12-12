/**
 * At most one frame in flight: while the worker is busy, offered frames are
 * dropped (the newest one is taken as soon as the worker is free, on the next
 * offer). Counts sent / dropped / done frames and keeps the last 300 worker
 * times for percentiles. DOM-free, unit-tested.
 */
export interface FrameLoopStats {
    sent: number;
    dropped: number;
    done: number;
    errors: number;
    /** Worker time per frame, ms (last 300 frames); NaN before the first frame. */
    workerMsP50: number;
    workerMsP95: number;
    /** Processed frames per second over the last ~1 s window; 0 before it. */
    fps: number;
}
export declare function percentile(xs: readonly number[], p: number): number;
export declare class FrameLoop {
    private readonly send;
    private readonly now;
    private busy;
    private sent;
    private dropped;
    private doneN;
    private errors;
    private readonly ms;
    private winStart;
    private winCount;
    private fps;
    constructor(send: (tMs: number) => void, now?: () => number);
    /** A new camera frame is available at capture time tMs. Returns true when it was sent. */
    offer(tMs: number): boolean;
    /** The worker answered: its time in ms, or null for an error. */
    done(workerMs: number | null): void;
    get inFlight(): boolean;
    stats(): FrameLoopStats;
}
