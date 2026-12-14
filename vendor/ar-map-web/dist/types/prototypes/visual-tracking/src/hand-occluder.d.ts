/**
 * Hand occlusion: the player's hand (or a pet, a child leaning in) close to
 * the camera hides the virtual objects behind it, with the sharp edge of a
 * segmentation mask instead of the blur of a depth map.
 *
 * Engine-free and segmenter-free. The game (or its worker) runs any person /
 * pet segmenter on a small camera frame (MediaPipe DeepLab, a selfie model,
 * a hand model) and passes the binary mask here. This module:
 *  - splits the mask into blobs and drops noise (`maskBlobs`);
 *  - keeps the blobs that are in front of the virtual objects: near by the
 *    depth map where the phone has one, otherwise those coming in from the
 *    screen edge, like a hand (`pickOccluders`);
 *  - paints the mask to draw, grown by a cell so edges don't leak (`paintMask`);
 *  - sizes a screen-filling card at the hand's distance (`occluderCard`);
 *  - keeps all that over time with a lifetime that stretches on slow phones
 *    (`HandOcclusion`).
 *
 * The engine draws the card first, colour writes off, depth on, discarding
 * fragments where the mask is 0. Virtual objects behind it fail the depth
 * test, so the camera picture of the hand shows through.
 *
 * Harvested from the owner's Virtual World game (handMask/handOccluder,
 * 2026-12-14) and made generic.
 */
/** A connected blob of the mask. */
export interface MaskBlob {
    /** Cells of the blob (index y * w + x). */
    cells: number[];
    /** Touches the bottom, left or right edge: hands come into the picture from there. */
    fromEdge: boolean;
    /** A few cells spread over the blob, for reading its depth. */
    probes: number[];
}
export interface HandOcclusionOptions {
    /** Blobs smaller than this share of the picture are noise. Default 0.004. */
    minShare?: number;
    /** Depth probes per blob. Default 20. */
    probes?: number;
    /** Nearer than this, m, a blob is "in front of the virtual objects". Default 1.3. */
    nearM?: number;
    /** Without depth, a hand is assumed this far, m (arm's length). Default 0.45. */
    handGuessM?: number;
    /** A mask older than this, ms, is dropped: the hand has likely moved. Stretched on slow segmenters. Default 450. */
    maskTtlMs?: number;
    /** Without depth readings this long, ms, the phone is taken to have no depth. Default 600. */
    depthTtlMs?: number;
}
/** Connected blobs of `mask` (non-zero = foreground), 4-neighbour, largest first. */
export declare function maskBlobs(mask: ArrayLike<number>, w: number, h: number, o?: HandOcclusionOptions): MaskBlob[];
/**
 * Depth of each blob from a depth function (u, v in 0..1, rows top-down →
 * metres, 0 or NaN where unknown): the median of its probes, NaN with fewer
 * than 3 valid readings.
 */
export declare function blobDepths(blobs: MaskBlob[], w: number, h: number, depthAt: (u: number, v: number) => number): number[];
/**
 * Which blobs hide the virtual objects, and how far the hiding card goes.
 * `depths[i]` is blob i's depth in metres or NaN; `depths` null means the
 * phone has no depth, and then only blobs coming in from the edges count.
 */
export declare function pickOccluders(blobs: MaskBlob[], depths: number[] | null, o?: HandOcclusionOptions): {
    keep: MaskBlob[];
    distanceM: number;
};
/** The mask to draw: kept blobs as 255, grown by `grow` cells so edges don't let the virtual object through. */
export declare function paintMask(keep: MaskBlob[], w: number, h: number, grow?: number): Uint8Array;
/**
 * Which segmenter classes count as foreground. Person, cat and dog when the
 * model has them (DeepLab); otherwise anything but class 0 (a selfie or hand
 * model whose class 0 is background).
 */
export declare function foregroundClasses(labels: string[], foreground?: string[]): boolean[];
/** A binary mask (1 = foreground) from a segmenter's category mask. */
export declare function categoryToMask(categories: ArrayLike<number>, isForeground: boolean[]): Uint8Array;
export interface OccluderCard {
    /** Distance along the camera's forward axis, m (never in front of the near plane). */
    distanceM: number;
    /** Card size, m: covers the whole view at that distance, with a margin. */
    widthM: number;
    heightM: number;
}
/**
 * A card facing the camera at `distanceM` that covers the view. `tanHalfX`
 * and `tanHalfY` are tangents of the half field of view (1/|P[0]| and
 * 1/|P[5]| of a GL projection matrix). The margin covers off-centre lenses
 * and the mask's own lag.
 */
export declare function occluderCard(distanceM: number, tanHalfX: number, tanHalfY: number, nearM?: number, margin?: number): OccluderCard;
/** What to draw now. */
export interface HandOcclusionFrame {
    /** 0/255 per cell, rows top-down, same size as the segmenter's mask. */
    mask: Uint8Array;
    w: number;
    h: number;
    /** Where to put the card, m. */
    distanceM: number;
    /** How many blobs hide the virtual objects. */
    blobs: number;
}
/**
 * Hand occlusion over time. Feed it each segmenter answer (`pushMask`) and,
 * on phones with a depth map, depth readings (`pushDepth`); ask `current()`
 * every render frame.
 */
export declare class HandOcclusion {
    private readonly o;
    private blobs;
    private w;
    private h;
    private maskAt;
    private depthAt;
    private depths;
    private frame;
    private latency;
    private intervalMs;
    constructor(o?: HandOcclusionOptions);
    /**
     * A segmenter answer. `mask` non-zero = person/pet. `sentAtMs` (when the
     * camera frame went to the segmenter) lets the lifetime stretch on phones
     * where the segmenter is slow; `intervalMs` is how often frames are sent.
     */
    pushMask(mask: ArrayLike<number>, w: number, h: number, nowMs: number, sentAtMs?: number, intervalMs?: number): void;
    /** The segmenter found nothing (or failed): nothing hides the virtual objects. */
    clear(): void;
    /** A depth map is available this frame (u, v in 0..1, rows top-down → metres). */
    pushDepth(depthAt: (u: number, v: number) => number, nowMs: number): void;
    /** What to draw now, or null: hide the card. */
    current(nowMs: number): HandOcclusionFrame | null;
    private build;
}
