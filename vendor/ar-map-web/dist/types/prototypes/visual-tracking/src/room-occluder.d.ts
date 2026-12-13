/**
 * Occluder mesh from room geometry: real walls and furniture as one invisible
 * mesh that an engine draws first, writing only depth. Virtual objects behind
 * a real sofa or wall are then hidden and the camera picture shows through.
 *
 * Pure geometry, engine-free. Positions are in the ar-map map frame
 * (right-handed, +Y up) or, with handedness 'lh', in a left-handed engine
 * frame (z flipped, as sdk/web engine-frames vecToEngine). Triangles are not
 * meant to be culled: draw the mesh double-sided (back-face culling off),
 * colour writes off, before everything else.
 *
 * Harvested from the owner's Virtual World game (room occlusion, 2026-12-13)
 * and made generic.
 */
import type { RoomGeometry } from './room-geometry.ts';
export interface OccluderOptions {
    /** Walls are pushed back this far, m: a wall seen a few cm too close must not cut an object standing by it. Default 0.06. */
    wallBackoffM?: number;
    /** Obstacle boxes shrink this much on each side, m, for the same reason. Default 0.03. */
    obstacleShrinkM?: number;
    /** Wall height above the floor when no ceiling was seen, m. Default 2.5. */
    wallTopM?: number;
    /** 'rh' (default): map frame. 'lh': z flipped for left-handed engines (Babylon default, Unity). */
    handedness?: 'rh' | 'lh';
}
export interface OccluderMesh {
    /** x, y, z per vertex. */
    positions: Float32Array;
    /** Three vertex indices per triangle. */
    indices: Uint32Array;
    walls: number;
    boxes: number;
}
export declare function roomOccluderMesh(g: RoomGeometry, o?: OccluderOptions): OccluderMesh;
