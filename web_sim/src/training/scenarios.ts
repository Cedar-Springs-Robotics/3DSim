import type { CameraId, SimMode } from '../core/types';

export type ScenarioId =
  | 'free'
  | 'figure8'
  | 'box-dock'
  | 'field-rel-spin'
  | 'cycle-rush'
  | 'defense-gauntlet'
  | 'blind-pov';

export type DifficultyTier = 'Beginner' | 'Intermediate' | 'Advanced';
export type MedalTier = 'gold' | 'silver' | 'bronze' | 'none';

export interface StartPoseDef {
  wpiX: number;
  wpiY: number;
  headingDeg: number;
}

export interface GateDef {
  id: string;
  label: string;
  wpiX: number;
  wpiY: number;
  /** Facing direction of gate opening in WPILib degrees (for visual ring orientation) */
  headingDeg: number;
  /** Trigger radius in meters */
  radiusM: number;
}

export interface DockPadDef {
  id: string;
  label: string;
  wpiX: number;
  wpiY: number;
  headingDeg: number;
  posToleranceM: number;
  headingToleranceDeg: number;
  maxSpeedMps: number;
  holdDurationSec: number;
}

export interface ConeObstacleDef {
  id: string;
  wpiX: number;
  wpiY: number;
  radiusM: number;
  penaltySec: number;
  cooldownSec: number;
}

export interface DefenderPatrolDef {
  id: string;
  label: string;
  wpiX: number;
  yMin: number;
  yMax: number;
  /** Full back-and-forth oscillation period in seconds */
  periodSec: number;
  /** Initial phase offset in radians */
  phaseRad: number;
  halfExtentM: number;
  penaltySec: number;
  cooldownSec: number;
}

export interface ScoringZoneDef {
  id: string;
  label: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

export interface TargetPieceDef {
  id: string;
  kind: 'note';
  massKg: number;
  wpiX: number;
  wpiY: number;
}

export interface MedalThresholds {
  goldSec: number;
  silverSec: number;
  bronzeSec: number;
}

export interface ScenarioDefinition {
  id: Exclude<ScenarioId, 'free'>;
  order: number;
  title: string;
  difficulty: DifficultyTier;
  skillTag: string;
  description: string;
  coachingTip: string;
  startPose: StartPoseDef;
  recommendedCamera: CameraId;
  recommendedMode: SimMode;
  forceFieldRelative?: boolean;
  gates: GateDef[];
  docks: DockPadDef[];
  cones: ConeObstacleDef[];
  defenders: DefenderPatrolDef[];
  scoringZone?: ScoringZoneDef;
  targetPieces: TargetPieceDef[];
  requiredSpinDeg: number;
  medals: MedalThresholds;
}

export interface ScenarioMetadata {
  id: ScenarioId;
  title: string;
  difficulty: DifficultyTier | null;
  skillTag: string;
  description: string;
  recommendedCamera: CameraId;
  recommendedMode: SimMode;
  medals: MedalThresholds | null;
}

/**
 * Helper to generate 6 orbital gates on a circle around a center point (WPILib coordinates).
 */
function buildOrbitalGates(centerX: number, centerY: number, radiusM: number): GateDef[] {
  // Start pose is at (5.43, 4.115) which is angle 180 deg from (8.23, 4.115).
  // Travel clockwise around the circle: 120° -> 60° -> 0° -> -60° -> -120° -> 180° (finish back at start).
  const anglesDeg = [120, 60, 0, -60, -120, 180];
  return anglesDeg.map((deg, idx) => {
    const rad = (deg * Math.PI) / 180;
    const wpiX = Number((centerX + radiusM * Math.cos(rad)).toFixed(3));
    const wpiY = Number((centerY + radiusM * Math.sin(rad)).toFixed(3));
    // Tangent heading for clockwise orbit is deg - 90
    const tangentDeg = deg - 90;
    return {
      id: `orbit-${idx + 1}`,
      label: `Orbit Gate ${idx + 1}`,
      wpiX,
      wpiY,
      headingDeg: tangentDeg,
      radiusM: 0.78,
    };
  });
}

export const TRAINING_SCENARIOS: ReadonlyArray<ScenarioDefinition> = [
  {
    id: 'figure8',
    order: 1,
    title: 'Figure-8 Swerve Slalom',
    difficulty: 'Beginner',
    skillTag: 'Swerve Cornering & Flow',
    description:
      'Weave a clean Figure-8 through 8 sequential gates around two midfield pylons without clipping either cone.',
    coachingTip: 'Feather WASD smoothly through turns — clipping a pylon adds +2.0s!',
    startPose: { wpiX: 2.5, wpiY: 4.115, headingDeg: 0 },
    recommendedCamera: 'blue-center',
    recommendedMode: 'physics',
    gates: [
      { id: 'f8-1', label: 'Blue Upper Entry', wpiX: 4.2, wpiY: 5.45, headingDeg: 25, radiusM: 0.78 },
      { id: 'f8-2', label: 'Blue Upper Exit', wpiX: 6.8, wpiY: 5.45, headingDeg: -35, radiusM: 0.78 },
      { id: 'f8-3', label: 'Midfield Cross (South)', wpiX: 8.23, wpiY: 4.115, headingDeg: -42, radiusM: 0.78 },
      { id: 'f8-4', label: 'Red Lower Entry', wpiX: 9.7, wpiY: 2.75, headingDeg: 20, radiusM: 0.78 },
      { id: 'f8-5', label: 'Red Far Apex', wpiX: 12.6, wpiY: 4.115, headingDeg: 90, radiusM: 0.78 },
      { id: 'f8-6', label: 'Red Upper Exit', wpiX: 9.7, wpiY: 5.45, headingDeg: -145, radiusM: 0.78 },
      { id: 'f8-7', label: 'Midfield Cross (Return)', wpiX: 8.23, wpiY: 4.115, headingDeg: -148, radiusM: 0.78 },
      { id: 'f8-8', label: 'Blue Lower Finish', wpiX: 4.2, wpiY: 2.75, headingDeg: 145, radiusM: 0.78 },
    ],
    docks: [],
    cones: [
      { id: 'pylon-blue', wpiX: 5.5, wpiY: 4.115, radiusM: 0.2, penaltySec: 2.0, cooldownSec: 1.2 },
      { id: 'pylon-red', wpiX: 11.0, wpiY: 4.115, radiusM: 0.2, penaltySec: 2.0, cooldownSec: 1.2 },
    ],
    defenders: [],
    targetPieces: [],
    requiredSpinDeg: 0,
    medals: { goldSec: 18, silverSec: 26, bronzeSec: 40 },
  },
  {
    id: 'box-dock',
    order: 2,
    title: 'Precision Bumper Docking',
    difficulty: 'Beginner',
    skillTag: 'Alignment & Precision Mode',
    description:
      'Align bumpers precisely on 4 sequential floor docking pads matching both position and heading chevron.',
    coachingTip: 'Hold Shift for Precision Mode — match the green chevron and stop steady for 0.75s!',
    startPose: { wpiX: 2.0, wpiY: 4.115, headingDeg: 0 },
    recommendedCamera: 'blue-center',
    recommendedMode: 'physics',
    gates: [],
    docks: [
      {
        id: 'dock-north',
        label: 'North Station',
        wpiX: 4.6,
        wpiY: 5.8,
        headingDeg: 90,
        posToleranceM: 0.35,
        headingToleranceDeg: 14,
        maxSpeedMps: 0.35,
        holdDurationSec: 0.75,
      },
      {
        id: 'dock-mid',
        label: 'Midfield Center',
        wpiX: 8.23,
        wpiY: 4.115,
        headingDeg: 0,
        posToleranceM: 0.35,
        headingToleranceDeg: 14,
        maxSpeedMps: 0.35,
        holdDurationSec: 0.75,
      },
      {
        id: 'dock-south',
        label: 'South Station',
        wpiX: 11.8,
        wpiY: 2.4,
        headingDeg: -90,
        posToleranceM: 0.35,
        headingToleranceDeg: 14,
        maxSpeedMps: 0.35,
        holdDurationSec: 0.75,
      },
      {
        id: 'dock-feeder',
        label: 'Blue Feeder Wall',
        wpiX: 1.4,
        wpiY: 4.115,
        headingDeg: 180,
        posToleranceM: 0.35,
        headingToleranceDeg: 14,
        maxSpeedMps: 0.35,
        holdDurationSec: 0.75,
      },
    ],
    cones: [],
    defenders: [],
    targetPieces: [],
    requiredSpinDeg: 0,
    medals: { goldSec: 20, silverSec: 30, bronzeSec: 45 },
  },
  {
    id: 'field-rel-spin',
    order: 3,
    title: 'Field-Relative Orbit & Pirouette',
    difficulty: 'Intermediate',
    skillTag: 'Field-Relative Mastery',
    description:
      'Orbit the central pylon through 6 checkpoints while continuously spinning at least 360° in Field-Relative mode.',
    coachingTip: 'Hold Q or E while steering WASD around the circle — Field-Relative keeps translation locked!',
    startPose: { wpiX: 5.43, wpiY: 4.115, headingDeg: 0 },
    recommendedCamera: 'blue-center',
    recommendedMode: 'physics',
    forceFieldRelative: true,
    gates: buildOrbitalGates(8.23, 4.115, 2.8),
    docks: [],
    cones: [
      { id: 'pylon-center', wpiX: 8.23, wpiY: 4.115, radiusM: 0.22, penaltySec: 2.0, cooldownSec: 1.2 },
    ],
    defenders: [],
    targetPieces: [],
    requiredSpinDeg: 360,
    medals: { goldSec: 16, silverSec: 24, bronzeSec: 36 },
  },
  {
    id: 'cycle-rush',
    order: 4,
    title: 'Game-Piece Delivery Cycle',
    difficulty: 'Intermediate',
    skillTag: 'Match Cycling & Physics',
    description:
      'Push all 3 highlighted 5 kg orange Notes into the glowing emerald Blue Scoring Zone using Rapier3D physics.',
    coachingTip: 'Wrap around behind each orange Note and push it cleanly into the glowing emerald zone!',
    startPose: { wpiX: 2.0, wpiY: 4.115, headingDeg: 0 },
    recommendedCamera: 'blue-center',
    recommendedMode: 'physics',
    gates: [],
    docks: [],
    cones: [],
    defenders: [],
    scoringZone: {
      id: 'blue-scoring-zone',
      label: 'Blue Scoring Zone',
      xMin: 0.25,
      xMax: 2.35,
      yMin: 2.3,
      yMax: 5.93,
    },
    targetPieces: [
      { id: 'cycle-note-1', kind: 'note', massKg: 5.0, wpiX: 4.2, wpiY: 4.115 },
      { id: 'cycle-note-2', kind: 'note', massKg: 5.0, wpiX: 6.0, wpiY: 2.3 },
      { id: 'cycle-note-3', kind: 'note', massKg: 5.0, wpiX: 6.0, wpiY: 5.9 },
    ],
    requiredSpinDeg: 0,
    medals: { goldSec: 25, silverSec: 38, bronzeSec: 55 },
  },
  {
    id: 'defense-gauntlet',
    order: 5,
    title: 'Defense Evasion Gauntlet',
    difficulty: 'Advanced',
    skillTag: 'Match Awareness & Evasion',
    description:
      'Race Blue Wing -> Red Wing -> Blue Wing past 4 cones and 2 patrolling Red-bumper Defender robots without fouls.',
    coachingTip: 'Read the Red Defender patrol lanes and shoot the gap — contact costs a +3.0s foul!',
    startPose: { wpiX: 1.6, wpiY: 4.115, headingDeg: 0 },
    recommendedCamera: 'blue-center',
    recommendedMode: 'physics',
    gates: [
      { id: 'def-1', label: 'Blue Wing Entry', wpiX: 4.5, wpiY: 4.115, headingDeg: 0, radiusM: 0.8 },
      { id: 'def-2', label: 'Midfield Breach', wpiX: 8.5, wpiY: 4.115, headingDeg: 0, radiusM: 0.8 },
      { id: 'def-3', label: 'Red Wing North', wpiX: 13.2, wpiY: 5.6, headingDeg: -90, radiusM: 0.8 },
      { id: 'def-4', label: 'Red Wing South', wpiX: 13.2, wpiY: 2.6, headingDeg: 180, radiusM: 0.8 },
      { id: 'def-5', label: 'Midfield Return', wpiX: 8.5, wpiY: 4.115, headingDeg: 180, radiusM: 0.8 },
      { id: 'def-6', label: 'Blue Home Finish', wpiX: 2.2, wpiY: 4.115, headingDeg: 180, radiusM: 0.8 },
    ],
    docks: [],
    cones: [
      { id: 'def-cone-1', wpiX: 3.9, wpiY: 5.3, radiusM: 0.18, penaltySec: 3.0, cooldownSec: 1.5 },
      { id: 'def-cone-2', wpiX: 3.9, wpiY: 2.9, radiusM: 0.18, penaltySec: 3.0, cooldownSec: 1.5 },
      { id: 'def-cone-3', wpiX: 8.5, wpiY: 5.5, radiusM: 0.18, penaltySec: 3.0, cooldownSec: 1.5 },
      { id: 'def-cone-4', wpiX: 8.5, wpiY: 2.7, radiusM: 0.18, penaltySec: 3.0, cooldownSec: 1.5 },
    ],
    defenders: [
      {
        id: 'defender-blue-mid',
        label: 'Red Defender 1',
        wpiX: 6.4,
        yMin: 1.8,
        yMax: 6.4,
        periodSec: 5.2,
        phaseRad: 0,
        halfExtentM: 0.43,
        penaltySec: 3.0,
        cooldownSec: 1.5,
      },
      {
        id: 'defender-red-mid',
        label: 'Red Defender 2',
        wpiX: 10.6,
        yMin: 1.8,
        yMax: 6.4,
        periodSec: 5.2,
        phaseRad: Math.PI,
        halfExtentM: 0.43,
        penaltySec: 3.0,
        cooldownSec: 1.5,
      },
    ],
    targetPieces: [],
    requiredSpinDeg: 0,
    medals: { goldSec: 22, silverSec: 32, bronzeSec: 48 },
  },
  {
    id: 'blind-pov',
    order: 6,
    title: 'Far-Side Driver Station Challenge',
    difficulty: 'Advanced',
    skillTag: 'Real Competition POV',
    description:
      'Drive from the far Red Station 1 perspective across midfield cones through 4 gates and finish with a precision dock.',
    coachingTip: 'Driving from far Red Station 1! Press R anytime for Robot-Mounted POV behind trusses.',
    startPose: { wpiX: 2.2, wpiY: 1.8, headingDeg: 0 },
    recommendedCamera: 'red-left',
    recommendedMode: 'physics',
    gates: [
      { id: 'blind-1', label: 'Blue Wing Approach', wpiX: 5.2, wpiY: 3.6, headingDeg: 0, radiusM: 0.8 },
      { id: 'blind-2', label: 'Midfield South', wpiX: 8.23, wpiY: 1.8, headingDeg: 90, radiusM: 0.8 },
      { id: 'blind-3', label: 'Midfield North', wpiX: 8.23, wpiY: 6.4, headingDeg: 0, radiusM: 0.8 },
      { id: 'blind-4', label: 'Red Wing Entry', wpiX: 11.8, wpiY: 4.115, headingDeg: 45, radiusM: 0.8 },
    ],
    docks: [
      {
        id: 'blind-dock',
        label: 'Far Red Corner Dock',
        wpiX: 13.8,
        wpiY: 6.4,
        headingDeg: 0,
        posToleranceM: 0.38,
        headingToleranceDeg: 15,
        maxSpeedMps: 0.35,
        holdDurationSec: 0.6,
      },
    ],
    cones: [
      { id: 'blind-cone-1', wpiX: 7.2, wpiY: 2.4, radiusM: 0.18, penaltySec: 2.0, cooldownSec: 1.2 },
      { id: 'blind-cone-2', wpiX: 7.2, wpiY: 5.8, radiusM: 0.18, penaltySec: 2.0, cooldownSec: 1.2 },
      { id: 'blind-cone-3', wpiX: 9.4, wpiY: 3.3, radiusM: 0.18, penaltySec: 2.0, cooldownSec: 1.2 },
      { id: 'blind-cone-4', wpiX: 9.4, wpiY: 5.0, radiusM: 0.18, penaltySec: 2.0, cooldownSec: 1.2 },
    ],
    defenders: [],
    targetPieces: [],
    requiredSpinDeg: 0,
    medals: { goldSec: 24, silverSec: 35, bronzeSec: 50 },
  },
];

export const SCENARIO_BY_ID: ReadonlyMap<Exclude<ScenarioId, 'free'>, ScenarioDefinition> = new Map(
  TRAINING_SCENARIOS.map((s) => [s.id, s]),
);

export function getScenarioDefinition(id: ScenarioId): ScenarioDefinition | null {
  if (id === 'free') return null;
  return SCENARIO_BY_ID.get(id) ?? null;
}

export function getNextScenarioId(id: ScenarioId): ScenarioId | null {
  const current = getScenarioDefinition(id);
  if (!current) return null;
  const idx = TRAINING_SCENARIOS.findIndex((s) => s.id === current.id);
  if (idx < 0 || idx >= TRAINING_SCENARIOS.length - 1) return null;
  return TRAINING_SCENARIOS[idx + 1].id;
}

export function listScenarioMetadata(): ScenarioMetadata[] {
  const freeMeta: ScenarioMetadata = {
    id: 'free',
    title: 'Free Practice',
    difficulty: null,
    skillTag: 'Open Field',
    description: 'Open FRC arena with all 10 dynamic 5 kg game pieces and unrestricted driving.',
    recommendedCamera: 'overhead',
    recommendedMode: 'physics',
    medals: null,
  };
  return [
    freeMeta,
    ...TRAINING_SCENARIOS.map((s) => ({
      id: s.id,
      title: s.title,
      difficulty: s.difficulty,
      skillTag: s.skillTag,
      description: s.description,
      recommendedCamera: s.recommendedCamera,
      recommendedMode: s.recommendedMode,
      medals: s.medals,
    })),
  ];
}

export function evaluateMedal(totalSec: number, medals: MedalThresholds): MedalTier {
  if (totalSec <= medals.goldSec) return 'gold';
  if (totalSec <= medals.silverSec) return 'silver';
  if (totalSec <= medals.bronzeSec) return 'bronze';
  return 'none';
}
