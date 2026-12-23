import {
  DEFAULT_ROBOT_HEADING_DEG,
  DEFAULT_ROBOT_X,
  DEFAULT_ROBOT_Y,
  MAX_LINEAR_SPEED_MPS,
  WPI_MODULE_POSITIONS,
} from './constants';
import { wrapAngleDeg, wrapAngleRad } from './axisConverter';
import type { DriveCommand, ModuleTelemetry, RobotTelemetry, SimMode } from './types';

/**
 * Local REV MAXSwerve Kinematics Fallback Simulator.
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
  private fieldRelative = true;
  private mode: SimMode = 'visual';
  private simTimeSec = 0;

  private moduleAnglesRad: [number, number, number, number] = [0, 0, 0, 0];
  private moduleSpeedsMps: [number, number, number, number] = [0, 0, 0, 0];

  public reset(
    x = DEFAULT_ROBOT_X,
    y = DEFAULT_ROBOT_Y,
    headingDeg = DEFAULT_ROBOT_HEADING_DEG,
  ): void {
    this.x = x;
    this.y = y;
    this.headingRad = (headingDeg * Math.PI) / 180;
    this.vx = 0;
    this.vy = 0;
    this.omegaRad = 0;
    this.moduleAnglesRad = [0, 0, 0, 0];
    this.moduleSpeedsMps = [0, 0, 0, 0];
  }

  public setMode(mode: SimMode): void {
    this.mode = mode;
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
    this.fieldRelative = cmd.fieldRelative;

    // 1. Convert field-relative command to robot-relative chassis speeds
    let robotVx = cmd.vx;
    let robotVy = cmd.vy;
    const robotOmega = cmd.omega;

    if (cmd.fieldRelative) {
      const cos = Math.cos(this.headingRad);
      const sin = Math.sin(this.headingRad);
      robotVx = cmd.vx * cos + cmd.vy * sin;
      robotVy = -cmd.vx * sin + cmd.vy * cos;
    }

    // 2. Inverse kinematics: desired velocity vector at each swerve module
    //    v_i = [robotVx - omega * my_i, robotVy + omega * mx_i]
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
    if (maxWheelSpeed > MAX_LINEAR_SPEED_MPS) {
      const scale = MAX_LINEAR_SPEED_MPS / maxWheelSpeed;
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

      // Cosine velocity scaling for smooth swerve alignment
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
