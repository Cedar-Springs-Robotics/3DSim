import { wrapAngleDeg } from '../core/axisConverter';
import { ROBOT_BUMPER_HALF_M } from '../core/constants';
import {
  evaluateMedal,
  getNextScenarioId,
  getScenarioDefinition,
  listScenarioMetadata,
  SCENARIO_BY_ID,
  type DifficultyTier,
  type MedalTier,
  type ScenarioDefinition,
  type ScenarioId,
  type ScenarioMetadata,
} from './scenarios';

export type ScenarioStatus = 'idle' | 'countdown' | 'running' | 'completed';

export const DEFAULT_DRILL_COUNTDOWN_SEC = 3.0;
const GO_FLASH_DURATION_SEC = 0.65;

export interface ActiveTargetInfo {
  kind: 'gate' | 'dock' | 'spin' | 'zone';
  label: string;
  wpiX: number;
  wpiY: number;
  headingDeg?: number;
  radiusM?: number;
}

export interface DefenderLiveState {
  id: string;
  wpiX: number;
  wpiY: number;
  headingDeg: number;
  vy: number;
}

export interface PersonalBestRecord {
  bestTimeSec: number;
  medal: MedalTier;
  attempts?: number;
  updatedAt?: string;
}

export interface TrainingPieceInput {
  id: string;
  wpiX: number;
  wpiY: number;
}

export interface TrainingRobotInput {
  wpiX: number;
  wpiY: number;
  headingDeg: number;
  speedMps: number;
}

export interface TrainingStateSnapshot {
  id: ScenarioId;
  title: string;
  difficulty: DifficultyTier | null;
  status: ScenarioStatus;
  countdownRemainingSec: number;
  goFlashSec: number;
  elapsedSec: number;
  penaltySec: number;
  totalSec: number;
  progressIndex: number;
  progressTotal: number;
  progressLabel: string;
  dockHoldProgress: number;
  dockAligned: boolean;
  cumulativeSpinDeg: number;
  requiredSpinDeg: number;
  scoredPieces: number;
  requiredPieces: number;
  scoredPieceIds: string[];
  penaltyCount: number;
  lastPenaltyReason: string | null;
  penaltyFlashSec: number;
  medal: MedalTier;
  isNewPersonalBest: boolean;
  personalBests: Partial<Record<ScenarioId, PersonalBestRecord>>;
  activeTarget: ActiveTargetInfo | null;
  defenders: DefenderLiveState[];
  coachingTip: string;
  nextScenarioId: ScenarioId | null;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const PB_STORAGE_KEY = 'frc_web_sim_training_pbs_v1';
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && 'localStorage' in window && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // localStorage blocked or unavailable (e.g. sandboxed iframe / Node)
  }
  return null;
}

/**
 * Pure deterministic FRC Driver Training state machine (zero Three.js / DOM dependency).
 * Handles all 6 progressive drills + Free Practice, timing, penalties with cooldowns,
 * precision docking hold timers, cumulative spin tracking, game-piece scoring,
 * defender patrol kinematics, medal grading, and safe PB persistence.
 */
export class TrainingManager {
  private storage: StorageLike | null;
  private userScope = 'guest';
  private personalBests: Partial<Record<ScenarioId, PersonalBestRecord>> = {};

  private activeScenario: ScenarioDefinition | null = null;
  private status: ScenarioStatus = 'idle';
  private countdownRemainingSec = 0;
  private goFlashSec = 0;
  private elapsedSec = 0;
  private penaltySec = 0;
  private penaltyCount = 0;
  private lastPenaltyReason: string | null = null;
  private penaltyFlashSec = 0;

  // Progress trackers
  private gateIndex = 0;
  private dockIndex = 0;
  private dockHoldSec = 0;
  private dockAligned = false;
  private cumulativeSpinDeg = 0;
  private hasPrevHeading = false;
  private prevHeadingDeg = 0;
  private scoredPieceIds = new Set<string>();

  // Per-obstacle penalty cooldown clocks (remaining seconds)
  private obstacleCooldowns = new Map<string, number>();

  // Patrolling defender states
  private defenders: DefenderLiveState[] = [];

  // Completion results
  private medal: MedalTier = 'none';
  private isNewPersonalBest = false;

  constructor(storage?: StorageLike | null) {
    this.storage = storage === undefined ? getDefaultStorage() : storage;
    this.loadPersonalBests();
  }

  private getScopedStorageKey(): string {
    return `${PB_STORAGE_KEY}:${this.userScope}`;
  }

  public getUserScope(): string {
    return this.userScope;
  }

  public setUserScope(userId: string | null): void {
    const scope = userId && userId.trim() ? userId.trim() : 'guest';
    this.userScope = scope;
    this.personalBests = {};
    this.isNewPersonalBest = false;
    this.loadPersonalBests();
  }

  private loadPersonalBests(): void {
    if (!this.storage) return;
    try {
      let raw = this.storage.getItem(this.getScopedStorageKey());
      if (raw === null && this.userScope === 'guest') {
        raw = this.storage.getItem(PB_STORAGE_KEY);
      }
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (FORBIDDEN_KEYS.has(k) || !SCENARIO_BY_ID.has(k as Exclude<ScenarioId, 'free'>)) {
          continue;
        }
        if (
          v &&
          typeof v === 'object' &&
          typeof (v as PersonalBestRecord).bestTimeSec === 'number' &&
          Number.isFinite((v as PersonalBestRecord).bestTimeSec) &&
          (v as PersonalBestRecord).bestTimeSec > 0 &&
          (v as PersonalBestRecord).bestTimeSec <= 86400
        ) {
          const rec = v as PersonalBestRecord;
          const validMedal: MedalTier =
            rec.medal === 'gold' || rec.medal === 'silver' || rec.medal === 'bronze'
              ? rec.medal
              : 'none';
          const pb: PersonalBestRecord = {
            bestTimeSec: Number(rec.bestTimeSec.toFixed(3)),
            medal: validMedal,
          };
          if (typeof rec.attempts === 'number' && Number.isInteger(rec.attempts) && rec.attempts > 0) {
            pb.attempts = rec.attempts;
          }
          if (typeof rec.updatedAt === 'string' && rec.updatedAt.length > 0) {
            pb.updatedAt = rec.updatedAt;
          }
          this.personalBests[k as ScenarioId] = pb;
        }
      }
    } catch {
      // Ignore corrupt storage data
    }
  }

  private savePersonalBests(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.getScopedStorageKey(), JSON.stringify(this.personalBests));
    } catch {
      // Ignore storage quota or security errors
    }
  }

  /**
   * Merges remote PBs from `sim_server` into local state keeping faster times.
   * Returns `true` if local had any valid PB that was absent or strictly faster than remote.
   */
  public mergeRemotePBs(remotePBs: Record<string, PersonalBestRecord> | null | undefined): boolean {
    let localHasFaster = false;
    const validRemote = new Map<Exclude<ScenarioId, 'free'>, PersonalBestRecord>();

    if (remotePBs && typeof remotePBs === 'object' && !Array.isArray(remotePBs)) {
      for (const [k, v] of Object.entries(remotePBs)) {
        if (FORBIDDEN_KEYS.has(k) || !SCENARIO_BY_ID.has(k as Exclude<ScenarioId, 'free'>)) {
          continue;
        }
        if (
          v &&
          typeof v === 'object' &&
          typeof v.bestTimeSec === 'number' &&
          Number.isFinite(v.bestTimeSec) &&
          v.bestTimeSec > 0 &&
          v.bestTimeSec <= 86400
        ) {
          const validMedal: MedalTier =
            v.medal === 'gold' || v.medal === 'silver' || v.medal === 'bronze' ? v.medal : 'none';
          validRemote.set(k as Exclude<ScenarioId, 'free'>, {
            bestTimeSec: Number(v.bestTimeSec.toFixed(3)),
            medal: validMedal,
            attempts:
              typeof v.attempts === 'number' && Number.isInteger(v.attempts) && v.attempts > 0
                ? v.attempts
                : 1,
            updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : new Date().toISOString(),
          });
        }
      }
    }

    for (const [id, remote] of validRemote.entries()) {
      const local = this.personalBests[id];
      if (!local) {
        this.personalBests[id] = { ...remote };
      } else if (remote.bestTimeSec < local.bestTimeSec) {
        this.personalBests[id] = {
          bestTimeSec: remote.bestTimeSec,
          medal: remote.medal,
          attempts: Math.max(local.attempts ?? 1, remote.attempts ?? 1),
          updatedAt: remote.updatedAt,
        };
      } else if (local.bestTimeSec < remote.bestTimeSec) {
        localHasFaster = true;
      }
    }

    for (const [id, local] of Object.entries(this.personalBests)) {
      if (!local || id === 'free') continue;
      if (!validRemote.has(id as Exclude<ScenarioId, 'free'>)) {
        localHasFaster = true;
      }
    }

    this.savePersonalBests();
    return localHasFaster;
  }

  public exportPBs(): Record<
    string,
    { bestTimeSec: number; medal: MedalTier; attempts: number; updatedAt: string }
  > {
    const out: Record<
      string,
      { bestTimeSec: number; medal: MedalTier; attempts: number; updatedAt: string }
    > = {};
    const nowIso = new Date().toISOString();
    for (const [id, rec] of Object.entries(this.personalBests)) {
      if (!rec || id === 'free' || !SCENARIO_BY_ID.has(id as Exclude<ScenarioId, 'free'>)) {
        continue;
      }
      out[id] = {
        bestTimeSec: Number(rec.bestTimeSec.toFixed(3)),
        medal: rec.medal,
        attempts: rec.attempts ?? 1,
        updatedAt: rec.updatedAt ?? nowIso,
      };
    }
    return out;
  }

  public listScenarios(): ScenarioMetadata[] {
    return listScenarioMetadata();
  }

  public getActiveScenario(): ScenarioDefinition | null {
    return this.activeScenario;
  }

  public getActiveId(): ScenarioId {
    return this.activeScenario ? this.activeScenario.id : 'free';
  }

  public startScenario(id: ScenarioId, countdownSec = 0): ScenarioDefinition | null {
    if (id === 'free') {
      this.stopScenario();
      return null;
    }
    const def = getScenarioDefinition(id);
    if (!def) {
      throw new Error(`Unknown training scenario: ${id}`);
    }

    const cleanCountdown =
      Number.isFinite(countdownSec) && countdownSec > 0 ? Math.min(countdownSec, 10) : 0;

    this.activeScenario = def;
    this.status = cleanCountdown > 0 ? 'countdown' : 'running';
    this.countdownRemainingSec = cleanCountdown;
    this.goFlashSec = 0;
    this.elapsedSec = 0;
    this.penaltySec = 0;
    this.penaltyCount = 0;
    this.lastPenaltyReason = null;
    this.penaltyFlashSec = 0;

    this.gateIndex = 0;
    this.dockIndex = 0;
    this.dockHoldSec = 0;
    this.dockAligned = false;
    this.cumulativeSpinDeg = 0;
    this.hasPrevHeading = true;
    this.prevHeadingDeg = def.startPose.headingDeg;
    this.scoredPieceIds.clear();
    this.obstacleCooldowns.clear();
    this.medal = 'none';
    this.isNewPersonalBest = false;

    this.defenders = this.computeDefenderStates(def, 0);
    return def;
  }

  public stopScenario(): void {
    this.activeScenario = null;
    this.status = 'idle';
    this.countdownRemainingSec = 0;
    this.goFlashSec = 0;
    this.elapsedSec = 0;
    this.penaltySec = 0;
    this.penaltyCount = 0;
    this.lastPenaltyReason = null;
    this.penaltyFlashSec = 0;
    this.gateIndex = 0;
    this.dockIndex = 0;
    this.dockHoldSec = 0;
    this.dockAligned = false;
    this.cumulativeSpinDeg = 0;
    this.hasPrevHeading = false;
    this.scoredPieceIds.clear();
    this.obstacleCooldowns.clear();
    this.defenders = [];
    this.medal = 'none';
    this.isNewPersonalBest = false;
  }

  public restartActive(countdownSec = 0): ScenarioDefinition | null {
    if (!this.activeScenario) return null;
    return this.startScenario(this.activeScenario.id, countdownSec);
  }

  public clearPersonalBests(): void {
    this.personalBests = {};
    this.isNewPersonalBest = false;
    this.savePersonalBests();
  }

  /**
   * Computes defender states at `elapsedSec + dtSec` so Rapier3D kinematic colliders
   * step with zero 1-frame lag relative to `step(dtSec)`.
   */
  public peekDefendersAt(dtSec: number): DefenderLiveState[] {
    const def = this.activeScenario;
    if (!def || def.defenders.length === 0) return [];
    if (this.status !== 'running') {
      return this.defenders.map((d) => ({ ...d }));
    }
    const dt = Math.max(0, Math.min(dtSec, 0.25));
    return this.computeDefenderStates(def, this.elapsedSec + dt);
  }

  private computeDefenderStates(def: ScenarioDefinition, tSec: number): DefenderLiveState[] {
    return def.defenders.map((d) => {
      const midY = (d.yMin + d.yMax) / 2;
      const amp = (d.yMax - d.yMin) / 2;
      const omega = (2 * Math.PI) / d.periodSec;
      const phase = omega * tSec + d.phaseRad;
      const wpiY = midY + amp * Math.sin(phase);
      const vy = amp * omega * Math.cos(phase);
      const headingDeg = vy >= 0 ? 90 : -90;
      return {
        id: d.id,
        wpiX: d.wpiX,
        wpiY,
        headingDeg,
        vy,
      };
    });
  }

  /**
   * Advances the active training scenario by `dtSec` given current robot pose/speed
   * and optional scenario game piece positions.
   */
  public step(
    dtSec: number,
    robot: TrainingRobotInput,
    pieces: ReadonlyArray<TrainingPieceInput> = [],
  ): TrainingStateSnapshot {
    const dt = Math.max(0, Math.min(dtSec, 0.25));

    if (this.penaltyFlashSec > 0) {
      this.penaltyFlashSec = Math.max(0, this.penaltyFlashSec - dt);
    }
    if (this.goFlashSec > 0) {
      this.goFlashSec = Math.max(0, this.goFlashSec - dt);
    }

    const def = this.activeScenario;
    if (!def) {
      return this.getState();
    }

    if (this.status === 'countdown') {
      this.prevHeadingDeg = robot.headingDeg;
      this.hasPrevHeading = true;
      this.countdownRemainingSec = Math.max(0, this.countdownRemainingSec - dt);
      if (this.countdownRemainingSec <= 0) {
        this.status = 'running';
        this.goFlashSec = GO_FLASH_DURATION_SEC;
      }
      return this.getState();
    }

    if (this.status !== 'running') {
      return this.getState();
    }

    this.elapsedSec += dt;

    // Tick down obstacle penalty cooldowns
    for (const [key, remaining] of this.obstacleCooldowns.entries()) {
      const next = remaining - dt;
      if (next <= 0) {
        this.obstacleCooldowns.delete(key);
      } else {
        this.obstacleCooldowns.set(key, next);
      }
    }

    // 1. Update patrolling defenders deterministically
    this.defenders = this.computeDefenderStates(def, this.elapsedSec);

    // 2. Track cumulative robot yaw spin (for Field-Relative Orbit & Pirouette)
    if (this.hasPrevHeading) {
      const deltaHeading = Math.abs(wrapAngleDeg(robot.headingDeg - this.prevHeadingDeg));
      this.cumulativeSpinDeg += deltaHeading;
    }
    this.prevHeadingDeg = robot.headingDeg;
    this.hasPrevHeading = true;

    // 3. Check cone obstacle collisions
    for (const cone of def.cones) {
      const dist = Math.hypot(robot.wpiX - cone.wpiX, robot.wpiY - cone.wpiY);
      // Generous physical contact envelope so Rapier3D physics contact always registers reliably
      const contactDist = ROBOT_BUMPER_HALF_M + cone.radiusM + 0.05;
      if (dist <= contactDist && !this.obstacleCooldowns.has(cone.id)) {
        this.applyPenalty(cone.id, cone.penaltySec, cone.cooldownSec, `Pylon Hit (+${cone.penaltySec.toFixed(1)}s)`);
      }
    }

    // 4. Check patrolling defender collisions
    for (let i = 0; i < def.defenders.length; i++) {
      const dDef = def.defenders[i];
      const dLive = this.defenders[i];
      if (!dLive) continue;
      // Box overlap with tiny 0.06m margin so face-to-face Rapier3D bumper contact always triggers foul
      const hitHalfSpan = ROBOT_BUMPER_HALF_M + dDef.halfExtentM + 0.06;
      const dx = Math.abs(robot.wpiX - dLive.wpiX);
      const dy = Math.abs(robot.wpiY - dLive.wpiY);
      if (dx <= hitHalfSpan && dy <= hitHalfSpan && !this.obstacleCooldowns.has(dDef.id)) {
        this.applyPenalty(
          dDef.id,
          dDef.penaltySec,
          dDef.cooldownSec,
          `Defender Foul (+${dDef.penaltySec.toFixed(1)}s)`,
        );
      }
    }

    // 5. Evaluate objective progression
    if (def.scoringZone && def.targetPieces.length > 0) {
      // Game-Piece Delivery Cycle (cycle-rush)
      const z = def.scoringZone;
      const targetIds = new Set(def.targetPieces.map((p) => p.id));
      for (const piece of pieces) {
        if (!targetIds.has(piece.id) || this.scoredPieceIds.has(piece.id)) continue;
        if (
          piece.wpiX >= z.xMin &&
          piece.wpiX <= z.xMax &&
          piece.wpiY >= z.yMin &&
          piece.wpiY <= z.yMax
        ) {
          this.scoredPieceIds.add(piece.id);
        }
      }
      if (this.scoredPieceIds.size >= def.targetPieces.length) {
        this.completeScenario();
      }
    } else {
      // Sequential gates first, then sequential docks (supports pure gates, pure docks, or gates + final dock!)
      if (this.gateIndex < def.gates.length) {
        const activeGate = def.gates[this.gateIndex];
        const dist = Math.hypot(robot.wpiX - activeGate.wpiX, robot.wpiY - activeGate.wpiY);
        if (dist <= activeGate.radiusM) {
          this.gateIndex += 1;
        }
      } else if (this.dockIndex < def.docks.length) {
        const activeDock = def.docks[this.dockIndex];
        const dist = Math.hypot(robot.wpiX - activeDock.wpiX, robot.wpiY - activeDock.wpiY);
        const headingErr = Math.abs(wrapAngleDeg(robot.headingDeg - activeDock.headingDeg));
        const aligned =
          dist <= activeDock.posToleranceM &&
          headingErr <= activeDock.headingToleranceDeg &&
          robot.speedMps < activeDock.maxSpeedMps;
        this.dockAligned = aligned;

        if (aligned) {
          this.dockHoldSec += dt;
          if (this.dockHoldSec >= activeDock.holdDurationSec) {
            this.dockIndex += 1;
            this.dockHoldSec = 0;
            this.dockAligned = false;
          }
        } else {
          // Decay hold smoothly if robot drifts out of alignment
          this.dockHoldSec = Math.max(0, this.dockHoldSec - dt * 2.5);
        }
      }

      const gatesDone = this.gateIndex >= def.gates.length;
      const docksDone = this.dockIndex >= def.docks.length;
      const spinDone = this.cumulativeSpinDeg >= def.requiredSpinDeg;

      if (gatesDone && docksDone && spinDone) {
        this.completeScenario();
      }
    }

    return this.getState();
  }

  private applyPenalty(obstacleId: string, penaltySec: number, cooldownSec: number, reason: string): void {
    this.penaltySec += penaltySec;
    this.penaltyCount += 1;
    this.lastPenaltyReason = reason;
    this.penaltyFlashSec = 0.85;
    this.obstacleCooldowns.set(obstacleId, cooldownSec);
  }

  private completeScenario(): void {
    const def = this.activeScenario;
    if (!def || this.status === 'completed') return;

    this.status = 'completed';
    const totalSec = this.elapsedSec + this.penaltySec;
    this.medal = evaluateMedal(totalSec, def.medals);

    const prevPb = this.personalBests[def.id];
    const nextAttempts = (prevPb?.attempts ?? 0) + 1;
    const nowIso = new Date().toISOString();
    if (!prevPb || totalSec < prevPb.bestTimeSec) {
      this.isNewPersonalBest = true;
      this.personalBests[def.id] = {
        bestTimeSec: Number(totalSec.toFixed(3)),
        medal: this.medal,
        attempts: nextAttempts,
        updatedAt: nowIso,
      };
      this.savePersonalBests();
    } else {
      this.isNewPersonalBest = false;
      this.personalBests[def.id] = {
        ...prevPb,
        attempts: nextAttempts,
      };
      this.savePersonalBests();
    }
  }

  public getState(): TrainingStateSnapshot {
    const def = this.activeScenario;
    if (!def) {
      return {
        id: 'free',
        title: 'Free Practice',
        difficulty: null,
        status: 'idle',
        countdownRemainingSec: 0,
        goFlashSec: 0,
        elapsedSec: 0,
        penaltySec: 0,
        totalSec: 0,
        progressIndex: 0,
        progressTotal: 0,
        progressLabel: 'Free Practice',
        dockHoldProgress: 0,
        dockAligned: false,
        cumulativeSpinDeg: 0,
        requiredSpinDeg: 0,
        scoredPieces: 0,
        requiredPieces: 0,
        scoredPieceIds: [],
        penaltyCount: 0,
        lastPenaltyReason: null,
        penaltyFlashSec: 0,
        medal: 'none',
        isNewPersonalBest: false,
        personalBests: { ...this.personalBests },
        activeTarget: null,
        defenders: [],
        coachingTip: 'Press T to open Driver Training Drills.',
        nextScenarioId: null,
      };
    }

    const totalSec = this.elapsedSec + this.penaltySec;
    const requiredPieces = def.targetPieces.length;
    let progressIndex = 0;
    let progressTotal = 0;
    let progressLabel = '';
    let activeTarget: ActiveTargetInfo | null = null;
    let dockHoldProgress = 0;
    let coachingTip = def.coachingTip;

    if (def.scoringZone && requiredPieces > 0) {
      progressIndex = this.scoredPieceIds.size;
      progressTotal = requiredPieces;
      progressLabel = `Scored ${progressIndex}/${progressTotal}`;
      activeTarget = {
        kind: 'zone',
        label: def.scoringZone.label,
        wpiX: (def.scoringZone.xMin + def.scoringZone.xMax) / 2,
        wpiY: (def.scoringZone.yMin + def.scoringZone.yMax) / 2,
      };
    } else {
      progressTotal = def.gates.length + def.docks.length;
      progressIndex = this.gateIndex + this.dockIndex;

      if (this.gateIndex < def.gates.length) {
        const g = def.gates[this.gateIndex];
        progressLabel = `Gate ${this.gateIndex + 1}/${def.gates.length}`;
        activeTarget = {
          kind: 'gate',
          label: g.label,
          wpiX: g.wpiX,
          wpiY: g.wpiY,
          headingDeg: g.headingDeg,
          radiusM: g.radiusM,
        };
      } else if (this.dockIndex < def.docks.length) {
        const d = def.docks[this.dockIndex];
        dockHoldProgress = Math.min(1, this.dockHoldSec / d.holdDurationSec);
        progressLabel =
          def.gates.length > 0
            ? `Final Dock`
            : `Dock ${this.dockIndex + 1}/${def.docks.length}`;
        activeTarget = {
          kind: 'dock',
          label: d.label,
          wpiX: d.wpiX,
          wpiY: d.wpiY,
          headingDeg: d.headingDeg,
          radiusM: d.posToleranceM,
        };
        if (this.dockAligned) {
          coachingTip = `Hold steady on ${d.label}! ${(dockHoldProgress * 100).toFixed(0)}%`;
        } else {
          coachingTip = `Align on ${d.label} (${d.headingDeg}°) — Shift for slow precision mode.`;
        }
      } else if (this.status === 'running' && this.cumulativeSpinDeg < def.requiredSpinDeg) {
        const remaining = Math.ceil(def.requiredSpinDeg - this.cumulativeSpinDeg);
        progressLabel = `Spin ${Math.round(this.cumulativeSpinDeg)}° / ${def.requiredSpinDeg}°`;
        coachingTip = `All gates clear — spin ${remaining}° more with Q/E to finish!`;
        activeTarget = {
          kind: 'spin',
          label: 'Complete 360° Spin',
          wpiX: 8.23,
          wpiY: 4.115,
        };
      } else {
        progressLabel = `Complete (${progressTotal}/${progressTotal})`;
      }
    }

    if (this.status === 'countdown') {
      const secs = Math.max(1, Math.ceil(this.countdownRemainingSec));
      coachingTip = `Get ready — drill starts in ${secs}…`;
    }

    return {
      id: def.id,
      title: def.title,
      difficulty: def.difficulty,
      status: this.status,
      countdownRemainingSec: this.countdownRemainingSec,
      goFlashSec: this.goFlashSec,
      elapsedSec: this.elapsedSec,
      penaltySec: this.penaltySec,
      totalSec,
      progressIndex,
      progressTotal,
      progressLabel,
      dockHoldProgress,
      dockAligned: this.dockAligned,
      cumulativeSpinDeg: this.cumulativeSpinDeg,
      requiredSpinDeg: def.requiredSpinDeg,
      scoredPieces: this.scoredPieceIds.size,
      requiredPieces,
      scoredPieceIds: Array.from(this.scoredPieceIds),
      penaltyCount: this.penaltyCount,
      lastPenaltyReason: this.lastPenaltyReason,
      penaltyFlashSec: this.penaltyFlashSec,
      medal: this.medal,
      isNewPersonalBest: this.isNewPersonalBest,
      personalBests: { ...this.personalBests },
      activeTarget,
      defenders: this.defenders.map((d) => ({ ...d })),
      coachingTip,
      nextScenarioId: getNextScenarioId(def.id),
    };
  }
}
