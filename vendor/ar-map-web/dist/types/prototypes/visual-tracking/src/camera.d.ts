/**
 * Pinhole camera without lens distortion (phone video streams are already
 * undistorted by the ISP in the common case; not verified per device).
 * Intrinsics type is shared with marker-core.
 */
import type { Intrinsics } from '../../marker-core/src/pose.ts';
import { type Rt, type Vec3 } from './geometry.ts';
export type { Intrinsics };
export interface Px {
    x: number;
    y: number;
}
/** Project a world point; returns null behind (or too close to) the camera. */
export declare function project(K: Intrinsics, camFromWorld: Rt, X: Vec3, minDepth?: number): (Px & {
    z: number;
}) | null;
/** Unit bearing vector in the CV camera frame of a pixel. */
export declare const bearing: (K: Intrinsics, p: Px) => Vec3;
/**
 * Intrinsics of the same camera at a different image size. Pixel centres are
 * at integer coordinates, so a pixel edge sits at −0.5: x' = (x + 0.5)·s − 0.5.
 */
export declare function scaleIntrinsics(K: Intrinsics, width: number, height: number): Intrinsics;
/** Pixel coordinates in an image scaled by s (same convention as scaleIntrinsics). */
export declare const scalePx: (p: Px, s: number) => Px;
export declare const inImage: (K: Intrinsics, p: Px, border?: number) => boolean;
