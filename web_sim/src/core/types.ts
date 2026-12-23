import type { TrainingStateSnapshot } from '../training/trainingManager';

export type SimMode = 'visual' | 'physics';

export type DriveMode = 'swerve-field' | 'swerve-robot' | 'arcade' | 'tank';

export type SpeedProfile = 'rookie' | 'standard' | 'turbo';

export type AutonId =
  | 'mobility'
  | 'one-piece-score'
  | 'two-piece-center'
  | 'amp-side-auto';

export type MatchPhase = 'STANDBY' | 'AUTON' | 'TELEOP' | 'FINISHED';

export type MatchCommand =
  | 'start-auton'
  | 'start-match'
  | 'start-teleop'
  | 'standby'
  | 'reset';

export type ScoringCommand = 'intake' | 'shoot-speaker' | 'score-amp' | 'preload';

export interface MatchStateSnapshot {
  phase: MatchPhase;
  timeRemaining: number;
  autonSelected: AutonId;
  autonStep: string;
  driveMode: DriveMode;
  speedProfile: SpeedProfile;
  hasGamePiece: boolean;
  totalScore: number;
  autoScore: number;
  teleopScore: number;
  speakerCount: number;
  ampCount: number;
  leaveBonus: boolean;
  lastEvent: string;
  lastEventSeq: number;
}

export type CameraId =
  | 'red-left'
  | 'red-center'
  | 'red-right'
  | 'blue-left'
  | 'blue-center'
  | 'blue-right'
  | 'robot'
  | 'overhead';

export type AllianceColor = 'blue' | 'red';

export type CadScalePreset = 'meters' | 'millimeters' | 'inches';

export type CadRotationPreset = 'y-up' | 'z-up' | 'yaw-90';

export interface CadTransformConfig {
  scalePreset: CadScalePreset;
  rotationPreset: CadRotationPreset;
}

export interface ModuleTelemetry {
  /** Steer angle in degrees, CCW+ (WPILib convention) */
  angleDeg: number;
  /** Wheel linear speed in m/s */
  speedMps: number;
}

export interface RobotTelemetry {
  /** Field X in meters [0, 16.46] */
  x: number;
  /** Field Y in meters [0, 8.23] */
  y: number;
  /** Heading in degrees, CCW+, 0 = facing +X (Red wall) */
  headingDeg: number;
  /** Linear velocity X in m/s */
  vx: number;
  /** Linear velocity Y in m/s */
  vy: number;
  /** Angular velocity in deg/s (from NT4 /sim/robot/omega) */
  omegaDegPerSec: number;
  fieldRelative: boolean;
  mode: SimMode;
  heartbeat: number;
  modules: [ModuleTelemetry, ModuleTelemetry, ModuleTelemetry, ModuleTelemetry];
}

export interface DriveCommand {
  /** Forward velocity m/s (+X) */
  vx: number;
  /** Left strafe velocity m/s (+Y) */
  vy: number;
  /** CCW angular velocity rad/s */
  omega: number;
  fieldRelative: boolean;
  /** Active drive mode (optional for backward compatibility) */
  driveMode?: DriveMode;
  /** Active speed profile (optional for backward compatibility) */
  speedProfile?: SpeedProfile;
  /** Arcade throttle [-1, 1] */
  throttle?: number;
  /** Arcade turn [-1, 1], positive = CCW (left) */
  turn?: number;
  /** Tank left track [-1, 1] */
  leftTrack?: number;
  /** Tank right track [-1, 1] */
  rightTrack?: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface GamePieceSnapshot {
  id: string;
  kind: 'note' | 'cube';
  massKg: number;
  /** Position in WPILib coordinates (meters) */
  wpiPosition: Vec3;
  /** Position in Three.js world coordinates (meters) */
  threePosition: Vec3;
  /** Speed magnitude (m/s) */
  speed: number;
  /** Horizontal displacement from spawn (meters) */
  displacementFromSpawn: number;
}

export interface GamepadCalibration {
  deadband: number;
  expo: number;
  invertX: boolean;
  invertY: boolean;
  invertRot: boolean;
}

export interface GhostPose {
  x: number;
  y: number;
  headingDeg: number;
}

export interface GhostStateSnapshot {
  active: boolean;
  scenarioId: string | null;
  bestTimeSec: number | null;
  sampleCount: number;
  recordingSamples: number;
  currentPose: GhostPose | null;
}

export interface SimStateSnapshot {
  connection: {
    connected: boolean;
    source: 'NT4 LIVE' | 'LOCAL SIM';
    url: string;
    telemetryHz: number;
    heartbeat: number;
  };
  mode: SimMode;
  camera: CameraId;
  alliance: AllianceColor;
  fieldRelative: boolean;
  fps: number;
  /** Raw telemetry pose (WPILib coordinates) */
  telemetry: RobotTelemetry;
  /** Actual rendered robot pose (differs from telemetry when blocked by walls in physics mode) */
  renderedPose: {
    wpiX: number;
    wpiY: number;
    headingDeg: number;
    threeX: number;
    threeY: number;
    threeZ: number;
    threeYawRad: number;
    /** Actual linear speed in m/s (reflects physics wall-blocking in Physics mode) */
    speedMps: number;
  };
  cad: {
    loaded: boolean;
    fileName: string | null;
    scalePreset: CadScalePreset;
    rotationPreset: CadRotationPreset;
  };
  gamePieces: GamePieceSnapshot[];
  training: TrainingStateSnapshot;
  match: MatchStateSnapshot;
  ghost: GhostStateSnapshot;
}
