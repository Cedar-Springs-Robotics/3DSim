export type UserRole = 'admin' | 'player';

export interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  enabled: boolean;
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface UserPublic {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  enabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface SessionInfo {
  token: string;
  userId: string;
  createdAtMs: number;
  expiresAtMs: number;
}

export type AllianceColor = 'blue' | 'red';
export type SeatRole = 'blue' | 'red' | 'spectator';
export type PreferredSide = 'auto' | 'blue' | 'red' | 'spectator';
export type MatchPhase = 'STANDBY' | 'AUTON' | 'TELEOP' | 'FINISHED';
export type DriveMode = 'swerve-field' | 'swerve-robot' | 'arcade' | 'tank';
export type SpeedProfile = 'rookie' | 'standard' | 'turbo';
export type ScoringTargetId = 'blue-speaker' | 'red-speaker' | 'blue-amp' | 'red-amp';

export type MedalTier = 'none' | 'bronze' | 'silver' | 'gold';

export interface TrainingPBRecord {
  bestTimeSec: number;
  medal: MedalTier;
  attempts: number;
  updatedAt: string;
}

export type BindableActionId =
  | 'intake'
  | 'shootSpeaker'
  | 'scoreAmp'
  | 'smartAction'
  | 'precisionSlow'
  | 'toggleMode'
  | 'cycleDriveMode'
  | 'toggleFieldRelative'
  | 'resetField'
  | 'restartDrill'
  | 'toggleTraining'
  | 'toggleMatch'
  | 'toggleBotConfig'
  | 'toggleMiniMap'
  | 'toggleMultiplayer'
  | 'cameraRobot'
  | 'cameraOverhead';

export interface ActionBinding {
  key: string | null;
  gamepadButton: number | null;
}

export type ControlBindings = Partial<Record<BindableActionId, ActionBinding>>;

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
  controlBindings?: ControlBindings;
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

export interface ModuleState {
  angleDeg: number;
  speedMps: number;
}

export interface MultiplayerPlayerState {
  id: string;
  username: string;
  displayName: string;
  role: SeatRole;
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
  modules: [ModuleState, ModuleState, ModuleState, ModuleState];
}

export interface MultiplayerPieceState {
  id: string;
  kind: 'note' | 'cube';
  x: number;
  y: number;
  yawRad: number;
  active: boolean;
  respawnRemainingSec: number;
}

export interface AllianceScoreSummary {
  total: number;
  auto: number;
  teleop: number;
  speakerCount: number;
  ampCount: number;
  leaveCount: number;
}

export interface MultiplayerMatchState {
  phase: MatchPhase;
  timeRemaining: number;
  blue: AllianceScoreSummary;
  red: AllianceScoreSummary;
  lastEvent: string;
  lastEventSeq: number;
}

export interface RoomSummary {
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

export interface RoomSnapshot {
  code: string;
  name: string;
  maxPerSide: number;
  players: MultiplayerPlayerState[];
  pieces: MultiplayerPieceState[];
  match: MultiplayerMatchState;
  serverTimeMs: number;
}

export interface ShotFxEvent {
  playerId: string;
  playerName: string;
  alliance: AllianceColor;
  fromX: number;
  fromY: number;
  target: ScoringTargetId;
  points: number;
}

export type ClientToServerMessage =
  | { type: 'list_rooms' }
  | { type: 'create_room'; name?: string; preferredSide?: PreferredSide }
  | { type: 'join_room'; code: string; preferredSide?: PreferredSide }
  | { type: 'switch_side'; side: SeatRole }
  | { type: 'leave_room' }
  | {
      type: 'pose';
      x: number;
      y: number;
      headingDeg: number;
      vx: number;
      vy: number;
      omegaDegPerSec: number;
      driveMode?: DriveMode;
      modules?: ModuleState[];
    }
  | {
      type: 'piece_sync';
      pieces: Array<{ id: string; x: number; y: number; yawRad?: number }>;
    }
  | { type: 'intake' }
  | { type: 'shoot_speaker' }
  | { type: 'score_amp' }
  | { type: 'preload' }
  | { type: 'match_command'; command: 'start-match' | 'start-teleop' | 'reset' }
  | { type: 'ping'; clientTimeMs?: number };

export type ServerToClientMessage =
  | {
      type: 'welcome';
      clientId: string;
      user: { id: string; username: string; displayName: string; role: UserRole };
      maxPerSide: number;
    }
  | { type: 'room_list'; rooms: RoomSummary[] }
  | { type: 'room_joined'; yourId: string; snapshot: RoomSnapshot }
  | { type: 'room_left'; reason?: string }
  | { type: 'room_state'; snapshot: RoomSnapshot }
  | { type: 'teleport'; x: number; y: number; headingDeg: number; hasGamePiece: boolean }
  | { type: 'shot_fx'; shot: ShotFxEvent }
  | { type: 'toast'; message: string; level?: 'info' | 'success' | 'warn' | 'error' }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong'; clientTimeMs?: number; serverTimeMs: number };
