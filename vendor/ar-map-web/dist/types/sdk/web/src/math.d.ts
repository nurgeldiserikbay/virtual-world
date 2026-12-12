/** Small vector/quaternion helpers shared by the adapter (no engine dependency). */
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
/** Rigid transform p_parent = R(q) p_child + t (spatial-frames-v1). */
export type RigidPose = {
    t: Vec3;
    q: Quat;
};
export declare function qRotate(q: Quat, v: Vec3): Vec3;
export declare function qMul(a: Quat, b: Quat): Quat;
export declare const finite: (xs: readonly number[]) => boolean;
/** Rejects non-finite values and non-unit quaternions (tolerance 1e-6, spatial-frames-v1). */
export declare function isRigid(p: RigidPose, tol?: number): boolean;
/** Angle in (-π, π]. */
export declare function normalizeAngle(a: number): number;
export declare const IDENTITY_POSE: RigidPose;
/** a ∘ b: T_x_from_z = T_x_from_y ∘ T_y_from_z. */
export declare function composePose(a: RigidPose, b: RigidPose): RigidPose;
/** T_y_from_x of T_x_from_y. */
export declare function invertPose(p: RigidPose): RigidPose;
