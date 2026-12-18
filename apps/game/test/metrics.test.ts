import { describe, expect, it } from 'vitest';
import { percentile, SessionMetrics } from '../src/metrics';

describe('session metrics', () => {
  it('percentiles', () => {
    expect(percentile([], 0.95)).toBe(0);
    expect(percentile([5, 1, 3, 2, 4], 0.5)).toBe(3);
    expect(percentile(Array.from({ length: 100 }, (_, i) => i + 1), 0.95)).toBe(95);
  });

  it('sums a session up in flat numbers', () => {
    const m = new SessionMetrics('ar', 0);
    // 1.2 s to the first frame, then 60 frames of 33 ms and 5 stutters (over 5%: they set p95).
    let t = 1200;
    for (let i = 0; i < 60; i++) m.frame(33.3, (t += 33.3));
    for (let i = 0; i < 5; i++) m.frame(120, (t += 120));
    m.floorMeasured(1200 + 900);
    m.ownFound('photo', 1200 + 4000);
    m.ownFound('marker', 1200 + 9000); // only the first find counts
    m.glide(0.8);
    m.searchEnded(true, 2500);
    m.searchEnded(false, 240000);
    m.segmented(14, 180);
    m.cell(120, true);
    m.cell(0, false);
    const s = m.summary(1200 + 60_000);
    expect(s).toMatchObject({
      kind: 'ar', start_ms: 1233, floor_ms: 867, find_ms: 3967, find_via: 'photo',
      jank: 5, glides: 1, glide_m: 0.8, searches: 2, found: 1, search_ms: 2500,
      movers: 14, seg_ms: 180, cell_ms: 120, cell_fail: 1,
    });
    expect(s.ft_p95).toBe(120);
    expect(s.fps).toBeGreaterThan(20);
    expect(s.fps).toBeLessThan(30);
    expect(Object.values(s).every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))).toBe(true);
  });

  it('measures in-page tracking: rate, delay, losses', () => {
    const m = new SessionMetrics('armap', 0);
    for (let i = 0; i <= 40; i++) m.pose(60, 22, 1000 + i * 50);
    m.trackingState('initializing', 900);
    m.trackingState('tracking', 1000);
    m.trackingState('lost', 4000);
    m.trackingState('lost', 4500);
    m.trackingState('tracking', 6000);
    m.trackingState('lost', 9000);
    m.stall();
    expect(m.summary(10_000)).toMatchObject({ trk_fps: 20, trk_ms_p95: 22, lat_p50: 60, losses: 2, lost_s: 3, back_ms: 2000, stalls: 1 });
    // Modes without in-page tracking say nothing about it.
    expect(new SessionMetrics('ar', 0).summary(10_000)).toMatchObject({ trk_fps: null, lat_p50: null, losses: 0, lost_s: 0 });
  });

  it('ignores impossible frame times', () => {
    const m = new SessionMetrics('ar', 0);
    m.frame(0, 10);
    m.frame(-5, 20);
    m.frame(9999, 30);
    expect(m.summary(1000).jank).toBe(0);
  });
});
