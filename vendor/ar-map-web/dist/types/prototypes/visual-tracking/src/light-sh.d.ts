/**
 * Environment light as 2nd-order spherical harmonics (9 coefficients per
 * colour channel), the form engines take for ambient / irradiance lighting
 * (Babylon SphericalPolynomial/SphericalHarmonics, Unity SphericalHarmonicsL2,
 * three.js LightProbe).
 *
 * Built from radiance samples over directions (the light estimator's 32
 * directions in the map frame). Directions never seen are filled with the
 * mean of the seen ones, so a half-scanned room gives a soft, plausible
 * environment instead of a black hemisphere.
 *
 * Basis and order: the real SH basis Y00, Y1-1, Y10, Y11, Y2-2, Y2-1, Y20,
 * Y21, Y22 (as in Ramamoorthi & Hanrahan 2001 and three.js SphericalHarmonics3),
 * over a direction (x, y, z) in the map frame (right-handed, +Y up).
 */
import type { Vec3 } from './geometry.ts';
/** 9 coefficients × [r, g, b]. */
export type ShRgb = [number, number, number][];
export declare function shBasis(d: Vec3): number[];
/**
 * Radiance SH from samples. `dirs` should cover the sphere about evenly
 * (Fibonacci); `radiance[i]` is linear RGB or null where not seen.
 */
export declare function shFromSamples(dirs: Vec3[], radiance: ([number, number, number] | null)[]): ShRgb;
/** Radiance in direction d. */
export declare function shEvaluate(sh: ShRgb, d: Vec3): [number, number, number];
/** Irradiance SH (radiance convolved with the cosine lobe): evaluate it at a surface normal, divide by π for diffuse albedo 1. */
export declare function shIrradiance(sh: ShRgb): ShRgb;
/** Left-handed engine frame (z flipped): coefficients with odd z change sign. */
export declare function shToLeftHanded(sh: ShRgb): ShRgb;
