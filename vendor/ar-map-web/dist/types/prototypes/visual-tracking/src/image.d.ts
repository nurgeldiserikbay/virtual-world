/**
 * Grey images and pyramids. Float32 storage, values 0..255, rows top → bottom.
 * All buffers are owned by the caller; pyramids reuse their storage between
 * frames (`Pyramid.build`) so the steady state allocates nothing.
 */
export interface Gray {
    w: number;
    h: number;
    d: Float32Array;
}
export declare const makeGray: (w: number, h: number) => Gray;
/** RGBA (Uint8) → grey (ITU-R BT.601 luma). */
export declare function rgbaToGray(rgba: ArrayLike<number>, w: number, h: number, out?: Gray): Gray;
/** 2× box downsample (odd last row/column dropped). */
export declare function downsample(src: Gray, out?: Gray): Gray;
/** Separable [1 2 1]/4 blur, `passes` times (≈ Gaussian σ ≈ 0.7·√passes). */
export declare function blur121(src: Gray, passes?: number, out?: Gray): Gray;
/** Bilinear sample; caller guarantees 0 ≤ x ≤ w−1, 0 ≤ y ≤ h−1 (clamped otherwise). */
export declare function sample(g: Gray, x: number, y: number): number;
/** Image scaled by 1/s (bilinear): s > 1 shrinks, s < 1 enlarges. For scale pyramids of descriptors. */
export declare function resize(g: Gray, s: number): Gray;
export declare class Pyramid {
    readonly nLevels: number;
    readonly levels: Gray[];
    constructor(nLevels: number);
    /** Rebuild from a level-0 image (copied). */
    build(level0: Gray): this;
    /** Swap contents with another pyramid of the same size (cheap "previous ← current"). */
    swap(other: Pyramid): void;
}
/** Mean absolute difference between two same-size images (used to flag repeated frames). */
export declare function meanAbsDiff(a: Gray, b: Gray, step?: number): number;
