import { wrapAngleDeg } from '../core/axisConverter';
import type { GhostPose, GhostStateSnapshot } from '../core/types';
import { SCENARIO_BY_ID, type ScenarioId } from './scenarios';
import type { StorageLike } from './trainingManager';

export interface GhostSample {
  t: number;
  x: number;
  y: number;
  headingDeg: number;
}

export interface GhostTrack {
  scenarioId: Exclude<ScenarioId, 'free'>;
  totalSec: number;
  samples: GhostSample[];
}

export const GHOST_STORAGE_KEY = 'frc_sim_ghosts_v1';
export const GHOST_SCOPED_STORAGE_PREFIX = 'frc_web_sim_ghost_v1';
const SAMPLE_INTERVAL_SEC = 0.1; // 10 Hz sampling
const MAX_SAMPLES_PER_TRACK = 3000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && 'localStorage' in window && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted storage environments
  }
  return null;
}

/**
 * Records robot pose at 10 Hz during Training Drills and plays back the saved
 * Personal Best ghost track with smooth linear + shortest-angle interpolation.
 */
export class GhostRecorder {
  private storage: StorageLike | null;
  private userScope = 'guest';
  private savedTracks = new Map<Exclude<ScenarioId, 'free'>, GhostTrack>();

  private activeScenarioId: Exclude<ScenarioId, 'free'> | null = null;
  private recordedSamples: GhostSample[] = [];
  private playbackTrack: GhostTrack | null = null;
  private currentPlaybackPose: GhostPose | null = null;

  constructor(storage?: StorageLike | null) {
    this.storage = storage === undefined ? getDefaultStorage() : storage;
    this.loadTracks();
  }

  private getScopedStorageKey(): string {
    return `${GHOST_SCOPED_STORAGE_PREFIX}:${this.userScope}`;
  }

  public getUserScope(): string {
    return this.userScope;
  }

  public setUserScope(userId: string | null): void {
    const scope = userId && userId.trim() ? userId.trim() : 'guest';
    this.userScope = scope;
    this.savedTracks.clear();
    this.playbackTrack = null;
    this.currentPlaybackPose = null;
    this.loadTracks();
    if (this.activeScenarioId) {
      this.playbackTrack = this.savedTracks.get(this.activeScenarioId) ?? null;
    }
  }

  private loadTracks(): void {
    if (!this.storage) return;
    try {
      let raw = this.storage.getItem(this.getScopedStorageKey());
      if (raw === null && this.userScope === 'guest') {
        raw = this.storage.getItem(GHOST_STORAGE_KEY);
      }
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;

      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (FORBIDDEN_KEYS.has(k) || !SCENARIO_BY_ID.has(k as Exclude<ScenarioId, 'free'>)) {
          continue;
        }
        const track = this.validateTrack(k as Exclude<ScenarioId, 'free'>, v);
        if (track) {
          this.savedTracks.set(track.scenarioId, track);
        }
      }
    } catch {
      // Ignore corrupt storage data
    }
  }

  private validateTrack(
    scenarioId: Exclude<ScenarioId, 'free'>,
    raw: unknown,
  ): GhostTrack | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as { totalSec?: unknown; samples?: unknown };
    if (typeof obj.totalSec !== 'number' || !Number.isFinite(obj.totalSec) || obj.totalSec <= 0) {
      return null;
    }
    if (!Array.isArray(obj.samples) || obj.samples.length < 2) return null;

    const samples: GhostSample[] = [];
    let lastT = -1;
    const limit = Math.min(obj.samples.length, MAX_SAMPLES_PER_TRACK);
    for (let i = 0; i < limit; i++) {
      const item = obj.samples[i];
      let t: number;
      let x: number;
      let y: number;
      let headingDeg: number;

      // Support compact tuple format `[t, x, y, headingDeg]` and object format `{ t, x, y, headingDeg }`
      if (Array.isArray(item) && item.length >= 4) {
        t = Number(item[0]);
        x = Number(item[1]);
        y = Number(item[2]);
        headingDeg = Number(item[3]);
      } else if (item && typeof item === 'object') {
        const s = item as Record<string, unknown>;
        t = Number(s.t);
        x = Number(s.x);
        y = Number(s.y);
        headingDeg = Number(s.headingDeg);
      } else {
        continue;
      }

      if (
        !Number.isFinite(t) ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(headingDeg) ||
        t < 0 ||
        t < lastT
      ) {
        continue;
      }
      lastT = t;
      samples.push({ t, x, y, headingDeg });
    }

    if (samples.length < 2) return null;
    return {
      scenarioId,
      totalSec: Number(obj.totalSec.toFixed(3)),
      samples,
    };
  }

  private saveTracks(): void {
    if (!this.storage) return;
    try {
      const serialized: Record<
        string,
        { totalSec: number; samples: Array<[number, number, number, number]> }
      > = {};
      for (const [id, track] of this.savedTracks.entries()) {
        serialized[id] = {
          totalSec: track.totalSec,
          samples: track.samples.map((s) => [s.t, s.x, s.y, s.headingDeg]),
        };
      }
      this.storage.setItem(this.getScopedStorageKey(), JSON.stringify(serialized));
    } catch {
      // Ignore quota / security errors
    }
  }

  public startDrill(scenarioId: ScenarioId): void {
    this.recordedSamples = [];
    this.currentPlaybackPose = null;
    if (scenarioId === 'free' || !SCENARIO_BY_ID.has(scenarioId)) {
      this.activeScenarioId = null;
      this.playbackTrack = null;
      return;
    }
    this.activeScenarioId = scenarioId;
    this.playbackTrack = this.savedTracks.get(scenarioId) ?? null;
    if (this.playbackTrack && this.playbackTrack.samples.length > 0) {
      const first = this.playbackTrack.samples[0];
      this.currentPlaybackPose = { x: first.x, y: first.y, headingDeg: first.headingDeg };
    }
  }

  public stop(): void {
    this.activeScenarioId = null;
    this.recordedSamples = [];
    this.playbackTrack = null;
    this.currentPlaybackPose = null;
  }

  public recordSample(elapsedSec: number, x: number, y: number, headingDeg: number): void {
    if (!this.activeScenarioId) return;
    if (
      !Number.isFinite(elapsedSec) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(headingDeg)
    ) {
      return;
    }
    if (this.recordedSamples.length >= MAX_SAMPLES_PER_TRACK) return;

    const last = this.recordedSamples[this.recordedSamples.length - 1];
    if (!last || elapsedSec - last.t >= SAMPLE_INTERVAL_SEC - 1e-4) {
      this.recordedSamples.push({
        t: Number(Math.max(0, elapsedSec).toFixed(3)),
        x: Number(x.toFixed(3)),
        y: Number(y.toFixed(3)),
        headingDeg: Number(wrapAngleDeg(headingDeg).toFixed(1)),
      });
    }
  }

  /**
   * Interpolates the saved PB ghost track at `elapsedSec` using shortest-angle heading lerp.
   */
  public samplePlayback(elapsedSec: number): GhostPose | null {
    const track = this.playbackTrack;
    if (!track || track.samples.length === 0) {
      this.currentPlaybackPose = null;
      return null;
    }

    const samples = track.samples;
    if (elapsedSec <= samples[0].t) {
      const s = samples[0];
      this.currentPlaybackPose = { x: s.x, y: s.y, headingDeg: s.headingDeg };
      return this.currentPlaybackPose;
    }

    const last = samples[samples.length - 1];
    if (elapsedSec >= last.t) {
      this.currentPlaybackPose = { x: last.x, y: last.y, headingDeg: last.headingDeg };
      return this.currentPlaybackPose;
    }

    // Binary search for bracketing samples
    let lo = 0;
    let hi = samples.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (samples[mid].t <= elapsedSec) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const a = samples[lo];
    const b = samples[hi];
    const span = b.t - a.t;
    const alpha = span > 1e-6 ? Math.max(0, Math.min(1, (elapsedSec - a.t) / span)) : 0;
    const deltaH = wrapAngleDeg(b.headingDeg - a.headingDeg);

    this.currentPlaybackPose = {
      x: a.x + (b.x - a.x) * alpha,
      y: a.y + (b.y - a.y) * alpha,
      headingDeg: wrapAngleDeg(a.headingDeg + deltaH * alpha),
    };
    return this.currentPlaybackPose;
  }

  /**
   * Saves the recorded track to storage whenever a drill finishes with a new Personal Best.
   */
  public commitIfPersonalBest(
    scenarioId: ScenarioId,
    totalSec: number,
    isNewPersonalBest: boolean,
    finalPose?: { elapsedSec: number; x: number; y: number; headingDeg: number },
  ): boolean {
    if (!isNewPersonalBest || scenarioId === 'free' || !SCENARIO_BY_ID.has(scenarioId)) {
      return false;
    }
    if (!Number.isFinite(totalSec) || totalSec <= 0) return false;

    if (finalPose && this.recordedSamples.length < MAX_SAMPLES_PER_TRACK) {
      const last = this.recordedSamples[this.recordedSamples.length - 1];
      if (!last || finalPose.elapsedSec > last.t + 1e-3) {
        this.recordedSamples.push({
          t: Number(Math.max(0, finalPose.elapsedSec).toFixed(3)),
          x: Number(finalPose.x.toFixed(3)),
          y: Number(finalPose.y.toFixed(3)),
          headingDeg: Number(wrapAngleDeg(finalPose.headingDeg).toFixed(1)),
        });
      }
    }

    if (this.recordedSamples.length < 2) return false;

    const track: GhostTrack = {
      scenarioId,
      totalSec: Number(totalSec.toFixed(3)),
      samples: this.recordedSamples.map((s) => ({ ...s })),
    };
    this.savedTracks.set(scenarioId, track);
    this.saveTracks();
    return true;
  }

  public hasTrack(scenarioId: ScenarioId): boolean {
    if (scenarioId === 'free') return false;
    return this.savedTracks.has(scenarioId);
  }

  public getTrack(scenarioId: ScenarioId): GhostTrack | null {
    if (scenarioId === 'free') return null;
    const t = this.savedTracks.get(scenarioId);
    return t ? { ...t, samples: t.samples.map((s) => ({ ...s })) } : null;
  }

  public clearAll(): void {
    this.savedTracks.clear();
    this.playbackTrack = null;
    this.currentPlaybackPose = null;
    this.saveTracks();
  }

  public getState(): GhostStateSnapshot {
    return {
      active: this.playbackTrack !== null && this.activeScenarioId !== null,
      scenarioId: this.activeScenarioId,
      bestTimeSec: this.playbackTrack ? this.playbackTrack.totalSec : null,
      sampleCount: this.playbackTrack ? this.playbackTrack.samples.length : 0,
      recordingSamples: this.recordedSamples.length,
      currentPose: this.currentPlaybackPose ? { ...this.currentPlaybackPose } : null,
    };
  }
}
