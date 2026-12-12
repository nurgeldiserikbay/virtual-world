/**
 * Visual odometry (prototypes/visual-tracking, P0-07) as a pose provider of
 * MarkerSpatialSession. Game-agnostic: any web game with the VO tracker feeds
 * it the same way.
 *
 * Choice (within sdk-v1 / sdk-server-v1, no new public API): VO is the
 * platform's WORLD TRACKING, i.e. a STANDARD stream, not a sequence of LIGHT
 * marker fixes. The session frame is the VO odometry frame. The tracker
 * starts from the printed marker (or relocalises against a prior map), so its
 * frame already is the room / map frame: T_session_from_room is constant
 * (identity unless the room was bound with the marker elsewhere). Why not
 * RoomFix-per-frame in LIGHT: LIGHT drops the pose 300 ms after the marker
 * leaves view, which throws away exactly what VO adds.
 *
 * Mapping of the tracker output to the provider input (sdk-server-v1 §3):
 *   tracking / limited → world tracking / limited, fix ok (or conflict);
 *   initializing       → limited, no fix (nothing emitted before the first pose);
 *   lost               → lost: the session drops the room pose, and the next
 *                        pose opens a new epoch (the VO frame may have been
 *                        re-initialised).
 * Estimates stay uncalibrated: VO has no covariance yet.
 *
 * Camera: with VO there is no platform camera (no WebXR), so the game drives
 * its camera from the tracker's display pose, map ← camera in graphics axes
 * (−Z forward). `poseToEngine` turns it into the engine camera (+Z forward,
 * LH) with the same S as every other pose.
 */
import { type RigidPose } from './math.ts';
import type { FrameSample } from './session.ts';
/** Structural subset of visual-tracking's FrameOutput. */
export interface VoOutput {
    tMs: number;
    state: 'initializing' | 'tracking' | 'limited' | 'lost';
    /** map ← camera (graphics camera axes, −Z forward); null when not tracking. */
    pose: RigidPose | null;
    consistency: 'unverified' | 'consistent' | 'conflict';
}
export interface VoSourceOptions {
    /** T_vo_from_room: where the room (map) frame lies in the VO frame. Identity when the tracker's marker is the room origin. */
    roomInVo?: RigidPose;
}
/** One provider sample for MarkerSpatialSession.push(), from one tracker frame. */
export declare function voFrameSample(out: VoOutput, o?: VoSourceOptions): FrameSample;
/** Camera pose in the session frame (= VO frame), graphics axes; null when the tracker has none. */
export declare function voCameraPose(out: VoOutput): RigidPose | null;
