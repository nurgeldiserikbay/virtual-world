/**
 * Frame conversions of docs/contracts/spatial-frames-v1.md (TS reference).
 *
 * Local core: right-handed, metres, +Y up. ENU is used only for geographic
 * anchoring; Unity is reached through an adapter (left-handed, Y up).
 *  - local (+X east, +Y up, +Z south) → ENU: B = [[1,0,0],[0,0,-1],[0,1,0]],
 *    det +1, v' = B v, R' = B R Bᵀ. For a proper rotation B the quaternion
 *    maps as q' = (B·q_xyz, q_w).
 *  - local → Unity: S = diag(1,1,-1) (a reflection), t' = S t, R' = S R S,
 *    q' = (-qx, -qy, qz, qw) up to sign. S itself is not a quaternion.
 *  - WGS84 geodetic → ECEF and ECEF delta → ENU at a reference point.
 * A basis conversion is NOT localization: an arbitrary room needs a measured
 * T_ENU_from_room with uncertainty (see the contract).
 */
import type { Pose, Quat, Vec3 } from './math.ts';
export declare const localToEnu: (v: Vec3) => Vec3;
export declare const enuToLocal: (v: Vec3) => Vec3;
export declare const localToUnity: (v: Vec3) => Vec3;
export declare const unityToLocal: (v: Vec3) => Vec3;
export declare function quatLocalToEnu(q: Quat): Quat;
export declare function quatEnuToLocal(q: Quat): Quat;
export declare const quatLocalToUnity: (q: Quat) => Quat;
export declare const quatUnityToLocal: (q: Quat) => Quat;
/** Both parent and child bases converted (R' = B R Bᵀ, t' = B t). */
export declare const poseLocalToEnu: (p: Pose) => Pose;
export declare const poseLocalToUnity: (p: Pose) => Pose;
export declare const WGS84_A = 6378137;
export declare const WGS84_F: number;
export declare const WGS84_E2: number;
/** Geodetic latitude/longitude in degrees, ellipsoidal height in metres → ECEF metres. */
export declare function ecefFromLla(latDeg: number, lonDeg: number, h: number): Vec3;
/** ENU coordinates of an ECEF point relative to a reference point given in geodetic degrees. */
export declare function enuFromEcef(p: Vec3, refLatDeg: number, refLonDeg: number, refH: number): Vec3;
/** Angular distance between two rotations, radians; q and -q are equal. */
export declare function quatAngle(a: Quat, b: Quat): number;
