/**
 * Real-world light from the camera picture, for rendering virtual objects
 * that match the room: ambient intensity and colour, and — once the user has
 * looked around — the direction of the main light (window, lamp, sun) in the
 * map frame, for a directional light and its shadows.
 *
 * Generic (harvested from Virtual World's videoLight and extended): no engine
 * types, frame RH Y-up like the rest of AR Map (a left-handed engine flips z).
 * Works from any RGBA frame (canvas getImageData, a WebGL readback) and,
 * optionally, the camera pose (cam_from_map, CV axes) and field of view.
 *
 * How: each frame is reduced to a coarse grid (8 × 6 cells by default, sRGB
 * → linear). Without a pose only the ambient part is updated. With a pose,
 * every cell's luminance is added to the direction its centre ray points to
 * (32 directions on the sphere, smoothed in time). The main light is the
 * direction with the brightest cell seen when it stands clearly above the
 * median brightness of the seen directions; its confidence grows with how much of the sphere has been seen.
 *
 * Limits: the camera's auto-exposure changes the absolute level, so the
 * intensity is relative (≈ 0.5 for an average room picture); a light the
 * camera never looked at cannot be found; a bright white wall can pass for a
 * light. All synthetic until measured on phones.
 */
import { type Rt, type Vec3 } from './geometry.ts';
import { type ShRgb } from './light-sh.ts';
export interface LightEstimateOptions {
    /** Grid the frame is reduced to. */
    cols?: number;
    rows?: number;
    /** Time constant of the ambient smoothing, ms. */
    ambientTauMs?: number;
    /** Time constant of the per-direction memory, ms (long: the room's light does not move). */
    directionTauMs?: number;
    /** Share of the colour tint kept (average colours are greyish; 0 = white light only). */
    tint?: number;
    /** The brightest direction must be this many times the median of the seen ones. */
    minContrast?: number;
}
export interface LightEstimate {
    /** Relative ambient intensity (≈ 0.5 for an average room picture, 0 dark, 1 bright). */
    intensity: number;
    /** Colour to multiply the virtual light by (max channel 1). */
    color: [number, number, number];
    /** Main light, or null until one stands out among the directions seen. */
    main: {
        /** Unit vector in the map frame pointing TO the light (a directional light shines along −dir). */
        dir: Vec3;
        /** Brightest cell in that direction / median brightness of the seen directions. */
        contrast: number;
        /** 0..1: contrast and how much of the sphere has been seen. */
        confidence: number;
    } | null;
    /**
     * Environment light as 9 spherical-harmonic coefficients × RGB (radiance,
     * map frame; see light-sh.ts for the basis, shIrradiance for diffuse and
     * shToLeftHanded for Babylon/Unity). Bright where the room is bright, at the
     * level of `intensity` × `color`; unseen directions get the mean.
     */
    environment: ShRgb;
    /** Share of the 32 directions seen at least once. */
    coverage: number;
    frames: number;
}
export declare class LightEstimator {
    private readonly o;
    private amb;
    private dirL;
    private dirW;
    /** Brightest cell seen in each direction (relative to its frame), slowly forgotten: lights are small. */
    private dirPeak;
    private lastMs;
    private frames;
    constructor(o?: LightEstimateOptions);
    /**
     * Add one camera frame. `camFromMap` (CV axes: x right, y down, z forward)
     * and `hfovDeg` give the directions; without them only the ambient part
     * is updated.
     */
    push(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, tMs: number, camFromMap?: Rt | null, hfovDeg?: number): void;
    estimate(): LightEstimate;
    reset(): void;
}
