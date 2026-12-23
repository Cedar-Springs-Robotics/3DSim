import { describe, expect, it } from 'vitest';
import { GHOST_STORAGE_KEY, GhostRecorder } from '../src/training/ghostRecorder';
import type { StorageLike } from '../src/training/trainingManager';

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
}

describe('GhostRecorder — 10 Hz Training Drill PB Ghost Recording & Playback', () => {
  it('records at 10 Hz, saves on new Personal Best, and interpolates pose & wrapped heading smoothly', () => {
    const storage = createMemoryStorage();
    const rec1 = new GhostRecorder(storage);
    rec1.startDrill('figure8');

    // Feed 50 Hz frames for 0.5s — should downsample cleanly to ~10 Hz (6 samples at 0.0..0.5)
    for (let i = 0; i <= 25; i++) {
      const t = i * 0.02;
      const heading = i < 12 ? 170 + i : -175 + (i - 12); // crosses ±180 wraparound
      rec1.recordSample(t, 2.0 + t * 4.0, 4.115 + t * 1.0, heading);
    }

    expect(rec1.getState().recordingSamples).toBeGreaterThanOrEqual(5);
    expect(rec1.getState().recordingSamples).toBeLessThanOrEqual(7);

    // Non-PB finish does NOT persist
    expect(rec1.commitIfPersonalBest('figure8', 25.0, false)).toBe(false);
    expect(rec1.hasTrack('figure8')).toBe(false);

    // New PB finish persists to localStorage
    expect(rec1.commitIfPersonalBest('figure8', 14.2, true)).toBe(true);
    expect(rec1.hasTrack('figure8')).toBe(true);

    // Reload in fresh GhostRecorder and verify playback interpolation
    const rec2 = new GhostRecorder(storage);
    rec2.startDrill('figure8');
    const st = rec2.getState();
    expect(st.active).toBe(true);
    expect(st.bestTimeSec).toBeCloseTo(14.2, 2);

    const midPose = rec2.samplePlayback(0.25);
    expect(midPose).not.toBeNull();
    expect(midPose!.x).toBeCloseTo(3.0, 1);
    expect(midPose!.y).toBeCloseTo(4.365, 1);
    // Shortest-angle interpolation across ±180° must stay near ±180°, never jumping through 0°!
    expect(Math.abs(midPose!.headingDeg)).toBeGreaterThan(150);

    rec2.clearAll();
    expect(rec2.hasTrack('figure8')).toBe(false);
  });

  it('sanitizes corrupt JSON and rejects prototype-pollution keys on load', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      GHOST_STORAGE_KEY,
      JSON.stringify({
        ['__proto__']: { totalSec: 5, samples: [[0, 1, 1, 0], [1, 2, 2, 0]] },
        constructor: { totalSec: 5, samples: [[0, 1, 1, 0], [1, 2, 2, 0]] },
        badDrill: { totalSec: 5, samples: [[0, 1, 1, 0], [1, 2, 2, 0]] },
        figure8: { totalSec: -3, samples: [[0, 1, 1, 0], [1, 2, 2, 0]] },
        'box-dock': { totalSec: 12.5, samples: [[0, 2, 4, 0], [0.5, 4, 5, 90]] },
      }),
    );

    const rec = new GhostRecorder(storage);
    expect(rec.hasTrack('figure8')).toBe(false);
    expect(rec.hasTrack('box-dock')).toBe(true);
    expect(({} as Record<string, unknown>).totalSec).toBeUndefined();
  });
});
