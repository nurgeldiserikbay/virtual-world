import type { Vec3 } from './geometry.ts';
export interface GeoFix {
    /** WGS84 geodetic degrees, ellipsoidal height in metres (null when unknown). */
    latDeg: number;
    lonDeg: number;
    altM?: number | null;
    /** Horizontal accuracy, metres (1 σ; the Geolocation API's `accuracy` is ~68 %, use it as is). */
    accuracyM: number;
    altAccuracyM?: number | null;
    /** Where the phone was in the map frame at the time of the fix (camera or device position). */
    mapPos: Vec3;
}
export interface CompassSample {
    /** Camera (or device) forward direction in the map frame. */
    forwardMap: Vec3;
    /** Compass heading of the same direction, degrees clockwise from true north. */
    headingDeg: number;
    /** 1 σ, degrees. */
    sigmaDeg: number;
}
export interface GeoAlignOptions {
    /** GPS-only heading needs the fixes to be spread at least this far from their centre, metres. */
    minSpanM?: number;
    /** Fixes farther than this many σ from the fitted alignment are dropped (two passes). */
    outlierSigma?: number;
}
export interface GeoAlignment {
    /** ENU tangent origin (the first fix). */
    origin: {
        latDeg: number;
        lonDeg: number;
        altM: number;
    };
    /** Map yaw: ENU_h = Rot(yaw)·(x, −z) + t. Radians. */
    yawRad: number;
    /** ENU position of the map origin (up is null when no fix had an altitude). */
    t: [number, number, number | null];
    sigmaYawDeg: number;
    /** Horizontal position σ of the map origin, metres. */
    sigmaPosM: number;
    sigmaUpM: number | null;
    /** Where the heading came from. */
    headingFrom: 'gps' | 'compass' | 'gps+compass';
    fixesUsed: number;
    fixesDropped: number;
    /** Largest distance of a used fix from the weighted centre, metres. */
    spanM: number;
    /** RMS horizontal residual of the used fixes, metres. */
    rmsM: number;
}
export type GeoAlignResult = {
    ok: true;
    alignment: GeoAlignment;
} | {
    ok: false;
    reason: 'too-few-fixes' | 'span-too-small' | 'invalid-fix';
};
/** Map point → ENU (east, north, up) under an alignment; up is NaN without altitude. */
export declare function enuFromMap(a: GeoAlignment, p: Vec3): Vec3;
/** ENU → map point (inverse of enuFromMap; up ignored when unknown). */
export declare function mapFromEnu(a: GeoAlignment, e: Vec3): Vec3;
/** Map yaw of a compass heading: true north in the map's horizontal plane. */
export declare function northInMap(a: GeoAlignment): Vec3;
/** Horizontal 1 σ of a map point's ENU position, metres: origin σ plus the lever arm of the yaw σ. */
export declare function pointSigmaM(a: GeoAlignment, p: Vec3, centre?: Vec3): number;
/**
 * Fit T_ENU_from_map from GPS fixes (and compass samples). Weighted 2-D
 * Procrustes for yaw and translation (weights 1/σ²), circular weighted mean
 * with the compass, two passes of outlier rejection. Without compass samples
 * the fixes must span `minSpanM` (default 10 m), since the yaw σ is about
 * σ_gps / span.
 */
export declare function alignMapToEnu(fixes: readonly GeoFix[], compass?: readonly CompassSample[], o?: GeoAlignOptions): GeoAlignResult;
