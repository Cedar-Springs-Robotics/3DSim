import type {
  AutonId,
  CadRotationPreset,
  CadScalePreset,
  CameraId,
  DriveMode,
  SpeedProfile,
  Vec3,
} from './types';

/** Official full-scale FRC field dimensions (meters) */
export const FIELD_LENGTH_M = 16.46; // X: 0 (Blue wall) -> 16.46 (Red wall)
export const FIELD_WIDTH_M = 8.23;   // Y: 0 (Right wall) -> 8.23 (Left wall)
export const FIELD_HALF_LENGTH_M = FIELD_LENGTH_M / 2; // 8.23
export const FIELD_HALF_WIDTH_M = FIELD_WIDTH_M / 2;   // 4.115

/** Robot physical dimensions (REV MAXSwerve 28"x28" frame + bumpers) */
export const ROBOT_FRAME_SIZE_M = 0.72;
export const ROBOT_BUMPER_SIZE_M = 0.86;
export const ROBOT_BUMPER_HALF_M = ROBOT_BUMPER_SIZE_M / 2;
export const ROBOT_WHEEL_RADIUS_M = 0.0508; // 2-inch radius (4-inch diameter) per BUILD_SPEC Constants.java
export const ROBOT_MASS_KG = 55.0;

/** Default robot start pose in WPILib coordinates (meters, degrees) */
export const DEFAULT_ROBOT_X = 2.0;
export const DEFAULT_ROBOT_Y = 4.115;
export const DEFAULT_ROBOT_HEADING_DEG = 0.0;

/** Module locations in WPILib coordinates (X forward, Y left) */
export const WPI_MODULE_POSITIONS: ReadonlyArray<{ name: string; mx: number; my: number }> = [
  { name: 'FL', mx: 0.35, my: 0.35 },
  { name: 'FR', mx: 0.35, my: -0.35 },
  { name: 'BL', mx: -0.35, my: 0.35 },
  { name: 'BR', mx: -0.35, my: -0.35 },
];

/** Default NT4 v4.1 WebSocket endpoint (zero hardcoded LAN IPs) */
export const DEFAULT_NT4_URL = 'ws://127.0.0.1:5810/nt/frc-web-sim';

/** Driving speed limits */
export const MAX_LINEAR_SPEED_MPS = 4.2;
export const MAX_ANGULAR_SPEED_RADPS = 3.2;
export const PRECISION_SPEED_SCALE = 0.35;
export const TRACK_WIDTH_M = 0.70;

export const DRIVE_MODE_ORDER: readonly DriveMode[] = [
  'swerve-field',
  'swerve-robot',
  'arcade',
  'tank',
];

export const DRIVE_MODE_LABELS: Record<DriveMode, { short: string; label: string }> = {
  'swerve-field': { short: 'SWERVE FIELD', label: 'Swerve (Field-Rel)' },
  'swerve-robot': { short: 'SWERVE ROBOT', label: 'Swerve (Robot-Rel)' },
  arcade: { short: 'ARCADE', label: 'Arcade Drive' },
  tank: { short: 'TANK', label: 'Tank Drive' },
};

export interface SpeedProfileConfig {
  id: SpeedProfile;
  label: string;
  maxLinearMps: number;
  maxAngularRadps: number;
}

export const SPEED_PROFILES: Record<SpeedProfile, SpeedProfileConfig> = {
  rookie: { id: 'rookie', label: 'Rookie 2.5', maxLinearMps: 2.5, maxAngularRadps: 3.0 },
  standard: { id: 'standard', label: 'Standard 4.8', maxLinearMps: 4.8, maxAngularRadps: 5.5 },
  turbo: { id: 'turbo', label: 'Turbo 5.5', maxLinearMps: 5.5, maxAngularRadps: 6.8 },
};

export interface AutonOptionMeta {
  id: AutonId;
  label: string;
  description: string;
  expectedPts: number;
}

export const AUTON_ROUTINES: ReadonlyArray<AutonOptionMeta> = [
  {
    id: 'mobility',
    label: 'Leave Zone (Mobility)',
    description: 'Drives past Blue Auto Line (+2 pts)',
    expectedPts: 2,
  },
  {
    id: 'one-piece-score',
    label: '1-Piece Score & Leave',
    description: 'Scores preload Speaker (+5) & leaves (+2)',
    expectedPts: 7,
  },
  {
    id: 'two-piece-center',
    label: '2-Piece Center Auto',
    description: 'Scores preload (+5), intakes center Note, scores 2nd (+5) & leaves (+2)',
    expectedPts: 12,
  },
  {
    id: 'amp-side-auto',
    label: 'Amp-Side 2-Piece Auto',
    description: 'Scores Amp (+2), intakes North Note, scores Speaker (+5) & leaves (+2)',
    expectedPts: 9,
  },
];

/** Scoring structures & thresholds in WPILib coordinates (meters) */
export const BLUE_SPEAKER_WPI = { x: 0.3, y: 4.115, z: 1.95 } as const;
export const RED_SPEAKER_WPI = { x: 16.16, y: 4.115, z: 1.95 } as const;
export const BLUE_AMP_WPI = { x: 2.4, y: 8.23, z: 0.92 } as const;
export const RED_AMP_WPI = { x: 14.06, y: 8.23, z: 0.92 } as const;

export const SPEAKER_SCORE_RANGE_M = 4.2;
export const AMP_SCORE_RANGE_M = 2.0;
export const INTAKE_RANGE_M = 1.2;
export const AUTO_LEAVE_X_M = 3.3;
export const AUTON_DURATION_SEC = 15.0;
export const TELEOP_DURATION_SEC = 120.0;

/** CAD scale presets */
export const CAD_SCALE_FACTORS: Record<CadScalePreset, number> = {
  meters: 1.0,
  millimeters: 0.001,
  inches: 0.0254,
};

/** CAD rotation presets (Euler XYZ radians) */
export const CAD_ROTATION_EULER: Record<CadRotationPreset, Vec3> = {
  'y-up': { x: 0, y: 0, z: 0 },
  'z-up': { x: -Math.PI / 2, y: 0, z: 0 },
  'yaw-90': { x: 0, y: Math.PI / 2, z: 0 },
};

export interface CameraPresetConfig {
  id: CameraId;
  hotkey: string;
  label: string;
  shortLabel: string;
  alliance?: 'red' | 'blue';
  /** Position in WPILib field coordinates (for static cameras) */
  wpiPos?: Vec3;
  /** Look-at target in WPILib field coordinates */
  wpiTarget?: Vec3;
  fov: number;
}

/**
 * All 8 cameras:
 * - Keys 1-3: Red Alliance Stations behind Red wall (wx=17.5 m, wz=1.65 m) looking toward Blue
 * - Keys 4-6: Blue Alliance Stations behind Blue wall (wx=-1.05 m, wz=1.65 m) looking toward Red
 * - Key R: Robot-Mounted First-Person POV
 * - Key 0: Overhead / Free Orbit Camera
 */
export const CAMERA_PRESETS: Record<CameraId, CameraPresetConfig> = {
  'red-left': {
    id: 'red-left',
    hotkey: '1',
    label: 'Red Station 1 (Left)',
    shortLabel: '1 · RED 1',
    alliance: 'red',
    wpiPos: { x: 17.5, y: 1.85, z: 1.65 },
    wpiTarget: { x: 6.5, y: 3.6, z: 0.55 },
    fov: 58,
  },
  'red-center': {
    id: 'red-center',
    hotkey: '2',
    label: 'Red Station 2 (Center)',
    shortLabel: '2 · RED 2',
    alliance: 'red',
    wpiPos: { x: 17.5, y: 4.115, z: 1.65 },
    wpiTarget: { x: 5.5, y: 4.115, z: 0.55 },
    fov: 58,
  },
  'red-right': {
    id: 'red-right',
    hotkey: '3',
    label: 'Red Station 3 (Right)',
    shortLabel: '3 · RED 3',
    alliance: 'red',
    wpiPos: { x: 17.5, y: 6.38, z: 1.65 },
    wpiTarget: { x: 6.5, y: 4.63, z: 0.55 },
    fov: 58,
  },
  'blue-left': {
    id: 'blue-left',
    hotkey: '4',
    label: 'Blue Station 1 (Left)',
    shortLabel: '4 · BLUE 1',
    alliance: 'blue',
    wpiPos: { x: -1.05, y: 6.38, z: 1.65 },
    wpiTarget: { x: 8.5, y: 4.63, z: 0.55 },
    fov: 58,
  },
  'blue-center': {
    id: 'blue-center',
    hotkey: '5',
    label: 'Blue Station 2 (Center)',
    shortLabel: '5 · BLUE 2',
    alliance: 'blue',
    wpiPos: { x: -1.05, y: 4.115, z: 1.65 },
    wpiTarget: { x: 9.0, y: 4.115, z: 0.55 },
    fov: 58,
  },
  'blue-right': {
    id: 'blue-right',
    hotkey: '6',
    label: 'Blue Station 3 (Right)',
    shortLabel: '6 · BLUE 3',
    alliance: 'blue',
    wpiPos: { x: -1.05, y: 1.85, z: 1.65 },
    wpiTarget: { x: 8.5, y: 3.6, z: 0.55 },
    fov: 58,
  },
  robot: {
    id: 'robot',
    hotkey: 'R',
    label: 'Robot First-Person POV',
    shortLabel: 'R · ROBOT',
    fov: 72,
  },
  overhead: {
    id: 'overhead',
    hotkey: '0',
    label: 'Overhead Free Orbit',
    shortLabel: '0 · ORBIT',
    fov: 48,
  },
};

export interface GamePieceSpawn {
  id: string;
  kind: 'note' | 'cube';
  massKg: number;
  wpiX: number;
  wpiY: number;
}

/**
 * 10 dynamic 5 kg FRC game pieces placed near the Blue start zone and midfield
 * so physics interactions are immediate, dramatic, and repeatable.
 */
export const GAME_PIECE_SPAWNS: ReadonlyArray<GamePieceSpawn> = [
  // Immediate cluster in front of default robot start (wx=2.0, wy=4.115)
  { id: 'note-start-center', kind: 'note', massKg: 5.0, wpiX: 3.65, wpiY: 4.115 },
  { id: 'note-start-left', kind: 'note', massKg: 5.0, wpiX: 4.25, wpiY: 4.78 },
  { id: 'note-start-right', kind: 'note', massKg: 5.0, wpiX: 4.25, wpiY: 3.45 },
  // Midfield line (wx = 8.23)
  { id: 'note-mid-1', kind: 'note', massKg: 5.0, wpiX: 8.23, wpiY: 1.25 },
  { id: 'cube-mid-2', kind: 'cube', massKg: 5.0, wpiX: 8.23, wpiY: 2.68 },
  { id: 'note-mid-3', kind: 'note', massKg: 5.0, wpiX: 8.23, wpiY: 4.115 },
  { id: 'cube-mid-4', kind: 'cube', massKg: 5.0, wpiX: 8.23, wpiY: 5.55 },
  { id: 'note-mid-5', kind: 'note', massKg: 5.0, wpiX: 8.23, wpiY: 6.98 },
  // Red wing pieces
  { id: 'note-red-1', kind: 'note', massKg: 5.0, wpiX: 12.6, wpiY: 3.15 },
  { id: 'note-red-2', kind: 'note', massKg: 5.0, wpiX: 12.6, wpiY: 5.08 },
];

/** Stage truss pillar positions in WPILib coordinates (symmetric, leaves center lane clear) */
export const STAGE_PILLAR_SPAWNS: ReadonlyArray<{
  id: string;
  alliance: 'blue' | 'red';
  wpiX: number;
  wpiY: number;
}> = [
  { id: 'stage-blue-left', alliance: 'blue', wpiX: 5.15, wpiY: 6.25 },
  { id: 'stage-blue-right', alliance: 'blue', wpiX: 5.15, wpiY: 1.98 },
  { id: 'stage-red-left', alliance: 'red', wpiX: 11.31, wpiY: 6.25 },
  { id: 'stage-red-right', alliance: 'red', wpiX: 11.31, wpiY: 1.98 },
];
