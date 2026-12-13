/**
 * Per-frame image kernels used by the tracker: KLT with forward–backward
 * check, affine template refinement, corner detection, PnP refinement.
 *
 * Two implementations with the same results: TypeScript (this file, wrapping
 * src/klt.ts, src/features.ts, src/pnp.ts) and the C++ core through WASM
 * (src/vision-wasm.ts, core/src/vision.cpp). The tracker talks only to this
 * interface, and every call covers a whole frame (all tracks, all
 * correspondences), so the WASM version crosses the JS↔WASM boundary once per
 * stage, not once per point.
 *
 * Contract for implementations that keep images on their side: the tracker
 * calls beginFrame() right after building the current pyramid, and every image
 * passed to the other methods during that frame is a level of the current or
 * the previous pyramid.
 */
import type { Intrinsics } from './camera.ts';
import { type Corner, type DetectOptions } from './features.ts';
import type { Gray } from './image.ts';
import { type KltOptions, type TrackedPoint } from './klt.ts';
import { type Corr, type RefineOptions, type RefineResult } from './pnp.ts';
import type { Rt } from './geometry.ts';
/** Opaque handle of an affine template (the original patch of a track). */
export interface PatchTemplate {
    readonly ok: boolean;
}
export interface Aligned {
    x: number;
    y: number;
    residual: number;
}
export interface VisionKernels {
    readonly impl: 'ts' | 'wasm';
    /** New frame: `cur` was just built; `live` are the templates still referenced (others may be recycled). */
    beginFrame(cur: readonly Gray[], live: Iterable<PatchTemplate>): void;
    /** Pyramidal KLT of all points (src/klt.ts trackPoints). */
    trackPoints(prev: readonly Gray[], next: readonly Gray[], pts: readonly {
        x: number;
        y: number;
    }[], guesses: readonly ({
        x: number;
        y: number;
    } | null)[] | null, o?: KltOptions): TrackedPoint[];
    /** New affine templates at the given points of g (AffineTemplate constructor), in order. */
    newTemplates(g: Gray, pts: readonly {
        x: number;
        y: number;
    }[]): PatchTemplate[];
    /** Align each template to g from its point (AffineTemplate.align); null where it fails. */
    alignTemplates(g: Gray, items: readonly {
        tpl: PatchTemplate;
        x: number;
        y: number;
    }[]): (Aligned | null)[];
    /** Shi–Tomasi corners, best per free cell (src/features.ts detectCorners). */
    detectCorners(g: Gray, o?: DetectOptions): Corner[];
    /** Robust pose refinement (src/pnp.ts refinePose). */
    refinePose(K: Intrinsics, corrs: readonly Corr[], init: Rt, o?: RefineOptions): RefineResult;
}
/** The TypeScript reference. Stateless. */
export declare const tsVision: VisionKernels;
