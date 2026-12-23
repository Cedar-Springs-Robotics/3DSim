import './styles.css';
import type {
  AllianceColor,
  AutonId,
  CadRotationPreset,
  CadScalePreset,
  CameraId,
  DriveMode,
  MatchStateSnapshot,
  SimMode,
  SimStateSnapshot,
  SpeedProfile,
} from './core/types';
import { SimEngine } from './scene/simEngine';
import type { ScenarioMetadata } from './training/scenarios';
import type { TrainingStateSnapshot } from './training/trainingManager';
import { HudController } from './ui/hudController';

export interface FrcSimTestHook {
  getState: () => SimStateSnapshot;
  setDriveInput: (vx: number | null, vy?: number, omega?: number) => void;
  clearDriveInput: () => void;
  setCamera: (camera: CameraId | string) => void;
  focusRobot: (offsetX?: number, offsetY?: number, offsetZ?: number) => void;
  setMode: (mode: SimMode) => void;
  setFieldRelative: (enabled: boolean) => void;
  setAlliance: (alliance: AllianceColor) => void;
  reset: (x?: number, y?: number, headingDeg?: number) => void;
  loadGlbUrl: (url: string) => Promise<{
    fileName: string;
    meshCount: number;
    sizeMeters: { x: number; y: number; z: number };
  }>;
  setCadTransform: (scalePreset: CadScalePreset, rotationPreset: CadRotationPreset) => void;
  resetCad: () => void;
  setNt4Url: (url: string) => void;
  listScenarios: () => ScenarioMetadata[];
  startScenario: (id: string) => TrainingStateSnapshot;
  stopScenario: () => void;
  getScenarioState: () => TrainingStateSnapshot;
  setTrainingDrawerOpen: (open: boolean) => void;
  // Multi-Drive, Autonomous & Match Scoring hooks
  setDriveMode: (mode: DriveMode) => void;
  setSpeedProfile: (profile: SpeedProfile) => void;
  setTankInput: (left: number | null, right?: number) => void;
  setArcadeInput: (throttle: number | null, turn?: number) => void;
  selectAuton: (id: AutonId) => void;
  runAuton: () => void;
  startMatch: () => void;
  startTeleop: () => void;
  resetMatch: () => void;
  triggerIntake: () => boolean;
  triggerShootSpeaker: () => boolean;
  triggerScoreAmp: () => boolean;
  preloadNote: () => void;
  getMatchState: () => MatchStateSnapshot;
  setMatchPanelOpen: (open: boolean) => void;
}

declare global {
  interface Window {
    __FRC_SIM__?: FrcSimTestHook;
  }
}

const CAMERA_ALIASES: Record<string, CameraId> = {
  '1': 'red-left',
  '2': 'red-center',
  '3': 'red-right',
  '4': 'blue-left',
  '5': 'blue-center',
  '6': 'blue-right',
  r: 'robot',
  R: 'robot',
  '0': 'overhead',
};

async function bootstrap(): Promise<void> {
  const viewport = document.getElementById('viewport');
  if (!viewport) {
    throw new Error('Missing #viewport element');
  }

  let hud: HudController | null = null;
  const engine = new SimEngine(viewport, {
    onHudUpdate: (snap) => hud?.render(snap),
    onToggleTrainingDrawer: () => hud?.toggleTrainingDrawer(),
    onToggleMatchPanel: () => hud?.toggleMatchPanel(),
    onScoreToast: (msg) => hud?.showScoreToast(msg),
    onEscape: () => hud?.handleEscape(),
  });
  hud = new HudController(engine);

  // Expose thin deterministic observer/automation hook alongside normal keyboard & UI controls
  window.__FRC_SIM__ = {
    getState: () => engine.getSnapshot(),
    setDriveInput: (vx, vy = 0, omega = 0) => engine.input.setProgrammaticDrive(vx, vy, omega),
    clearDriveInput: () => engine.input.clearAllOverrides(),
    setCamera: (cam) => {
      const resolved = CAMERA_ALIASES[cam] ?? (cam as CameraId);
      engine.setCamera(resolved);
    },
    focusRobot: (ox, oy, oz) => engine.focusRobot(ox, oy, oz),
    setMode: (mode) => engine.setMode(mode),
    setFieldRelative: (enabled) => engine.setFieldRelative(enabled),
    setAlliance: (alliance) => engine.setAlliance(alliance),
    reset: (x, y, headingDeg) => engine.resetAll(x, y, headingDeg),
    loadGlbUrl: (url) => engine.cadLoader.loadFromUrl(url),
    setCadTransform: (scalePreset, rotationPreset) => {
      engine.cadLoader.setScalePreset(scalePreset);
      engine.cadLoader.setRotationPreset(rotationPreset);
    },
    resetCad: () => engine.cadLoader.resetToDefault(),
    setNt4Url: (url) => engine.nt4.setUrl(url),
    listScenarios: () => engine.listScenarios(),
    startScenario: (id) => {
      hud?.setTrainingDrawerOpen(false);
      return engine.startScenario(id);
    },
    stopScenario: () => engine.stopScenario(),
    getScenarioState: () => engine.getScenarioState(),
    setTrainingDrawerOpen: (open) => hud?.setTrainingDrawerOpen(open),
    // Multi-Drive, Autonomous & Match Scoring
    setDriveMode: (mode) => engine.setDriveMode(mode),
    setSpeedProfile: (profile) => engine.setSpeedProfile(profile),
    setTankInput: (left, right = 0) => engine.input.setProgrammaticTank(left, right),
    setArcadeInput: (throttle, turn = 0) => engine.input.setProgrammaticArcade(throttle, turn),
    selectAuton: (id) => engine.selectAuton(id),
    runAuton: () => engine.runAuton(),
    startMatch: () => engine.startMatch(),
    startTeleop: () => engine.startTeleop(),
    resetMatch: () => engine.resetMatch(),
    triggerIntake: () => engine.triggerIntake(),
    triggerShootSpeaker: () => engine.triggerShootSpeaker(),
    triggerScoreAmp: () => engine.triggerScoreAmp(),
    preloadNote: () => engine.preloadNote(),
    getMatchState: () => engine.getMatchState(),
    setMatchPanelOpen: (open) => hud?.setMatchPanelOpen(open),
  };

  await engine.start();
}

void bootstrap();
