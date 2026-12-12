/**
 * ar-map local frames (right-handed, +Y up) ↔ game-engine frames (left-handed,
 * +Y up, +Z forward: Babylon.js with the default `useRightHandedSystem = false`,
 * and Unity). spatial-frames-v1: S = diag(1,1,-1) applied to both bases,
 * t' = S t, R' = S R S, q' = (-qx, -qy, qz, qw) up to sign.
 *
 * WebXR reference spaces are right-handed; Babylon's WebXR layer already flips
 * them into its left-handed scene, so a WebXR session pose in ar-map
 * coordinates and the Babylon world differ by exactly S. A scene created with
 * `useRightHandedSystem = true` needs no conversion: pass `handedness: 'rh'`.
 */
import { type Quat, type RigidPose, type Vec3 } from './math.ts';
export type EngineHandedness = 'lh' | 'rh';
export declare const vecToEngine: (v: Vec3, h?: EngineHandedness) => Vec3;
export declare const vecFromEngine: (v: Vec3, h?: EngineHandedness) => Vec3;
export declare const quatToEngine: (q: Quat, h?: EngineHandedness) => Quat;
export declare const quatFromEngine: (q: Quat, h?: EngineHandedness) => Quat;
/** Converts a rigid pose whose parent AND child are ar-map frames into engine frames. */
export declare function poseToEngine(p: RigidPose, h?: EngineHandedness): RigidPose;
export declare const poseFromEngine: typeof poseToEngine;
