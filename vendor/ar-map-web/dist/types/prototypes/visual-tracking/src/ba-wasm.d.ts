/**
 * Local bundle adjustment through the C++ core compiled to WebAssembly
 * (core/src/ba.cpp, bindings/web). Same model and operation order as
 * src/ba.ts; this file only packs a BaProblem into flat arrays, makes ONE call
 * across the JS↔WASM boundary for the whole window, and unpacks the result.
 *
 * The solver object is passed in (structural type), so the tracker does not
 * depend on the WASM build: without it, src/ba.ts is used.
 */
import type { BaProblem, BaResult } from './ba.ts';
/** The part of bindings/web ArMapCore used here. */
export interface FlatBaSolver {
    bundleAdjust(p: {
        K: ArrayLike<number>;
        poses: Float64Array;
        poseFixed: Uint8Array;
        points: Float64Array;
        pointFixed: Uint8Array;
        obsIdx: Int32Array;
        obsXy: Float64Array;
        priorIdx: Int32Array;
        priorRel: Float64Array;
        planeIdx?: Int32Array;
        planeNd?: Float64Array;
        sigmaPx: number;
        huberPx: number;
        iterations: number;
    }): {
        poses: Float64Array;
        points: Float64Array;
        cost0: number;
        cost: number;
        iterations: number;
        outliers: number;
    };
}
export type BaSolve = (p: BaProblem) => BaResult;
export declare function wasmBundleAdjust(core: FlatBaSolver): BaSolve;
