import { beforeEach, describe, expect, it } from 'vitest';
import { cameraBusy, cameraJob, cameraJobStats, resetCameraJobs, setFpsSource, setInteracting } from '../src/cameraJobs';

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('camera jobs', () => {
  beforeEach(() => resetCameraJobs());

  it('runs one job at a time: a periodic job skips its turn, a one-off waits', async () => {
    let release!: () => void;
    const reloc = cameraJob('reloc', () => new Promise<string>((r) => (release = () => r('fix'))));
    expect(cameraBusy()).toBe('reloc');
    expect(await cameraJob('qr', async () => 'qr')).toBeNull();
    const photo = cameraJob('room-photo', async () => 'photo', { wait: true });
    await later(5);
    release();
    expect(await reloc).toBe('fix');
    expect(await photo).toBe('photo');
    expect(cameraBusy()).toBeNull();
    expect(cameraJobStats.qr).toEqual({ ran: 0, skipped: 1 });
  });

  it('background work waits while the player places an item, the hand mask does not', async () => {
    setInteracting(true);
    expect(await cameraJob('reloc', async () => 1)).toBeNull();
    expect(await cameraJob('nearby', async () => 1)).toBeNull();
    expect(await cameraJob('hand', async () => 1)).toBe(1);
    setInteracting(false);
    expect(await cameraJob('reloc', async () => 1)).toBe(1);
  });

  it('background work waits while the game is slow', async () => {
    let fps = 14;
    setFpsSource(() => fps);
    expect(await cameraJob('nearby', async () => 1)).toBeNull();
    expect(await cameraJob('room-photo', async () => 1)).toBe(1);
    fps = 30;
    expect(await cameraJob('nearby', async () => 1)).toBe(1);
  });

  it('a failing job frees the gate', async () => {
    await expect(cameraJob('qr', async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(cameraBusy()).toBeNull();
  });
});

describe('camera jobs in the background', () => {
  beforeEach(() => resetCameraJobs());

  it('no camera work while the game is hidden, not even a room photo', async () => {
    const g = globalThis as { document?: unknown };
    const had = g.document;
    g.document = { hidden: true };
    try {
      expect(await cameraJob('room-photo', async () => 1, { wait: true })).toBeNull();
      expect(await cameraJob('hand', async () => 1)).toBeNull();
    } finally {
      g.document = had;
    }
    expect(await cameraJob('hand', async () => 1)).toBe(1);
  });
});
