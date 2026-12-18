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
  const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (!phone) return 2;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency ?? 4;
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    gpu = String((ext && gl?.getParameter(ext.UNMASKED_RENDERER_WEBGL)) ?? '');
  } catch {
    /* no WebGL info */
  }
  // Older and entry Mali / Adreno 5xx / PowerVR: the budget tier.
  if (/Mali-G(5\d|7[0-2])\b|Mali-T|Adreno \(TM\) [1-5]\d\d|PowerVR/i.test(gpu) || mem <= 3 || cores <= 4) return 0;
  if (/Adreno \(TM\) 6[0-4]\d|Mali-G7[6-8]/i.test(gpu) || mem <= 4) return 1;
  return 2;
}

/** Share of the usual resolution drawn when even the lowest tier is too slow. */
const RENDER_SCALES = [1, 0.85, 0.7] as const;

export class QualityState {
  tier: Tier;
  private scaleStep = 0;

  private readonly listeners = new Set<(t: Tier) => void>();
  private slow = 0;
  private fast = 0;
  private sampled = 0;

  constructor(tier: Tier = guessTier()) {
    this.tier = tier;
  }

  /** Resolution multiplier: below 1 only after the lowest tier still dropped frames. Not remembered. */
  get renderScale(): number {
    return RENDER_SCALES[this.scaleStep]!;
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
   * Fed with every frame time. Two seconds of frames slower than ~22 fps
   * steps the tier down (and remembers it for next time); it never steps up
   * by itself, so the picture does not flicker between looks. On the lowest
   * tier the resolution goes down instead.
   */
  frame(ms: number, capMs: number): void {
    if (ms <= 0 || ms > 500) return;
    this.sampled += ms;
    const budget = Math.max(45, capMs * 1.35);
    if (ms > budget) this.slow += ms;
    else this.fast += ms;
    if (this.sampled < 2000) return;
    const share = this.slow / this.sampled;
    this.sampled = this.slow = this.fast = 0;
    if (share <= 0.5) return;
    if (this.tier > 0) this.set((this.tier - 1) as Tier, true);
    else if (this.scaleStep < RENDER_SCALES.length - 1) {
      this.scaleStep++;
      for (const fn of this.listeners) fn(this.tier);
    }
  }
}

export const Quality = new QualityState();
