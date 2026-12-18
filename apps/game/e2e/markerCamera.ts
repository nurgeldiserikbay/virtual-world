/**
 * A camera the test controls, in place of the browser's: it shows a synthetic
 * walk around the ar-map marker whose true camera poses are known
 * (fixtures/marker-walk.json), and can go dark, freeze or be taken away.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

const truth = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/marker-walk.json', import.meta.url)), 'utf8')) as { fps: number; frames: number[][] };
/** Marker of the video: id 7, 18 cm. */
export const WALK_MARKER = '7:18';

/** The true camera at second `s` of the walk, in the game's axes (z flipped). */
export function trueCamera(s: number): { pos: [number, number, number]; dir: [number, number, number] } {
  const f = truth.frames[Math.min(truth.frames.length - 1, Math.round(s * truth.fps))]!;
  return { pos: [f[0]!, f[1]!, -f[2]!], dir: [f[3]!, f[4]!, -f[5]!] };
}

interface Cam {
  dark: boolean;
  frozen: boolean;
  playTo(s: number, rate?: number): Promise<number>;
  seek(s: number): Promise<number>;
  end(): void;
}

export async function installMarkerCamera(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.src = '/e2e/fixtures/marker-walk.webm';
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
    const g = canvas.getContext('2d')!;
    let streams: MediaStream[] = [];
    const cam = {
      dark: false,
      frozen: false,
      /** Plays on to second `s` and holds there; resolves with the second shown. */
      playTo: async (s: number, rate = 0.5) => {
        // 15 pictures a second at half speed move as much per picture as a real 30 fps camera.
        v.playbackRate = rate;
        await v.play();
        await new Promise<void>((r) => {
          const t = setInterval(() => {
            if (v.currentTime < s && !v.ended) return;
            clearInterval(t);
            r();
          }, 10);
        });
        v.pause();
        return v.currentTime;
      },
      seek: async (s: number) => {
        await new Promise<void>((r) => {
          v.addEventListener('seeked', () => r(), { once: true });
          v.currentTime = s;
        });
        return v.currentTime;
      },
      end: () => {
        for (const s of streams)
          for (const t of s.getVideoTracks()) {
            t.stop();
            t.dispatchEvent(new Event('ended'));
          }
        streams = [];
      },
    };
    (window as unknown as { cam: typeof cam }).cam = cam;
    setInterval(() => {
      if (cam.frozen) return;
      if (cam.dark) {
        g.fillStyle = '#060606';
        g.fillRect(0, 0, 640, 480);
      } else if (v.readyState >= 2) g.drawImage(v, 0, 0);
    }, 66);
    navigator.mediaDevices.getUserMedia = async () => {
      const s = canvas.captureStream(15);
      streams.push(s);
      return s;
    };
  });
}

type W = { cam: Cam };
export const cam = {
  set: (page: Page, o: Partial<Pick<Cam, 'dark' | 'frozen'>>) => page.evaluate((x) => void Object.assign((window as unknown as W).cam, x), o),
  playTo: (page: Page, s: number, rate?: number) => page.evaluate(([x, r]) => (window as unknown as W).cam.playTo(x!, r), [s, rate] as [number, number | undefined]),
  seek: (page: Page, s: number) => page.evaluate((x) => (window as unknown as W).cam.seek(x), s),
  end: (page: Page) => page.evaluate(() => (window as unknown as W).cam.end()),
};
