/**
 * Binary descriptors for relocalization (landmark ↔ image matching when the
 * KLT tracks are gone): rotated BRIEF, 256 bits, like ORB but without the
 * learned pair set. Orientation from the intensity centroid makes it tolerant
 * to phone roll. Pairs come from a fixed seeded Gaussian pattern so the
 * descriptor is reproducible across platforms (a C++ port must reuse
 * BRIEF_PAIRS exactly).
 *
 * The descriptor is computed on a blurred image (blur121 × 2), as BRIEF
 * expects, at the pixel scale of level 0. No scale invariance: relocalization
 * works from viewpoints at a similar distance to where landmarks were created.
 */
import { type Gray } from './image.ts';
export declare const DESC_WORDS = 8;
export declare const PATCH_RADIUS = 15;
/** 256 test pairs (x1, y1, x2, y2), isotropic Gaussian σ = R/2.5, clipped to the patch disc. */
export declare const BRIEF_PAIRS: Int8Array;
/** Orientation (radians) by intensity centroid in a disc of radius PATCH_RADIUS. */
export declare function orientation(g: Gray, x: number, y: number): number;
export declare const canDescribe: (g: Gray, x: number, y: number) => boolean;
/** 256-bit rotated BRIEF at (x, y) of a pre-blurred image. Caller checks canDescribe. */
export declare function describe(g: Gray, x: number, y: number, out?: Uint32Array<ArrayBuffer>): Uint32Array;
export declare function popcount32(v: number): number;
export declare function hamming(a: Uint32Array, ai: number, b: Uint32Array, bi: number): number;
export interface Match {
    /** Index in the query set. */
    q: number;
    /** Index in the train set. */
    t: number;
    dist: number;
}
/**
 * Brute-force matching with Lowe's ratio test and a cross check. Descriptor
 * sets are packed (DESC_WORDS words per descriptor).
 */
export declare function matchDescriptors(query: Uint32Array, train: Uint32Array, maxDist?: number, ratio?: number): Match[];
