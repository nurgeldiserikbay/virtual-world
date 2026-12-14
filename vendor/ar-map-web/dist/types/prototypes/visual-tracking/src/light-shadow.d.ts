/**
 * Shadows of virtual objects that match the room's real light, from a
 * LightEstimate. Engine-free:
 *  - `shadowSettings` gives what an engine with shadow maps needs: the
 *    direction the directional light shines along, how dark its shadows are
 *    and how soft;
 *  - `floorShadow` projects an object's points onto the real floor along that
 *    direction and returns the outline (convex hull, map frame), for engines
 *    or pages without shadow maps: draw it as a dark, blurred polygon.
 *
 * With no main light found yet (or a weak one) the shadow is a soft contact
 * shadow straight down: that always looks right, a wrong long shadow does not.
 * Frame RH Y-up like the rest of AR Map; a left-handed engine flips z.
 */
import type { Vec3 } from './geometry.ts';
import type { LightEstimate } from './light-estimate.ts';
export interface ShadowSettings {
    /** Unit vector the light shines along (from the light towards the scene), map frame. */
    shineDir: Vec3;
    /** 0..1, how dark the shadow is (multiply into the shadow's alpha / darkness). */
    strength: number;
    /** 0..1, how soft: 0 crisp (sun, bare lamp), 1 very blurred (overcast, diffuse room). */
    softness: number;
    /** True when the direction comes from a found main light; false: contact shadow straight down. */
    directional: boolean;
}
export interface ShadowOptions {
    /** Below this main-light confidence the shadow falls straight down. Default 0.35. */
    minConfidence?: number;
    /** The light is never lower than this above the horizon, deg (very long shadows look wrong). Default 20. */
    minElevationDeg?: number;
}
export declare function shadowSettings(e: LightEstimate, o?: ShadowOptions): ShadowSettings;
/**
 * Outline of the shadow of `points` (e.g. the 8 corners of an object's
 * bounding box, map frame) on the floor plane y = `floorY`, cast along
 * `shineDir`. Returns the convex hull as [x, z] pairs, counter-clockwise
 * seen from above, or [] when the light does not shine downwards. `growM`
 * widens it (a contact shadow should show around the object's footprint).
 */
export declare function floorShadow(points: readonly Vec3[], shineDir: Vec3, floorY?: number, growM?: number): [number, number][];
/** Corners of an axis-aligned box. */
export declare function boxCorners(min: Vec3, max: Vec3): Vec3[];
