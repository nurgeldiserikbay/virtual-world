/**
 * Small game sounds synthesised with WebAudio: no files to download.
 * Muting is remembered on the device.
 */
export type Sfx = 'tap' | 'pop' | 'coin' | 'reward' | 'whoosh' | 'error' | 'start' | 'select';

const MUTE_KEY = 'vw:muted';

class SoundBox {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  muted = readMuted();

  /** Browsers only allow audio after a gesture: call from a tap handler. */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    try {
      localStorage.setItem(MUTE_KEY, m ? '1' : '0');
    } catch {
      /* private mode */
    }
  }

  play(name: Sfx): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + 0.005;
    switch (name) {
      case 'tap':
        this.tone(880, t, 0.05, 'sine', 0.25);
        break;
      case 'select':
        this.tone(660, t, 0.06, 'triangle', 0.3);
        this.tone(990, t + 0.05, 0.07, 'triangle', 0.25);
        break;
      case 'pop':
        this.sweep(260, 920, t, 0.09, 'sine', 0.6);
        this.tone(1320, t + 0.07, 0.08, 'triangle', 0.15);
        break;
      case 'coin':
        this.tone(988, t, 0.07, 'square', 0.12);
        this.tone(1319, t + 0.07, 0.18, 'square', 0.12);
        break;
      case 'reward':
        [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, t + i * 0.08, 0.16, 'triangle', 0.3));
        break;
      case 'whoosh':
        this.sweep(900, 180, t, 0.18, 'sawtooth', 0.08);
        break;
      case 'error':
        this.tone(196, t, 0.09, 'square', 0.12);
        this.tone(147, t + 0.11, 0.14, 'square', 0.12);
        break;
      case 'start':
        // A little sleigh-bell jingle.
        [1047, 1319, 1568, 2093].forEach((f, i) => this.bell(f, t + i * 0.09));
        break;
    }
  }

  private tone(freq: number, t: number, dur: number, type: OscillatorType, vol: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private sweep(from: number, to: number, t: number, dur: number, type: OscillatorType, vol: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private bell(freq: number, t: number): void {
    this.tone(freq, t, 0.35, 'sine', 0.22);
    this.tone(freq * 2.76, t, 0.12, 'sine', 0.06);
  }
}

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export const sfx = new SoundBox();

/** A short buzz on phones that support it. */
export function haptic(ms = 12): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* not supported */
  }
}
