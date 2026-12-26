import type { MedalTier } from '../training/scenarios';
import type { TrainingStateSnapshot } from '../training/trainingManager';
import type { ActionBinding, BindableActionId, ControlBindings } from './controlBindings';

export type { ActionBinding, BindableActionId, ControlBindings };

export type SimMode = 'visual' | 'physics';

export type SessionMode = 'solo' | 'multiplayer' | 'nt4';

export type MultiplayerSeatRole = 'blue' | 'red' | 'spectator';

export type UserRole = 'admin' | 'player';

export interface AuthUserSnapshot {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  enabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AllianceScoreSummary {
  total: number;
  auto: number;
  teleop: number;
  speakerCount: number;
  ampCount: number;
  leaveCount: number;
}

export interface MultiplayerPlayerSnapshot {
  id: string;
  username: string;
  displayName: string;
  role: MultiplayerSeatRole;
  slot: 1 | 2 | 3 | null;
  isHost: boolean;
  x: number;
  y: number;
  headingDeg: number;
  vx: number;
  vy: number;
  omegaDegPerSec: number;
  hasGamePiece: boolean;
  driveMode: DriveMode;
  modules: [ModuleTelemetry, ModuleTelemetry, ModuleTelemetry, ModuleTelemetry];
}

export interface MultiplayerPieceSnapshot {
  id: string;
  kind: 'note' | 'cube';
  x: number;
  y: number;
  yawRad: number;
  active: boolean;
  respawnRemainingSec: number;
}

export interface MultiplayerMatchSnapshot {
  phase: MatchPhase;
  timeRemaining: number;
  blue: AllianceScoreSummary;
  red: AllianceScoreSummary;
  lastEvent: string;
  lastEventSeq: number;
}

export interface MultiplayerRoomSummary {
  code: string;
  name: string;
  blueCount: number;
  redCount: number;
  spectatorCount: number;
  maxPerSide: number;
  phase: MatchPhase;
  hostName: string;
  createdAt: string;
}

export interface MultiplayerRoomSnapshot {
  code: string;
  name: string;
  maxPerSide: number;
  players: MultiplayerPlayerSnapshot[];
  pieces: MultiplayerPieceSnapshot[];
  match: MultiplayerMatchSnapshot;
  serverTimeMs: number;
}

export interface RemoteRobotSnapshot {
  id: string;
  displayName: string;
  alliance: AllianceColor;
  slot: 1 | 2 | 3;
  wpiX: number;
  wpiY: number;
  headingDeg: number;
  hasGamePiece: boolean;
}

export interface MultiplayerClientStateSnapshot {
  connected: boolean;
  inRoom: boolean;
  roomCode: string | null;
  roomName: string | null;
  yourId: string | null;
  yourRole: MultiplayerSeatRole | null;
  yourSlot: 1 | 2 | 3 | null;
  isHost: boolean;
  maxPerSide: number;
  blueCount: number;
  redCount: number;
  spectatorCount: number;
  players: MultiplayerPlayerSnapshot[];
  match: MultiplayerMatchSnapshot | null;
}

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

export interface UserPreferences {
  driveMode?: DriveMode;
  speedProfile?: SpeedProfile;
  alliance?: AllianceColor;
  gamepadCalibration?: GamepadCalibration;
  controlBindings?: Partial<ControlBindings>;
}

export interface TrainingPBRecord {
  bestTimeSec: number;
  medal: MedalTier;
  attempts: number;
  updatedAt: string;
}

export interface UserProfileData {
  trainingPBs: Record<string, TrainingPBRecord>;
  preferences: UserPreferences;
  updatedAt: string;
}

export interface LeaderboardEntry {
  userId: string;
  username: string;
  displayName: string;
  bestTimeSec: number;
  medal: MedalTier;
  attempts: number;
  updatedAt: string;
}

export interface OverallLeaderboardEntry {
  userId: string;
  username: string;
  displayName: string;
  medalsTotal: number;
  goldCount: number;
  silverCount: number;
  bronzeCount: number;
  completedDrills: number;
  totalBestTimeSec: number;
}

export interface LeaderboardResponse {
  scenarios: Record<string, LeaderboardEntry[]>;
  overall: OverallLeaderboardEntry[];
}

export interface AdminDriverProgress {
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
  enabled: boolean;
  lastLoginAt: string | null;
  medalsTotal: number;
  goldCount: number;
  silverCount: number;
  bronzeCount: number;
  trainingPBs: Record<string, TrainingPBRecord>;
  hasCustomBindings: boolean;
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
  sessionMode: SessionMode;
  connection: {
    connected: boolean;
    source: 'NT4 LIVE' | 'LOCAL SIM' | 'SOLO SESSION' | 'MULTIPLAYER';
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
  remoteRobots: RemoteRobotSnapshot[];
  multiplayer: MultiplayerClientStateSnapshot;
  training: TrainingStateSnapshot;
  match: MatchStateSnapshot;
  ghost: GhostStateSnapshot;
}
