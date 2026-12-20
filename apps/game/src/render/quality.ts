import { safeStart } from '../bootGuard';

/**
 * How much the device can draw. Chosen once from what the browser tells us
 * about the GPU and the screen, then lowered on the fly if frames drop
 * (see `Quality.frame`). Everything expensive — shadows, bloom, particle
 * counts, fairy lights — asks this module instead of guessing.
 */
export type Tier = 0 | 1 | 2;

const KEY = 'vw-quality';

function guessTier(): Tier {
  try {
    const forced = new URLSearchParams(location.search).get('quality');
    if (forced === 'low') return 0;
    if (forced === 'mid') return 1;
    if (forced === 'high') return 2;
    const saved = localStorage.getItem(KEY);
    if (saved === '0' || saved === '1' || saved === '2') return Number(saved) as Tier;
  } catch {
    /* private mode */
  }
  if (!PHONE) return 2;
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    gpu = String((ext && gl?.getParameter(ext.UNMASKED_RENDERER_WEBGL)) ?? '');
  } catch {
    /* no WebGL info */
  }
  return phoneTier(gpu);
}

/**
 * Phones start low and earn the rich look only with a GPU known to carry it:
 * a phone that stutters on the menu is worse than one that looks a bit
 * plainer. Mid-range chips (Adreno 6xx/710, Mali-G68/G78…) get the middle tier.
 */
export function phoneTier(gpu: string): Tier {
  const adreno = /Adreno[^0-9]*(\d{3})/i.exec(gpu);
  if (adreno) {
    const n = Number(adreno[1]);
    if (n >= 730) return 2;
    // Adreno 618–699, 710, 720: mid-range Snapdragon 7xx and older flagships.
    return n >= 618 ? 1 : 0;
  }
  if (/Immortalis|Mali-G7[1-9]0|Mali-G9\d\d|Xclipse 9[2-9]\d|Apple/i.test(gpu)) return 2;
  if (/Mali-G(6[5-9]|7[6-8])\b|Mali-G6[1-9]0|Xclipse/i.test(gpu)) return 1;
  // Mali-G5x/G7x MP and older, PowerVR, unknown: the light tier.
  return 0;
}

const PHONE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Share of the tier's resolution drawn when even the lowest tier is too slow. */
const SCALE_STEPS = [1, 0.85, 0.7] as const;

export class QualityState {
  tier: Tier;
  private scaleStep = 0;
  private readonly listeners = new Set<(t: Tier) => void>();
  private sampled = 0;
  private frames = 0;

  constructor(tier: Tier = guessTier()) {
    // The last start froze the phone: the lightest look this time.
    this.tier = safeStart() ? 0 : tier;
    if (safeStart()) this.scaleStep = SCALE_STEPS.length - 1;
  }

  /** Particle budget multiplier for the current tier. */
  get particles(): number {
    return this.tier === 0 ? 0.35 : this.tier === 1 ? 0.7 : 1;
  }

  onChange(fn: (t: Tier) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  set(t: Tier, remember = false): void {
    if (t === this.tier) return;
    this.tier = t;
    if (remember) {
      try {
        localStorage.setItem(KEY, String(t));
      } catch {
        /* fine */
      }
    }
    for (const fn of this.listeners) fn(t);
  }

  /**
   * Pixels per CSS pixel the scene is drawn at (the screen's own density is
   * the limit). Lowered further, and not remembered, when the lowest tier
   * still drops frames.
   */
  get renderScale(): number {
    const base = !PHONE ? 2 : this.tier === 0 ? 1 : this.tier === 1 ? 1.25 : 1.5;
    return base * SCALE_STEPS[this.scaleStep]!;
  }

  /**
   * Fed with every frame time. If two seconds of frames average well over the
   * budget (e.g. under ~22 fps when aiming for 30), the tier steps down and is
   * remembered for next time. It never steps up by itself, so the picture does
   * not flicker between looks. On the lowest tier the resolution goes down instead.
   */
  frame(ms: number, capMs: number, now = performance.now()): void {
    if (ms <= 0 || ms > 1000 || (typeof document !== 'undefined' && document.hidden)) return;
    this.sampled += ms;
    this.frames++;
    if (this.sampled < 2000) return;
    const avg = this.sampled / this.frames;
    this.sampled = this.frames = 0;
    // The first seconds include loading: skip them.
    if (now < 8000) return;
    const budget = Math.max(capMs || 1000 / 45, 1000 / 60) * 1.35;
    if (avg <= budget) return;
    if (this.tier > 0) this.set((this.tier - 1) as Tier, true);
    else if (this.scaleStep < SCALE_STEPS.length - 1) {
      this.scaleStep++;
      for (const fn of this.listeners) fn(this.tier);
    }
  }
}

export const Quality = new QualityState();
