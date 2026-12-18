/**
 * Where a space stands relative to the printed ar-map marker, kept on this
 * phone: the next time the marker is seen, the tree is back on its spot.
 *
 * Stored as the platform defines poses (T_map_from_space: metres, right-handed,
 * +Y up, quaternion xyzw); the engine's axes appear only through the SDK's
 * conversion. Local only: nothing is sent anywhere, and it is no
 * replacement for the platform's server anchors.
 */
import { LOCAL_CONVENTION, poseFromEngine, poseToEngine, type RigidPose } from '@ar-map/sdk-web';

/** The space root in the game's world (Babylon axes); it only turns about the vertical. */
export interface SpacePose {
  x: number;
  z: number;
  yaw: number;
}

interface Stored {
  convention: string;
  t: [number, number, number];
  q: [number, number, number, number];
  at: number;
}

const KEY = 'vw.armap.anchors.v1';
/** Spaces remembered on one phone; the oldest go first. */
const MAX = 40;

const finite = (a: unknown, n: number): boolean => Array.isArray(a) && a.length === n && a.every((v) => Number.isFinite(v));

/** The space root in the marker frame. */
export function toMap(p: SpacePose): RigidPose {
  return poseFromEngine({ t: [p.x, 0, p.z], q: [0, Math.sin(p.yaw / 2), 0, Math.cos(p.yaw / 2)] }, 'lh');
}

export function fromMap(p: RigidPose): SpacePose {
  const e = poseToEngine(p, 'lh');
  return { x: e.t[0], z: e.t[2], yaw: 2 * Math.atan2(e.q[1], e.q[3]) };
}

export class MarkerAnchors {
  constructor(
    private readonly marker: { id: number; sizeM: number },
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage(),
  ) {}

  private key(spaceId: string): string {
    return `${this.marker.id}:${Math.round(this.marker.sizeM * 1000)}:${spaceId}`;
  }

  private all(): Record<string, Stored> {
    try {
      const v = JSON.parse(this.storage?.getItem(KEY) ?? '{}') as unknown;
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Stored>) : {};
    } catch {
      return {};
    }
  }

  load(spaceId: string): SpacePose | null {
    const s = this.all()[this.key(spaceId)];
    if (!s || s.convention !== LOCAL_CONVENTION || !finite(s.t, 3) || !finite(s.q, 4)) return null;
    return fromMap({ t: s.t, q: s.q });
  }

  save(spaceId: string, pose: SpacePose, now = Date.now()): void {
    if (![pose.x, pose.z, pose.yaw].every(Number.isFinite)) return;
    const m = toMap(pose);
    const all = this.all();
    all[this.key(spaceId)] = { convention: LOCAL_CONVENTION, t: [...m.t] as Stored['t'], q: [...m.q] as Stored['q'], at: now };
    const newest = Object.entries(all).sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0)).slice(0, MAX);
    try {
      this.storage?.setItem(KEY, JSON.stringify(Object.fromEntries(newest)));
    } catch {
      /* storage full or blocked: the tree is lined up by the marker and the compass next time */
    }
  }
}

function safeStorage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}
