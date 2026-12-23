import {
  AMP_SCORE_RANGE_M,
  AUTO_LEAVE_X_M,
  AUTON_DURATION_SEC,
  BLUE_AMP_WPI,
  BLUE_SPEAKER_WPI,
  RED_AMP_WPI,
  RED_AUTO_LEAVE_X_M,
  RED_SPEAKER_WPI,
  SPEAKER_SCORE_RANGE_M,
  TELEOP_DURATION_SEC,
} from './constants';
import { wrapAngleDeg } from './axisConverter';
import { sanitizeCustomWaypoints, type CustomAutonWaypoint } from './customAuton';
import type {
  AllianceColor,
  AutonId,
  DriveCommand,
  DriveMode,
  MatchPhase,
  MatchStateSnapshot,
  SpeedProfile,
} from './types';

export type ScoringTargetId = 'blue-speaker' | 'red-speaker' | 'blue-amp' | 'red-amp';

export interface ScoringActionResult {
  success: boolean;
  points: number;
  target: ScoringTargetId | null;
  event: string;
}

export interface AutonStartPose {
  x: number;
  y: number;
  headingDeg: number;
  preload: boolean;
}

interface AutonStepDef {
  kind: 'drive' | 'shoot-speaker' | 'score-amp' | 'intake' | 'wait';
  label: string;
  x?: number;
  y?: number;
  headingDeg?: number;
  durationSec?: number;
}

interface AutonRoutineDef {
  id: AutonId;
  startPose: AutonStartPose;
  steps: AutonStepDef[];
}

const AUTON_DEFS: Record<AutonId, AutonRoutineDef> = {
  mobility: {
    id: 'mobility',
    startPose: { x: 2.0, y: 4.115, headingDeg: 0, preload: false },
    steps: [
      { kind: 'drive', label: 'Leaving starting zone', x: 4.6, y: 4.115, headingDeg: 0 },
    ],
  },
  'one-piece-score': {
    id: 'one-piece-score',
    startPose: { x: 1.55, y: 4.115, headingDeg: 180, preload: true },
    steps: [
      { kind: 'drive', label: 'Aligning to Blue Speaker', x: 1.35, y: 4.115, headingDeg: 180 },
      { kind: 'shoot-speaker', label: 'Shooting Preload Speaker', durationSec: 0.35 },
      { kind: 'drive', label: 'Driving past Auto Line', x: 4.6, y: 4.115, headingDeg: 0 },
    ],
  },
  'two-piece-center': {
    id: 'two-piece-center',
    startPose: { x: 1.55, y: 4.115, headingDeg: 180, preload: true },
    steps: [
      { kind: 'drive', label: 'Aligning to Blue Speaker', x: 1.35, y: 4.115, headingDeg: 180 },
      { kind: 'shoot-speaker', label: 'Shooting Preload Speaker', durationSec: 0.35 },
      { kind: 'drive', label: 'Driving to Center Wing Note', x: 3.65, y: 4.115, headingDeg: 0 },
      { kind: 'intake', label: 'Intaking Center Wing Note', durationSec: 0.3 },
      { kind: 'drive', label: 'Returning to Speaker shot spot', x: 1.8, y: 4.115, headingDeg: 180 },
      { kind: 'shoot-speaker', label: 'Shooting 2nd Note Speaker', durationSec: 0.35 },
      { kind: 'drive', label: 'Exiting past Auto Line', x: 4.8, y: 4.115, headingDeg: 0 },
    ],
  },
  'amp-side-auto': {
    id: 'amp-side-auto',
    startPose: { x: 1.6, y: 6.2, headingDeg: 90, preload: true },
    steps: [
      { kind: 'drive', label: 'Driving to Blue Amp', x: 2.4, y: 7.45, headingDeg: 90 },
      { kind: 'score-amp', label: 'Scoring Preload into Blue Amp', durationSec: 0.35 },
      { kind: 'drive', label: 'Driving to North Wing Note', x: 4.25, y: 4.78, headingDeg: 0 },
      { kind: 'intake', label: 'Intaking North Wing Note', durationSec: 0.3 },
      { kind: 'drive', label: 'Aligning to Blue Speaker', x: 2.1, y: 4.8, headingDeg: 165 },
      { kind: 'shoot-speaker', label: 'Shooting 2nd Note Speaker', durationSec: 0.35 },
      { kind: 'drive', label: 'Exiting past Auto Line', x: 4.6, y: 5.5, headingDeg: 0 },
    ],
  },
};

export interface LocalMatchStepResult {
  state: MatchStateSnapshot;
  autonDriveCmd: DriveCommand | null;
  shotTarget: ScoringTargetId | null;
  intakedInAuton: boolean;
}

/**
 * Local FRC Match Scoring & Autonomous Engine.
 * Mirrors `wpi_robot`'s `AutonEngine.java` and `MatchScoringEngine.java` for 100% offline
 * parity in `LOCAL SIM` mode.
 */
export class LocalMatchEngine {
  private phase: MatchPhase = 'STANDBY';
  private timeRemaining = 0;
  private fullMatchMode = false;
  private alliance: AllianceColor = 'blue';

  private autonSelected: AutonId = 'two-piece-center';
  private customSteps: AutonStepDef[] | null = null;
  private autonStep = 'Idle';
  private autonStepIndex = 0;
  private autonStepTimer = 0;
  private autonActionDone = false;

  private driveMode: DriveMode = 'swerve-field';
  private speedProfile: SpeedProfile = 'standard';

  private hasGamePiece = false;
  private totalScore = 0;
  private autoScore = 0;
  private teleopScore = 0;
  private speakerCount = 0;
  private ampCount = 0;
  private leaveBonus = false;
  private lastEvent = '';
  private lastEventSeq = 0;

  public setAlliance(alliance: AllianceColor): void {
    this.alliance = alliance;
  }

  public getAlliance(): AllianceColor {
    return this.alliance;
  }

  public isCustomAutonActive(): boolean {
    return this.customSteps !== null && this.phase === 'AUTON';
  }

  /**
   * Mirrors live NT4 match state into the local engine so a brief >2s NT4 blip
   * never resets the scoreboard to STANDBY/0.
   */
  public syncFromSnapshot(snap: MatchStateSnapshot): void {
    this.phase = snap.phase;
    this.timeRemaining = Number.isFinite(snap.timeRemaining) ? Math.max(0, snap.timeRemaining) : 0;
    this.autonSelected = snap.autonSelected;
    this.autonStep = snap.autonStep;
    this.driveMode = snap.driveMode;
    this.speedProfile = snap.speedProfile;
    this.hasGamePiece = snap.hasGamePiece;
    this.totalScore = snap.totalScore;
    this.autoScore = snap.autoScore;
    this.teleopScore = snap.teleopScore;
    this.speakerCount = snap.speakerCount;
    this.ampCount = snap.ampCount;
    this.leaveBonus = snap.leaveBonus;
    this.lastEvent = snap.lastEvent;
    this.lastEventSeq = Math.max(this.lastEventSeq, snap.lastEventSeq);
  }

  public getAutonStartPose(id: AutonId = this.autonSelected): AutonStartPose {
    return { ...AUTON_DEFS[id].startPose };
  }

  public setDriveMode(mode: DriveMode): void {
    this.driveMode = mode;
  }

  public setSpeedProfile(profile: SpeedProfile): void {
    this.speedProfile = profile;
  }

  public selectAuton(id: AutonId): void {
    if (AUTON_DEFS[id]) {
      this.autonSelected = id;
    }
  }

  public getState(): MatchStateSnapshot {
    return {
      phase: this.phase,
      timeRemaining: this.timeRemaining,
      autonSelected: this.autonSelected,
      autonStep: this.autonStep,
      driveMode: this.driveMode,
      speedProfile: this.speedProfile,
      hasGamePiece: this.hasGamePiece,
      totalScore: this.totalScore,
      autoScore: this.autoScore,
      teleopScore: this.teleopScore,
      speakerCount: this.speakerCount,
      ampCount: this.ampCount,
      leaveBonus: this.leaveBonus,
      lastEvent: this.lastEvent,
      lastEventSeq: this.lastEventSeq,
    };
  }

  private emitEvent(message: string): void {
    this.lastEvent = message;
    this.lastEventSeq += 1;
  }

  private resetScores(): void {
    this.totalScore = 0;
    this.autoScore = 0;
    this.teleopScore = 0;
    this.speakerCount = 0;
    this.ampCount = 0;
    this.leaveBonus = false;
    this.lastEvent = '';
  }

  public resetMatch(): void {
    this.phase = 'STANDBY';
    this.timeRemaining = 0;
    this.fullMatchMode = false;
    this.customSteps = null;
    this.autonStep = 'Idle';
    this.autonStepIndex = 0;
    this.autonStepTimer = 0;
    this.autonActionDone = false;
    this.hasGamePiece = false;
    this.resetScores();
  }

  public startAuton(fullMatch = false): AutonStartPose {
    const def = AUTON_DEFS[this.autonSelected];
    this.resetScores();
    this.customSteps = null;
    this.phase = 'AUTON';
    this.timeRemaining = AUTON_DURATION_SEC;
    this.fullMatchMode = fullMatch;
    this.autonStepIndex = 0;
    this.autonStepTimer = 0;
    this.autonActionDone = false;
    this.hasGamePiece = def.startPose.preload;
    this.autonStep = def.steps[0]?.label ?? 'Running Autonomous';
    return { ...def.startPose };
  }

  /**
   * Starts a user-authored custom autonomous waypoint path immediately.
   */
  public startCustomAuton(
    waypoints: ReadonlyArray<CustomAutonWaypoint>,
    preload = true,
  ): AutonStartPose {
    const clean = sanitizeCustomWaypoints(waypoints);
    if (clean.length === 0) {
      return this.startAuton(false);
    }

    const start = clean[0];
    const steps: AutonStepDef[] = [];
    clean.forEach((wp, idx) => {
      const wpNum = idx + 1;
      if (idx > 0) {
        steps.push({
          kind: 'drive',
          label: `Custom WP ${wpNum}/${clean.length} (${wp.x.toFixed(1)}, ${wp.y.toFixed(1)})`,
          x: wp.x,
          y: wp.y,
          headingDeg: wp.headingDeg,
        });
      }
      if (wp.action === 'intake') {
        steps.push({ kind: 'intake', label: `Custom WP ${wpNum}: Intake Note`, durationSec: 0.3 });
      } else if (wp.action === 'shoot-speaker') {
        steps.push({
          kind: 'shoot-speaker',
          label: `Custom WP ${wpNum}: Shoot Speaker`,
          durationSec: 0.35,
        });
      } else if (wp.action === 'score-amp') {
        steps.push({
          kind: 'score-amp',
          label: `Custom WP ${wpNum}: Score Amp`,
          durationSec: 0.35,
        });
      }
    });

    this.resetScores();
    this.customSteps = steps;
    this.phase = 'AUTON';
    this.timeRemaining = AUTON_DURATION_SEC;
    this.fullMatchMode = false;
    this.autonStepIndex = 0;
    this.autonStepTimer = 0;
    this.autonActionDone = false;
    this.hasGamePiece = preload;
    this.autonStep = steps[0]?.label ?? 'Custom Auton Ready';
    return {
      x: start.x,
      y: start.y,
      headingDeg: start.headingDeg,
      preload,
    };
  }

  public startMatch(): AutonStartPose {
    return this.startAuton(true);
  }

  public startTeleop(): void {
    this.phase = 'TELEOP';
    this.timeRemaining = TELEOP_DURATION_SEC;
    this.fullMatchMode = false;
    this.customSteps = null;
    this.autonStep = 'Teleop Driver Control';
  }

  public preload(): void {
    this.hasGamePiece = true;
    this.emitEvent('NOTE PRELOADED');
  }

  public intake(nearNoteAvailable = true): ScoringActionResult {
    if (this.hasGamePiece) {
      return { success: false, points: 0, target: null, event: 'ALREADY CARRYING NOTE' };
    }
    if (!nearNoteAvailable) {
      this.emitEvent('NO NOTE WITHIN 1.2m');
      return { success: false, points: 0, target: null, event: this.lastEvent };
    }
    this.hasGamePiece = true;
    this.emitEvent('NOTE INTAKED');
    return { success: true, points: 0, target: null, event: this.lastEvent };
  }

  public shootSpeaker(robotX: number, robotY: number): ScoringActionResult {
    if (!this.hasGamePiece) {
      this.emitEvent('NO NOTE TO SHOOT');
      return { success: false, points: 0, target: null, event: this.lastEvent };
    }

    const distBlue = Math.hypot(robotX - BLUE_SPEAKER_WPI.x, robotY - BLUE_SPEAKER_WPI.y);
    const distRed = Math.hypot(robotX - RED_SPEAKER_WPI.x, robotY - RED_SPEAKER_WPI.y);
    const nearBlue = distBlue <= SPEAKER_SCORE_RANGE_M;
    const nearRed = distRed <= SPEAKER_SCORE_RANGE_M;

    if (!nearBlue && !nearRed) {
      this.emitEvent('MOVE CLOSER TO SPEAKER');
      return { success: false, points: 0, target: null, event: this.lastEvent };
    }

    const target: ScoringTargetId = distBlue <= distRed ? 'blue-speaker' : 'red-speaker';
    this.hasGamePiece = false;
    this.speakerCount += 1;

    const isAuto = this.phase === 'AUTON';
    const points = isAuto ? 5 : 2;
    if (isAuto) {
      this.autoScore += points;
    } else {
      this.teleopScore += points;
    }
    this.totalScore += points;
    this.emitEvent(isAuto ? '+5 AUTO SPEAKER!' : '+2 TELEOP SPEAKER!');
    return { success: true, points, target, event: this.lastEvent };
  }

  public scoreAmp(robotX: number, robotY: number): ScoringActionResult {
    if (!this.hasGamePiece) {
      this.emitEvent('NO NOTE FOR AMP');
      return { success: false, points: 0, target: null, event: this.lastEvent };
    }

    const distBlue = Math.hypot(robotX - BLUE_AMP_WPI.x, robotY - BLUE_AMP_WPI.y);
    const distRed = Math.hypot(robotX - RED_AMP_WPI.x, robotY - RED_AMP_WPI.y);
    const nearBlue = distBlue <= AMP_SCORE_RANGE_M;
    const nearRed = distRed <= AMP_SCORE_RANGE_M;

    if (!nearBlue && !nearRed) {
      this.emitEvent('MOVE CLOSER TO AMP');
      return { success: false, points: 0, target: null, event: this.lastEvent };
    }

    const target: ScoringTargetId = distBlue <= distRed ? 'blue-amp' : 'red-amp';
    this.hasGamePiece = false;
    this.ampCount += 1;

    const isAuto = this.phase === 'AUTON';
    const points = isAuto ? 2 : 1;
    if (isAuto) {
      this.autoScore += points;
    } else {
      this.teleopScore += points;
    }
    this.totalScore += points;
    this.emitEvent(isAuto ? '+2 AUTO AMP!' : '+1 TELEOP AMP!');
    return { success: true, points, target, event: this.lastEvent };
  }

  public step(
    dtSec: number,
    robotX: number,
    robotY: number,
    robotHeadingDeg: number,
  ): LocalMatchStepResult {
    const dt = Math.min(Math.max(dtSec, 0), 0.1);
    let autonDriveCmd: DriveCommand | null = null;
    let shotTarget: ScoringTargetId | null = null;
    let intakedInAuton = false;

    if (this.phase === 'AUTON') {
      // Check Alliance-aware Auto Leave Bonus (Blue: x >= 3.3 m, Red: x <= 13.16 m)
      const crossedLeaveLine =
        this.alliance === 'red' ? robotX <= RED_AUTO_LEAVE_X_M : robotX >= AUTO_LEAVE_X_M;
      if (!this.leaveBonus && crossedLeaveLine) {
        this.leaveBonus = true;
        this.autoScore += 2;
        this.totalScore += 2;
        this.emitEvent('+2 LEAVE BONUS!');
      }

      // Advance active Autonomous routine (built-in or Custom Path Builder)
      const activeSteps = this.customSteps ?? AUTON_DEFS[this.autonSelected].steps;
      const stepDef = activeSteps[this.autonStepIndex];

      if (!stepDef) {
        this.autonStep = 'Auton Complete';
        autonDriveCmd = {
          vx: 0,
          vy: 0,
          omega: 0,
          fieldRelative: true,
          driveMode: 'swerve-field',
          speedProfile: this.speedProfile,
        };
      } else {
        this.autonStep = stepDef.label;

        if (stepDef.kind === 'drive') {
          const tx = stepDef.x ?? robotX;
          const ty = stepDef.y ?? robotY;
          const tHeading = stepDef.headingDeg ?? robotHeadingDeg;

          const dx = tx - robotX;
          const dy = ty - robotY;
          const dist = Math.hypot(dx, dy);
          const angErrDeg = wrapAngleDeg(tHeading - robotHeadingDeg);
          const angErrRad = (angErrDeg * Math.PI) / 180;

          if (dist < 0.14 && Math.abs(angErrDeg) < 10) {
            this.autonStepIndex += 1;
            this.autonStepTimer = 0;
            this.autonActionDone = false;
            autonDriveCmd = {
              vx: 0,
              vy: 0,
              omega: 0,
              fieldRelative: true,
              driveMode: 'swerve-field',
              speedProfile: this.speedProfile,
            };
          } else {
            const kpLin = 3.2;
            const maxLin = 3.2;
            let vx = dx * kpLin;
            let vy = dy * kpLin;
            const speed = Math.hypot(vx, vy);
            if (speed > maxLin) {
              vx = (vx / speed) * maxLin;
              vy = (vy / speed) * maxLin;
            }
            const omega = Math.max(-4.2, Math.min(4.2, angErrRad * 5.0));
            autonDriveCmd = {
              vx,
              vy,
              omega,
              fieldRelative: true,
              driveMode: 'swerve-field',
              speedProfile: this.speedProfile,
            };
          }
        } else {
          // Hold stationary while shooting/scoring/intaking
          autonDriveCmd = {
            vx: 0,
            vy: 0,
            omega: 0,
            fieldRelative: true,
            driveMode: 'swerve-field',
            speedProfile: this.speedProfile,
          };

          if (!this.autonActionDone) {
            this.autonActionDone = true;
            if (stepDef.kind === 'shoot-speaker') {
              const res = this.shootSpeaker(robotX, robotY);
              if (res.success) shotTarget = res.target;
            } else if (stepDef.kind === 'score-amp') {
              const res = this.scoreAmp(robotX, robotY);
              if (res.success) shotTarget = res.target;
            } else if (stepDef.kind === 'intake') {
              this.hasGamePiece = true;
              this.emitEvent('NOTE INTAKED');
              intakedInAuton = true;
            }
          }

          this.autonStepTimer += dt;
          if (this.autonStepTimer >= (stepDef.durationSec ?? 0.3)) {
            this.autonStepIndex += 1;
            this.autonStepTimer = 0;
            this.autonActionDone = false;
          }
        }
      }

      this.timeRemaining = Math.max(0, this.timeRemaining - dt);
      if (this.timeRemaining <= 0) {
        if (this.fullMatchMode) {
          this.phase = 'TELEOP';
          this.timeRemaining = TELEOP_DURATION_SEC;
          this.autonStep = 'Teleop Driver Control';
          this.emitEvent('TELEOP STARTED!');
        } else {
          this.phase = 'FINISHED';
          this.customSteps = null;
          this.autonStep = 'Auton Finished';
        }
      }
    } else if (this.phase === 'TELEOP') {
      this.timeRemaining = Math.max(0, this.timeRemaining - dt);
      if (this.timeRemaining <= 0) {
        this.phase = 'FINISHED';
        this.autonStep = 'Match Finished';
        this.emitEvent('MATCH COMPLETE!');
      }
    }

    return {
      state: this.getState(),
      autonDriveCmd,
      shotTarget,
      intakedInAuton,
    };
  }
}
