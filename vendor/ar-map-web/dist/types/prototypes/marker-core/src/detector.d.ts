import type { Pt } from './pose.ts';
export declare const DICTIONARY = "ARUCO_MIP_36h12";
export interface Detection {
    id: number;
    corners: Pt[];
    hammingDistance: number;
}
export declare class MarkerDetector {
    private readonly det;
    constructor(maxHammingDistance?: number);
    /** `rgba` is width×height×4, rows top → bottom. */
    detect(width: number, height: number, rgba: Uint8ClampedArray | Uint8Array): Detection[];
}
/** Printable SVG of a marker (black square = the physical size to enter in the app; white quiet zone included). */
export declare function markerSvg(id: number): string;
/** Bit grid of a marker including the black border: markSize×markSize, 1 = white. */
export declare function markerGrid(id: number): number[][];
