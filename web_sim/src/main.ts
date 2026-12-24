import './styles.css';
import {
  exportCustomAutonToJava,
  type CustomAutonWaypoint,
} from './core/customAuton';
import type {
  AllianceColor,
  AutonId,
  CadRotationPreset,
  CadScalePreset,
  CameraId,
  DriveMode,
  GamepadCalibration,
  GhostStateSnapshot,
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
  setBotConfigOpen: (open: boolean) => void;
  // 5 High-Impact Feature & Onboarding hooks
  setMiniMapVisible: (visible: boolean) => void;
  setTouchControlsVisible: (visible: boolean) => void;
  setTouchInput: (lx: number, ly: number, rx?: number, ry?: number) => void;
  setGamepadCalibration: (cal: Partial<GamepadCalibration>) => GamepadCalibration;
  openGamepadModal: (open: boolean) => void;
  openAutonBuilder: (open: boolean) => void;
  runCustomAuton: (waypoints: CustomAutonWaypoint[], preload?: boolean) => void;
  exportCustomAutonJava: (waypoints: CustomAutonWaypoint[], preload?: boolean) => string;
  getGhostState: () => GhostStateSnapshot;
  dismissOnboarding: () => void;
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

function setBootOverlayState(
  state: 'loading' | 'ready' | 'error',
  errorMessage?: string,
): void {
  const overlay = document.getElementById('sim-boot-overlay');
  if (!overlay) return;
  const spinner = document.getElementById('boot-spinner');
  const title = document.getElementById('boot-title');
  const msg = document.getElementById('boot-message');
  const retryBtn = document.getElementById('btn-boot-retry');

  if (state === 'ready') {
    overlay.classList.add('hidden');
    return;
  }

  overlay.classList.remove('hidden');
  if (state === 'loading') {
    spinner?.classList.remove('hidden');
    retryBtn?.classList.add('hidden');
    if (title) title.textContent = 'Starting FRC MAXSwerve Simulator';
    if (msg) msg.textContent = 'Initializing 3D arena & Rapier3D physics engine…';
  } else {
    spinner?.classList.add('hidden');
    retryBtn?.classList.remove('hidden');
    if (title) title.textContent = 'Simulator Initialization Failed';
    if (msg) {
      msg.textContent =
        errorMessage || 'Could not initialize WebGL or Rapier3D physics. Check browser WebGL support and retry.';
    }
  }
}

let activeEngine: SimEngine | null = null;
let activeHud: HudController | null = null;
let retryListenerBound = false;

function disposeActiveInstances(): void {
  activeHud?.dispose();
  activeHud = null;
  activeEngine?.dispose();
  activeEngine = null;
}

async function bootstrap(): Promise<void> {
  setBootOverlayState('loading');
  if (!retryListenerBound) {
    const retryBtn = document.getElementById('btn-boot-retry');
    retryBtn?.addEventListener('click', () => {
      void bootstrap();
    });
    retryListenerBound = true;
  }

  disposeActiveInstances();

  try {
    const viewport = document.getElementById('viewport');
    if (!viewport) {
      throw new Error('Missing #viewport element');
    }

    let hud: HudController | null = null;
    const engine = new SimEngine(viewport, {
      onHudUpdate: (snap) => hud?.render(snap),
      onToggleTrainingDrawer: () => hud?.toggleTrainingDrawer(),
      onToggleMatchPanel: () => hud?.toggleMatchPanel(),
      onToggleBotConfig: () => hud?.toggleBotConfigPanel(),
      onToggleMiniMap: () => hud?.toggleMiniMap(),
      onScoreToast: (msg) => hud?.showScoreToast(msg),
      onEscape: () => hud?.handleEscape(),
      getModalState: () => hud?.getModalState() ?? 'none',
    });
    activeEngine = engine;
    hud = new HudController(engine);
    activeHud = hud;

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
      setBotConfigOpen: (open) => hud?.setBotConfigOpen(open),
      // 5 High-Impact Feature & Onboarding hooks
      setMiniMapVisible: (visible) => hud?.setMiniMapVisible(visible),
      setTouchControlsVisible: (visible) => hud?.setTouchControlsVisible(visible),
      setTouchInput: (lx, ly, rx = 0, ry = 0) => {
        engine.input.setTouchInput(lx, ly, rx, ry);
        hud?.setTouchInputPreview(lx, ly, rx, ry);
      },
      setGamepadCalibration: (cal) =>
        hud ? hud.setGamepadCalibration(cal) : engine.input.setGamepadCalibration(cal),
      openGamepadModal: (open) => hud?.openGamepadModal(open),
      openAutonBuilder: (open) => hud?.openAutonBuilder(open),
      runCustomAuton: (waypoints, preload = true) => {
        hud?.syncAutonBuilderWaypoints(waypoints, preload);
        engine.runCustomAuton(waypoints, preload);
      },
      exportCustomAutonJava: (waypoints, preload = true) =>
        exportCustomAutonToJava(waypoints, preload),
      getGhostState: () => engine.getGhostState(),
      dismissOnboarding: () => hud?.dismissOnboarding(),
    };

    await engine.start();
    setBootOverlayState('ready');
  } catch (err) {
    disposeActiveInstances();
    const message = err instanceof Error ? err.message : String(err);
    setBootOverlayState('error', message);
  }
}

void bootstrap();
