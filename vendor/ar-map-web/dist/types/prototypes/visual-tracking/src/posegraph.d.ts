/**
 * Pose-graph correction of a keyframe chain (drift distribution after a
 * marker re-acquisition or a loop closure).
 *
 * Graph: keyframes k = 0..n linked by odometry edges (their relative poses as
 * the tracker estimated them). Node 0 is fixed (last pose known to be good:
 * made with the marker in view, or the keyframe the loop was matched to);
 * node n gets a strong prior — the reference pose found at re-acquisition
 * (marker or loop closure). Minimising Σ ‖log(Zᵢ⁻¹ Wᵢ⁻¹ Wᵢ₊₁)‖²_Σᵢ over the
 * chain with both ends fixed separates (small-angle, rotation first):
 *
 *  1. rotations: the end rotation error is spread over the edges in
 *     proportion to each edge's rotational variance (geodesic);
 *  2. translations, rotations held: a linear least-squares problem whose
 *     solution spreads the end position error over the edges in proportion
 *     to each edge's translational variance, after re-rotating every
 *     odometry step with the corrected rotation of its start node.
 *
 * Edge variance grows with the motion of the edge (drift grows with path and
 * rotation) plus a small constant per edge. This is the exact optimum of the
 * linearised chain problem; graphs with several loops at once would need
 * iterative Gauss–Newton (not needed while older keyframes are held fixed).
 */
import { type Rt } from './geometry.ts';
export interface ChainResult {
    /** Corrected cam_from_map of every node (node 0 unchanged, node n = target). */
    poses: Rt[];
    /** Per node: map-frame rigid correction D with X_new = D(X_old) for points attached to the node. */
    corrections: Rt[];
}
/**
 * Correct the chain `nodes` (cam_from_map, time order) so that node 0 stays
 * and the last node becomes `target`. With `freeEnd` only the target's
 * rotation is imposed (e.g. from the gyroscope): the odometry steps are
 * re-rotated and the end position follows from them (no translation gap).
 */
export declare function correctChain(nodes: readonly Rt[], target: Rt, o?: {
    freeEnd?: boolean;
}): ChainResult;
/** D with X_new = D(X_old) such that a point fixed in the camera of `old` stays fixed in the camera of `cur`: D = cur⁻¹ ∘ old. */
export declare function correctionOf(old: Rt, cur: Rt): Rt;
