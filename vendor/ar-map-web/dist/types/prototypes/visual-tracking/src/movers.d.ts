/**
 * People, pets and vehicles do not belong in a map or a place print: they are
 * gone the next time someone looks, and points on them make relocalisation
 * fail or snap to the wrong spot.
 *
 * Segmenter-free: the game (or its worker) runs any segmenter on a small
 * camera frame and turns its category mask into a mover mask with
 * `moverClasses` + `moverMask`. AR Map then
 *  - drops the corners of a place print that lie on movers (`stripMovers`);
 *  - votes per map point: `MapBuilder.markMovers(mask, frameW, frameH, tMs)`
 *    after ingesting that frame's snapshot. Points seen on movers in at least
 *    half of their checks are not exported (filtered.onMover).
 *
 * Harvested from the owner's Virtual World game (room/movers.ts, 2026-12-14)
 * and made generic. Furniture is not a mover: it is part of the room.
 */
import type { PlacePrint } from './place-print.ts';
/** PASCAL VOC classes (DeepLab v3) that move about. */
export declare const MOVER_LABELS: string[];
/** 1 = mover, row by row. Any size: lookups are by fraction of the picture. */
export interface MoverMask {
    w: number;
    h: number;
    data: Uint8Array;
}
/** Which classes of a segmenter are movers (by label, case-insensitive). */
export declare function moverClasses(labels: string[], movers?: string[]): boolean[];
/** A mover mask from a category mask. */
export declare function moverMask(categories: ArrayLike<number>, w: number, h: number, isMover: boolean[]): MoverMask;
/** Grows the mask by `r` cells (square): edges of people blur into the background. */
export declare function dilateMask(m: MoverMask, r: number): MoverMask;
/** Is pixel (x, y) of a `frameW` × `frameH` picture on a mover? */
export declare function onMover(m: MoverMask, x: number, y: number, frameW: number, frameH: number): boolean;
/** The print without the corners on movers. `frameW/H`: size of the image the print's corners are in. */
export declare function stripMovers(p: PlacePrint, mask: MoverMask, frameW: number, frameH: number, grow?: number): PlacePrint & {
    removed: number;
};
