import {
  DEFAULT_ROBOT_HEADING_DEG,
  DEFAULT_ROBOT_X,
  DEFAULT_ROBOT_Y,
  FIELD_LENGTH_M,
  FIELD_WIDTH_M,
  ROBOT_BUMPER_HALF_M,
  SPEED_PROFILES,
  TRACK_WIDTH_M,
  WPI_MODULE_POSITIONS,
} from './constants';
import { wrapAngleDeg, wrapAngleRad } from './axisConverter';
import type {
  DriveCommand,
  DriveMode,
  ModuleTelemetry,
  RobotTelemetry,
  SimMode,
  SpeedProfile,
} from './types';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Local REV MAXSwerve Kinematics Fallback Simulator.
 * Supports all 4 Drive Modes (`swerve-field`, `swerve-robot`, `arcade`, `tank`)
 * and 3 Speed Profiles (`rookie`, `standard`, `turbo`).
 * Runs seamlessly whenever WPILib NT4 is disconnected ("LOCAL SIM"),
 * and stays synced when NT4 is live so transitions are smooth.
 */
export class LocalSwerveSim {
  private x = DEFAULT_ROBOT_X;
  private y = DEFAULT_ROBOT_Y;
  private headingRad = (DEFAULT_ROBOT_HEADING_DEG * Math.PI) / 180;
  private vx = 0;
  private vy = 0;
  private omegaRad = 0;
  private fieldRelative = false;
  private driveMode: DriveMode = 'swerve-robot';
  private speedProfile: SpeedProfile = 'standard';
  private mode: SimMode = 'physics';
  private simTimeSec = 0;

  private moduleAnglesRad: [number, number, number, number] = [0, 0, 0, 0];
  private moduleSpeedsMps: [number, number, number, number] = [0, 0, 0, 0];

  public reset(
    x = DEFAULT_ROBOT_X,
    y = DEFAULT_ROBOT_Y,
    headingDeg = DEFAULT_ROBOT_HEADING_DEG,
  ): void {
    this.x = clamp(x, ROBOT_BUMPER_HALF_M, FIELD_LENGTH_M - ROBOT_BUMPER_HALF_M);
    this.y = clamp(y, ROBOT_BUMPER_HALF_M, FIELD_WIDTH_M - ROBOT_BUMPER_HALF_M);
    this.headingRad = (headingDeg * Math.PI) / 180;
    this.vx = 0;
    this.vy = 0;
    this.omegaRad = 0;
    this.moduleAnglesRad = [0, 0, 0, 0];
    this.moduleSpeedsMps = [0, 0, 0, 0];
  }

  /**
   * Syncs robot pose from physics-blocked coordinates (e.g. when toggling Physics -> Visual)
   * without resetting drive mode or module azimuths.
   */
  public syncPose(x: number, y: number, headingDeg: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(headingDeg)) return;
    this.x = clamp(x, ROBOT_BUMPER_HALF_M, FIELD_LENGTH_M - ROBOT_BUMPER_HALF_M);
    this.y = clamp(y, ROBOT_BUMPER_HALF_M, FIELD_WIDTH_M - ROBOT_BUMPER_HALF_M);
    this.headingRad = (headingDeg * Math.PI) / 180;
  }

  private clampPoseToField(): void {
    const minX = ROBOT_BUMPER_HALF_M;
    const maxX = FIELD_LENGTH_M - ROBOT_BUMPER_HALF_M;
    const minY = ROBOT_BUMPER_HALF_M;
    const maxY = FIELD_WIDTH_M - ROBOT_BUMPER_HALF_M;

    if (this.x < minX) {
      this.x = minX;
      if (this.vx < 0) this.vx = 0;
    } else if (this.x > maxX) {
      this.x = maxX;
      if (this.vx > 0) this.vx = 0;
    }

    if (this.y < minY) {
      this.y = minY;
      if (this.vy < 0) this.vy = 0;
    } else if (this.y > maxY) {
      this.y = maxY;
      if (this.vy > 0) this.vy = 0;
    }
  }

  public setMode(mode: SimMode): void {
    this.mode = mode;
  }

  public setDriveMode(driveMode: DriveMode): void {
    this.driveMode = driveMode;
    this.fieldRelative = driveMode === 'swerve-field';
    if (driveMode === 'arcade' || driveMode === 'tank') {
      this.moduleAnglesRad = [0, 0, 0, 0];
    }
  }

  public getDriveMode(): DriveMode {
    return this.driveMode;
  }

  public setSpeedProfile(profile: SpeedProfile): void {
    this.speedProfile = profile;
  }

  public getSpeedProfile(): SpeedProfile {
    return this.speedProfile;
  }

  /**
   * Sync internal state from live NT4 telemetry so disconnecting never jumps the robot.
   */
  public syncFromTelemetry(t: RobotTelemetry): void {
    this.x = t.x;
    this.y = t.y;
    this.headingRad = (t.headingDeg * Math.PI) / 180;
    this.vx = t.vx;
    this.vy = t.vy;
    this.omegaRad = (t.omegaDegPerSec * Math.PI) / 180;
    this.fieldRelative = t.fieldRelative;
    this.mode = t.mode;
    for (let i = 0; i < 4; i++) {
      this.moduleAnglesRad[i] = (t.modules[i].angleDeg * Math.PI) / 180;
      this.moduleSpeedsMps[i] = t.modules[i].speedMps;
    }
  }

  /**
   * Steps the local MAXSwerve kinematics forward by `dtSec`.
   */
  public step(cmd: DriveCommand, dtSec: number): RobotTelemetry {
    const dt = Math.min(Math.max(dtSec, 0), 0.1);
    this.simTimeSec += dt;

    const activeProfile = cmd.speedProfile ?? this.speedProfile;
    this.speedProfile = activeProfile;
    const maxSpeed = SPEED_PROFILES[activeProfile].maxLinearMps;

    // Resolve effective drive mode while preserving full backward compatibility with legacy DriveCommand
    const effectiveMode: DriveMode =
      cmd.driveMode ??
      (this.driveMode === 'arcade' || this.driveMode === 'tank'
        ? this.driveMode
        : cmd.fieldRelative
          ? 'swerve-field'
          : 'swerve-robot');

    this.driveMode = effectiveMode;
    this.fieldRelative = effectiveMode === 'swerve-field';

    if (effectiveMode === 'arcade' || effectiveMode === 'tank') {
      return this.stepDifferentialMode(cmd, effectiveMode, maxSpeed, dt);
    }

    return this.stepSwerveMode(cmd, effectiveMode === 'swerve-field', maxSpeed, dt);
  }

  private stepDifferentialMode(
    cmd: DriveCommand,
    mode: 'arcade' | 'tank',
    maxSpeed: number,
    dt: number,
  ): RobotTelemetry {
    let targetLeftMps = 0;
    let targetRightMps = 0;

    if (mode === 'arcade') {
      const rawThrottle = clamp(cmd.throttle ?? 0, -1, 1);
      const rawTurn = clamp(cmd.turn ?? 0, -1, 1);
      // Squared input shaping (preserves sign, gives smooth low-speed control)
      const shapedThrottle = Math.sign(rawThrottle) * rawThrottle * rawThrottle;
      const shapedTurn = Math.sign(rawTurn) * rawTurn * rawTurn;
      let leftNorm = shapedThrottle - shapedTurn;
      let rightNorm = shapedThrottle + shapedTurn;
      const maxMag = Math.max(Math.abs(leftNorm), Math.abs(rightNorm), 1);
      leftNorm /= maxMag;
      rightNorm /= maxMag;
      targetLeftMps = leftNorm * maxSpeed;
      targetRightMps = rightNorm * maxSpeed;
    } else {
      const leftTrack = clamp(cmd.leftTrack ?? 0, -1, 1);
      const rightTrack = clamp(cmd.rightTrack ?? 0, -1, 1);
      targetLeftMps = leftTrack * maxSpeed;
      targetRightMps = rightTrack * maxSpeed;
    }

    // Lock all 4 MAXSwerve module steer angles strictly to 0°
    this.moduleAnglesRad = [0, 0, 0, 0];

    const driveTau = 0.055;
    const driveAlpha = dt > 0 ? 1 - Math.exp(-dt / driveTau) : 1;

    // FL (0) & BL (2) = Left Track; FR (1) & BR (3) = Right Track
    this.moduleSpeedsMps[0] += (targetLeftMps - this.moduleSpeedsMps[0]) * driveAlpha;
    this.moduleSpeedsMps[2] += (targetLeftMps - this.moduleSpeedsMps[2]) * driveAlpha;
    this.moduleSpeedsMps[1] += (targetRightMps - this.moduleSpeedsMps[1]) * driveAlpha;
    this.moduleSpeedsMps[3] += (targetRightMps - this.moduleSpeedsMps[3]) * driveAlpha;

    const vL = (this.moduleSpeedsMps[0] + this.moduleSpeedsMps[2]) / 2;
    const vR = (this.moduleSpeedsMps[1] + this.moduleSpeedsMps[3]) / 2;

    const achievedRobotVx = (vL + vR) / 2;
    const achievedOmega = (vR - vL) / TRACK_WIDTH_M;

    const midHeading = this.headingRad + (achievedOmega * dt) / 2;
    const fieldVx = achievedRobotVx * Math.cos(midHeading);
    const fieldVy = achievedRobotVx * Math.sin(midHeading);

    this.x += fieldVx * dt;
    this.y += fieldVy * dt;
    this.headingRad = wrapAngleRad(this.headingRad + achievedOmega * dt);
    this.vx = fieldVx;
    this.vy = fieldVy;
    this.omegaRad = achievedOmega;
    this.clampPoseToField();

    return this.getTelemetry();
  }

  private stepSwerveMode(
    cmd: DriveCommand,
    isFieldRel: boolean,
    maxSpeed: number,
    dt: number,
  ): RobotTelemetry {
    // 1. Convert field-relative command to robot-relative chassis speeds
    let robotVx = cmd.vx;
    let robotVy = cmd.vy;
    const robotOmega = cmd.omega;

    if (isFieldRel) {
      const cos = Math.cos(this.headingRad);
      const sin = Math.sin(this.headingRad);
      robotVx = cmd.vx * cos + cmd.vy * sin;
      robotVy = -cmd.vx * sin + cmd.vy * cos;
    }

    // 2. Inverse kinematics: desired velocity vector at each swerve module
    const targetSpeeds: number[] = [];
    const targetAngles: number[] = [];
    let maxWheelSpeed = 0;

    for (let i = 0; i < 4; i++) {
      const { mx, my } = WPI_MODULE_POSITIONS[i];
      const mvx = robotVx - robotOmega * my;
      const mvy = robotVy + robotOmega * mx;
      const speed = Math.hypot(mvx, mvy);
      const angle = speed > 1e-4 ? Math.atan2(mvy, mvx) : this.moduleAnglesRad[i];
      targetSpeeds.push(speed);
      targetAngles.push(angle);
      if (speed > maxWheelSpeed) maxWheelSpeed = speed;
    }

    // 3. Desaturate wheel speeds (WPILib SwerveDriveKinematics.desaturateWheelSpeeds)
    if (maxWheelSpeed > maxSpeed) {
      const scale = maxSpeed / maxWheelSpeed;
      for (let i = 0; i < 4; i++) {
        targetSpeeds[i] *= scale;
      }
    }

    // 4. Optimize module steer angles (shortest path + wheel reversal) & smooth dynamics
    const steerTau = 0.045;
    const driveTau = 0.06;
    const steerAlpha = dt > 0 ? 1 - Math.exp(-dt / steerTau) : 1;
    const driveAlpha = dt > 0 ? 1 - Math.exp(-dt / driveTau) : 1;

    for (let i = 0; i < 4; i++) {
      let desiredAngle = targetAngles[i];
      let desiredSpeed = targetSpeeds[i];
      const delta = wrapAngleRad(desiredAngle - this.moduleAnglesRad[i]);

      if (Math.abs(delta) > Math.PI / 2) {
        desiredSpeed = -desiredSpeed;
        desiredAngle = wrapAngleRad(desiredAngle + Math.PI);
      }

      const optDelta = wrapAngleRad(desiredAngle - this.moduleAnglesRad[i]);
      this.moduleAnglesRad[i] = wrapAngleRad(this.moduleAnglesRad[i] + optDelta * steerAlpha);

      const cosScale = Math.cos(wrapAngleRad(desiredAngle - this.moduleAnglesRad[i]));
      const scaledSpeed = desiredSpeed * cosScale;
      this.moduleSpeedsMps[i] += (scaledSpeed - this.moduleSpeedsMps[i]) * driveAlpha;
    }

    // 5. Forward kinematics: reconstruct achieved chassis speeds from actual module states
    let sumVx = 0;
    let sumVy = 0;
    let sumOmega = 0;
    let sumR2 = 0;
    for (let i = 0; i < 4; i++) {
      const { mx, my } = WPI_MODULE_POSITIONS[i];
      const mvx = this.moduleSpeedsMps[i] * Math.cos(this.moduleAnglesRad[i]);
      const mvy = this.moduleSpeedsMps[i] * Math.sin(this.moduleAnglesRad[i]);
      sumVx += mvx;
      sumVy += mvy;
      sumOmega += mx * mvy - my * mvx;
      sumR2 += mx * mx + my * my;
    }

    const achievedRobotVx = sumVx / 4;
    const achievedRobotVy = sumVy / 4;
    const achievedOmega = sumR2 > 0 ? sumOmega / sumR2 : 0;

    // 6. Integrate field pose using midpoint heading (exact arc approximation)
    const midHeading = this.headingRad + (achievedOmega * dt) / 2;
    const cosMid = Math.cos(midHeading);
    const sinMid = Math.sin(midHeading);
    const fieldVx = achievedRobotVx * cosMid - achievedRobotVy * sinMid;
    const fieldVy = achievedRobotVx * sinMid + achievedRobotVy * cosMid;

    this.x += fieldVx * dt;
    this.y += fieldVy * dt;
    this.headingRad = wrapAngleRad(this.headingRad + achievedOmega * dt);
    this.vx = fieldVx;
    this.vy = fieldVy;
    this.omegaRad = achievedOmega;
    this.clampPoseToField();

    return this.getTelemetry();
  }

  public getTelemetry(): RobotTelemetry {
    const modules: [ModuleTelemetry, ModuleTelemetry, ModuleTelemetry, ModuleTelemetry] = [
      {
        angleDeg: (this.moduleAnglesRad[0] * 180) / Math.PI,
        speedMps: this.moduleSpeedsMps[0],
      },
      {
        angleDeg: (this.moduleAnglesRad[1] * 180) / Math.PI,
        speedMps: this.moduleSpeedsMps[1],
      },
      {
        angleDeg: (this.moduleAnglesRad[2] * 180) / Math.PI,
        speedMps: this.moduleSpeedsMps[2],
      },
      {
        angleDeg: (this.moduleAnglesRad[3] * 180) / Math.PI,
        speedMps: this.moduleSpeedsMps[3],
      },
    ];

    return {
      x: this.x,
      y: this.y,
      headingDeg: wrapAngleDeg((this.headingRad * 180) / Math.PI),
      vx: this.vx,
      vy: this.vy,
      omegaDegPerSec: (this.omegaRad * 180) / Math.PI,
      fieldRelative: this.fieldRelative,
      mode: this.mode,
      heartbeat: this.simTimeSec,
      modules,
    };
  }
}
