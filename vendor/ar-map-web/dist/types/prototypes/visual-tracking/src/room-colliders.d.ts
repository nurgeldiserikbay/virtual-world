/**
 * Physics colliders from room geometry: the real floor, walls and furniture as
 * plain boxes that any engine can make into static colliders (Babylon/Havok,
 * Unity PhysX, cannon, Rapier...). Virtual objects then fall onto the real
 * floor, bounce off real walls and stop at a real sofa.
 *
 * Boxes (not a triangle mesh) because every physics engine has a cheap, stable
 * box collider, and walls/furniture in room-geometry-v0 already are boxes.
 * Engine-free; positions in the ar-map map frame (RH, +Y up) or, with
 * handedness 'lh', in a left-handed engine frame (z flipped, as sdk/web
 * engine-frames vecToEngine; rotations as quatToEngine).
 */
import type { RoomGeometry } from './room-geometry.ts';
import type { Vec3 } from './geometry.ts';
export interface ColliderOptions {
    /** Wall and floor slab thickness, m (behind the surface, outside the room). Default 0.2. */
    thicknessM?: number;
    /** Walls extend this far past their seen ends, m (corners close). Default 0.15. */
    wallExtendM?: number;
    /** Obstacle boxes grow this much on each side, m: objects must not sink into a real sofa. Default 0.02. */
    obstacleGrowM?: number;
    /** Wall height above the floor when no ceiling was seen, m. Default 2.5. */
    wallTopM?: number;
    /** Margin of the floor slab past the walls / obstacles seen, m. Default 1. */
    floorMarginM?: number;
    /** 'rh' (default): map frame. 'lh': z flipped for left-handed engines (Babylon default, Unity). */
    handedness?: 'rh' | 'lh';
}
export interface BoxCollider {
    kind: 'floor' | 'wall' | 'obstacle' | 'ceiling';
    center: Vec3;
    /** Half sizes along the box's own x (length), y (height), z (depth). */
    halfExtents: Vec3;
    /** Rotation about +Y, radians, in the output frame: local +x maps to (cos, 0, −sin). */
    yawRad: number;
    /** The same rotation as a quaternion (x, y, z, w). */
    rotation: [number, number, number, number];
}
export declare function roomColliders(g: RoomGeometry, o?: ColliderOptions): BoxCollider[];
/** Is a point inside a box collider (same frame as the collider)? For tests and simple engines. */
export declare function insideBox(b: BoxCollider, p: Vec3): boolean;
