import { ApiRequestError, type AuthClient } from '../core/authClient';
import { CAMERA_PRESETS, DRIVE_MODE_LABELS } from '../core/constants';
import { formatKeyCode } from '../core/controlBindings';
import type { CustomAutonWaypoint } from '../core/customAuton';
import type { ModalOverlayState } from '../core/inputManager';
import type { PreferredSide } from '../core/multiplayerClient';
import { validateNt4Url } from '../core/nt4Client';
import type {
  AllianceColor,
  AuthUserSnapshot,
  AutonId,
  CadRotationPreset,
  CadScalePreset,
  CameraId,
  DriveMode,
  GamepadCalibration,
  GhostStateSnapshot,
  LeaderboardResponse,
  MatchPhase,
  MatchStateSnapshot,
  MultiplayerClientStateSnapshot,
  MultiplayerRoomSummary,
  SessionMode,
  SimStateSnapshot,
  SpeedProfile,
} from '../core/types';
import type { SimEngine } from '../scene/simEngine';
import {
  TRAINING_SCENARIOS,
  type DifficultyTier,
  type MedalTier,
  type ScenarioId,
} from '../training/scenarios';
import type { TrainingStateSnapshot } from '../training/trainingManager';
import { AdminModal, type AdminTab } from './adminModal';
import { AuthModal } from './authModal';
import { AutonBuilderModal } from './autonBuilder';
import { ControlsModal } from './controlsModal';
import { isKeyboardFocused, trapFocusInContainer } from './focusTrap';
import { GamepadCalibrationModal } from './gamepadModal';
import { FieldMiniMap } from './minimap';
import { MultiplayerModal } from './multiplayerModal';
import { TouchControlsOverlay } from './touchControls';

export interface HudSessionOptions {
  authClient: AuthClient;
  isServerEnabled: () => boolean;
  onServerBaseUrlChange?: (nextUrl: string) => void;
  onSignedOut?: () => void;
  onAuthenticated?: (user: AuthUserSnapshot | null) => void;
  onClearPersonalBests?: () => void;
}

type TrainingFilter = 'all' | Lowercase<DifficultyTier>;
type TrainingDrawerTab = 'drills' | 'leaderboard';

const ONBOARDING_STORAGE_KEY = 'frc_sim_onboarding_dismissed';

function isDriveMode(v: string | undefined): v is DriveMode {
  return v === 'swerve-field' || v === 'swerve-robot' || v === 'arcade' || v === 'tank';
}

function isSpeedProfile(v: string | undefined): v is SpeedProfile {
  return v === 'rookie' || v === 'standard' || v === 'turbo';
}

function isAutonId(v: string | undefined): v is AutonId {
  return (
    v === 'mobility' ||
    v === 'one-piece-score' ||
    v === 'two-piece-center' ||
    v === 'amp-side-auto'
  );
}

function isCadScalePreset(v: string | undefined): v is CadScalePreset {
  return v === 'meters' || v === 'millimeters' || v === 'inches';
}

function isCadRotationPreset(v: string | undefined): v is CadRotationPreset {
  return v === 'y-up' || v === 'z-up' || v === 'yaw-90';
}

function isTrainingFilter(v: string | undefined): v is TrainingFilter {
  return v === 'all' || v === 'beginner' || v === 'intermediate' || v === 'advanced';
}

function isAllianceColor(v: string | undefined): v is AllianceColor {
  return v === 'blue' || v === 'red';
}

const CAMERA_ORDER: CameraId[] = [
  'red-left',
  'red-center',
  'red-right',
  'blue-left',
  'blue-center',
  'blue-right',
  'robot',
  'overhead',
];

/**
 * Dark-glass FRC Telemetry HUD & Controls Overlay:
 * - Connection badge (NT4 LIVE 50 Hz / LOCAL SIM) + editable NT4 WebSocket URL
 * - Robot Pose (X, Y, Heading), Speeds, FPS, Mode toggle pill, Field-Relative toggle, Alliance bumper toggle
 * - 4-module live SVG swerve compass widget (shows real-time steer angle + speed vector for FL/FR/BL/BR)
 * - Camera switcher bar (1–6 Alliance Stations, R Robot POV, 0 Overhead Orbit)
 * - Collapsible CAD Import panel (.glb/.gltf file picker + drag-drop + scale/rotation presets + reset)
 */
export class HudController {
  private engine: SimEngine;
  private statusBadgeEl!: HTMLElement;
  private statusBadgeCompactEl!: HTMLElement;
  private statusMetaEl!: HTMLElement;
  private ntUrlInputEl!: HTMLInputElement;
  private ntConnectBtnEl!: HTMLButtonElement;
  private ntErrorEl!: HTMLElement;
  private telemetryToggleBtnEl!: HTMLButtonElement;
  private telemetryBodyEl!: HTMLElement;
  private telemetryChevronEl!: HTMLElement;
  private fpsEl!: HTMLElement;
  private poseXEl!: HTMLElement;
  private poseYEl!: HTMLElement;
  private poseHeadingEl!: HTMLElement;
  private speedLinEl!: HTMLElement;
  private speedOmegaEl!: HTMLElement;
  private activeCamBadgeEl!: HTMLElement;
  private modeBtnEl!: HTMLButtonElement;
  private botConfigBtnEl!: HTMLButtonElement;
  private botConfigPanelEl!: HTMLElement;
  private allianceChoiceBtns: HTMLButtonElement[] = [];
  private cadStatusEl!: HTMLElement;
  private cadErrorEl!: HTMLElement;
  private cadSpinnerEl!: HTMLElement;
  private cadFileLabelEl!: HTMLElement;
  private cadFileInputEl!: HTMLInputElement;
  private cadResetBtnEl!: HTMLButtonElement;
  private cadScaleSelectEl!: HTMLSelectElement;
  private cadRotSelectEl!: HTMLSelectElement;
  private dropOverlayEl!: HTMLElement;
  private cameraButtons = new Map<CameraId, HTMLButtonElement>();
  private swerveVectors: SVGLineElement[] = [];
  private swerveLabels: HTMLElement[] = [];

  // Training Drills HUD elements
  private trainingDrawerBtnEl!: HTMLButtonElement;
  private trainingDrawerBackdropEl!: HTMLElement;
  private trainingSyncBadgeEl!: HTMLElement;
  private trainingTabBtns: HTMLButtonElement[] = [];
  private trainingDrillsViewEl!: HTMLElement;
  private trainingLeaderboardViewEl!: HTMLElement;
  private leaderboardDrillSelectEl!: HTMLSelectElement;
  private leaderboardRefreshBtnEl!: HTMLButtonElement;
  private leaderboardLoadingEl!: HTMLElement;
  private leaderboardErrorEl!: HTMLElement;
  private leaderboardRetryBtnEl!: HTMLButtonElement;
  private leaderboardOfflineEl!: HTMLElement;
  private leaderboardEmptyEl!: HTMLElement;
  private leaderboardTableWrapEl!: HTMLElement;
  private leaderboardTheadEl!: HTMLElement;
  private leaderboardTbodyEl!: HTMLElement;
  private leaderboardData: LeaderboardResponse | null = null;
  private trainingGridEl!: HTMLElement;
  private trainingEmptyEl!: HTMLElement;
  private trainingMedalSummaryEl!: HTMLElement;
  private clearPbsBtnEl!: HTMLButtonElement;
  private trainingFilterBtns: HTMLButtonElement[] = [];
  private trainingFilter: TrainingFilter = 'all';
  private trainingActivePillEl!: HTMLElement;
  private trainingPillDiffEl!: HTMLElement;
  private trainingPillTitleEl!: HTMLElement;
  private trainingPillTimerEl!: HTMLElement;
  private trainingPillPenaltyEl!: HTMLElement;
  private trainingGhostChipEl!: HTMLElement;
  private trainingPillProgressEl!: HTMLElement;
  private trainingMeterWrapEl!: HTMLElement;
  private trainingMeterLabelEl!: HTMLElement;
  private trainingMeterValEl!: HTMLElement;
  private trainingMeterFillEl!: HTMLElement;
  private trainingPillTipEl!: HTMLElement;
  private trainingCountdownOverlayEl!: HTMLElement;
  private trainingCountdownRingEl!: HTMLElement;
  private trainingCountdownNumEl!: HTMLElement;
  private trainingCountdownLabelEl!: HTMLElement;
  private lastCountdownDisplay = '';

  // Completion card elements
  private completeOverlayEl!: HTMLElement;
  private completeMedalBadgeEl!: HTMLElement;
  private completePbBadgeEl!: HTMLElement;
  private completeWrBadgeEl!: HTMLElement;
  private lastCompletedRun: { scenarioId: string; totalSec: number; isNewPb: boolean } | null = null;
  private completeTitleEl!: HTMLElement;
  private completeFinalTimeEl!: HTMLElement;
  private completeRawTimeEl!: HTMLElement;
  private completePenaltyTimeEl!: HTMLElement;
  private completeNextBtnEl!: HTMLButtonElement;

  // Confirmation dialog elements
  private confirmBackdropEl!: HTMLElement;
  private confirmTitleEl!: HTMLElement;
  private confirmMessageEl!: HTMLElement;
  private confirmCancelBtnEl!: HTMLButtonElement;
  private confirmAcceptBtnEl!: HTMLButtonElement;
  private pendingConfirmAction: (() => void) | null = null;
  private lastFocusedBeforeModal: HTMLElement | null = null;
  private restoreFocusOnConfirmClose = false;
  private lastFocusedBeforeDrawer: HTMLElement | null = null;
  private restoreFocusOnDrawerClose = false;

  // Match Results Summary Modal elements
  private matchCompleteOverlayEl!: HTMLElement;
  private matchCompleteAllianceEl!: HTMLElement;
  private matchCompleteTotalEl!: HTMLElement;
  private matchCompleteAutoEl!: HTMLElement;
  private matchCompleteTeleopEl!: HTMLElement;
  private matchCompleteSpeakersEl!: HTMLElement;
  private matchCompleteAmpsEl!: HTMLElement;
  private matchCompleteLeaveEl!: HTMLElement;
  private matchCompleteRematchBtnEl!: HTMLButtonElement;
  private matchCompleteCloseBtnEl!: HTMLButtonElement;
  private matchCompleteOpen = false;
  private lastFocusedBeforeMatchComplete: HTMLElement | null = null;
  private restoreFocusOnMatchCompleteClose = false;
  private lastObservedMatchPhase: MatchPhase = 'STANDBY';
  private endgameAnnounced = false;

  private trainingDrawerOpen = false;
  private botConfigOpen = false;
  private matchPanelOpen = false;
  private telemetryCollapsed = false;
  private listenerAbort = new AbortController();
  private ntConnectTimer: ReturnType<typeof setTimeout> | null = null;
  private ntErrorIsConnectionFailure = false;
  private lastDrawerRenderKey = '';
  private lastCompletedKey = '';
  private lastLegendDriveMode: DriveMode | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  // Match & Drive Config HUD elements
  private matchPanelBtnEl!: HTMLButtonElement;
  private matchPanelEl!: HTMLElement;
  private matchPanelPhaseBadgeEl!: HTMLElement;
  private matchPanelLeaveEl!: HTMLElement;
  private matchPanelSpeakerEl!: HTMLElement;
  private matchPanelAmpEl!: HTMLElement;
  private matchPanelTotalEl!: HTMLElement;
  private actionIntakeBtnEl!: HTMLButtonElement;
  private actionSpeakerBtnEl!: HTMLButtonElement;
  private actionAmpBtnEl!: HTMLButtonElement;
  private controlsHintEl!: HTMLElement;
  private scoreToastEl!: HTMLElement;
  private matchPillEl!: HTMLElement;
  private matchPhaseBadgeEl!: HTMLElement;
  private matchClockEl!: HTMLElement;
  private matchTotalScoreEl!: HTMLElement;
  private matchAutoScoreEl!: HTMLElement;
  private matchTeleopScoreEl!: HTMLElement;
  private matchSpeakerCountEl!: HTMLElement;
  private matchAmpCountEl!: HTMLElement;
  private matchLeaveChipEl!: HTMLElement;
  private matchNoteChipEl!: HTMLElement;
  private matchAutonStepEl!: HTMLElement;
  private matchCarryChipEl!: HTMLElement;
  private matchAutonSelectEl!: HTMLSelectElement;
  private driveModeSegBtns: HTMLButtonElement[] = [];
  private speedProfileSegBtns: HTMLButtonElement[] = [];

  // 5-Feature UI controllers & Onboarding card
  private miniMap!: FieldMiniMap;
  private miniMapToggleBtnEl!: HTMLButtonElement;
  private touchControls!: TouchControlsOverlay;
  private touchToggleBtnEl!: HTMLButtonElement;
  private gamepadModal!: GamepadCalibrationModal;
  private controlsModal!: ControlsModal;
  private autonBuilderModal!: AutonBuilderModal;
  private onboardingCardEl!: HTMLElement;

  // Session Mode, Account Bar, 3v3 Multiplayer & Admin Console
  private sessionOptions?: HudSessionOptions;
  private accountBarEl!: HTMLElement;
  private accountUserEl!: HTMLElement;
  private openAdminBtnEl!: HTMLButtonElement;
  private adminChipRowEl!: HTMLElement | null;
  private adminChipBtnEl!: HTMLButtonElement | null;
  private openAccountBtnEl!: HTMLButtonElement;
  private signOutBtnEl!: HTMLButtonElement;
  private sessionModeBtns: HTMLButtonElement[] = [];
  private ntRowEl!: HTMLElement;
  private mpHudStripEl!: HTMLElement;
  private mpHudRoomMetaEl!: HTMLElement;
  private openMpLobbyBtnEl!: HTMLButtonElement;
  private mpPillEl!: HTMLElement;
  private mpPillBlueBotsEl!: HTMLElement;
  private mpPillBluePtsEl!: HTMLElement;
  private mpPillRedBotsEl!: HTMLElement;
  private mpPillRedPtsEl!: HTMLElement;
  private mpPillPhaseEl!: HTMLElement;
  private mpPillClockEl!: HTMLElement;
  private mpPillRoomTagEl!: HTMLElement;
  private mpPillSeatEl!: HTMLElement;
  private mpPillNoteEl!: HTMLElement;
  private mpPillEventEl!: HTMLElement;
  private mpPillLobbyBtnEl!: HTMLButtonElement;
  public authModal!: AuthModal;
  public adminModal!: AdminModal;
  public multiplayerModal!: MultiplayerModal;

  constructor(engine: SimEngine, sessionOptions?: HudSessionOptions) {
    this.engine = engine;
    this.sessionOptions = sessionOptions;
    this.bindElements();
    this.wireEvents();
  }

  private bindElements(): void {
    this.statusBadgeEl = document.getElementById('hud-conn-badge')!;
    this.statusBadgeCompactEl = document.getElementById('hud-conn-badge-compact')!;
    this.statusMetaEl = document.getElementById('hud-conn-meta')!;
    this.ntUrlInputEl = document.getElementById('hud-nt-url') as HTMLInputElement;
    this.ntConnectBtnEl = document.getElementById('btn-nt-connect') as HTMLButtonElement;
    this.ntErrorEl = document.getElementById('hud-nt-error')!;
    this.telemetryToggleBtnEl = document.getElementById('btn-telemetry-toggle') as HTMLButtonElement;
    this.telemetryBodyEl = document.getElementById('telemetry-body')!;
    this.telemetryChevronEl = document.getElementById('telemetry-chevron')!;
    this.fpsEl = document.getElementById('hud-fps')!;
    this.poseXEl = document.getElementById('hud-pose-x')!;
    this.poseYEl = document.getElementById('hud-pose-y')!;
    this.poseHeadingEl = document.getElementById('hud-pose-heading')!;
    this.speedLinEl = document.getElementById('hud-speed-lin')!;
    this.speedOmegaEl = document.getElementById('hud-speed-omega')!;
    this.activeCamBadgeEl = document.getElementById('hud-active-cam')!;
    this.modeBtnEl = document.getElementById('btn-mode-toggle') as HTMLButtonElement;
    this.botConfigBtnEl = document.getElementById('btn-bot-config') as HTMLButtonElement;
    this.botConfigPanelEl = document.getElementById('bot-config-panel')!;
    this.allianceChoiceBtns = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-alliance]'),
    );
    this.cadStatusEl = document.getElementById('cad-status')!;
    this.cadErrorEl = document.getElementById('cad-error')!;
    this.cadSpinnerEl = document.getElementById('cad-spinner')!;
    this.cadFileLabelEl = document.getElementById('cad-file-label')!;
    this.cadFileInputEl = document.getElementById('cad-file-input') as HTMLInputElement;
    this.cadResetBtnEl = document.getElementById('btn-cad-reset') as HTMLButtonElement;
    this.cadScaleSelectEl = document.getElementById('cad-scale') as HTMLSelectElement;
    this.cadRotSelectEl = document.getElementById('cad-rotation') as HTMLSelectElement;
    this.dropOverlayEl = document.getElementById('drop-overlay')!;

    this.ntUrlInputEl.value = this.engine.nt4.getUrl();

    // Build camera switcher buttons
    const camBar = document.getElementById('camera-bar')!;
    camBar.innerHTML = '';
    for (const id of CAMERA_ORDER) {
      const preset = CAMERA_PRESETS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cam-btn ${preset.alliance ? `cam-${preset.alliance}` : 'cam-util'}`;
      btn.dataset.camera = id;
      btn.textContent = preset.shortLabel;
      btn.title = `${preset.label} (Key ${preset.hotkey})`;
      btn.addEventListener('click', () => this.engine.setCamera(id), {
        signal: this.listenerAbort.signal,
      });
      camBar.appendChild(btn);
      this.cameraButtons.set(id, btn);
    }

    // Bind 4 swerve compass SVG lines and text labels
    for (let i = 0; i < 4; i++) {
      this.swerveVectors.push(
        document.getElementById(`swerve-vec-${i}`) as unknown as SVGLineElement,
      );
      this.swerveLabels.push(document.getElementById(`swerve-lbl-${i}`)!);
    }

    // Bind Training Drills HUD & Drawer elements
    this.trainingDrawerBtnEl = document.getElementById('btn-training-drawer') as HTMLButtonElement;
    this.trainingDrawerBackdropEl = document.getElementById('training-drawer-backdrop')!;
    this.trainingSyncBadgeEl = document.getElementById('training-sync-badge')!;
    this.trainingTabBtns = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-training-tab]'),
    );
    this.trainingDrillsViewEl = document.getElementById('training-view-drills')!;
    this.trainingLeaderboardViewEl = document.getElementById('training-view-leaderboard')!;
    this.leaderboardDrillSelectEl = document.getElementById(
      'leaderboard-drill-select',
    ) as HTMLSelectElement;
    for (const def of TRAINING_SCENARIOS) {
      const opt = document.createElement('option');
      opt.value = def.id;
      opt.textContent = `${def.order}. ${def.title}`;
      this.leaderboardDrillSelectEl.appendChild(opt);
    }
    this.leaderboardRefreshBtnEl = document.getElementById(
      'btn-leaderboard-refresh',
    ) as HTMLButtonElement;
    this.leaderboardLoadingEl = document.getElementById('leaderboard-loading')!;
    this.leaderboardErrorEl = document.getElementById('leaderboard-error')!;
    this.leaderboardRetryBtnEl = document.getElementById(
      'btn-leaderboard-retry',
    ) as HTMLButtonElement;
    this.leaderboardOfflineEl = document.getElementById('leaderboard-offline')!;
    this.leaderboardEmptyEl = document.getElementById('leaderboard-empty')!;
    this.leaderboardTableWrapEl = document.getElementById('leaderboard-table-wrap')!;
    this.leaderboardTheadEl = document.getElementById('leaderboard-thead')!;
    this.leaderboardTbodyEl = document.getElementById('leaderboard-tbody')!;
    this.trainingGridEl = document.getElementById('training-scenario-grid')!;
    this.trainingEmptyEl = document.getElementById('training-empty-state')!;
    this.trainingMedalSummaryEl = document.getElementById('training-medal-summary')!;
    this.clearPbsBtnEl = document.getElementById('btn-clear-pbs') as HTMLButtonElement;
    this.trainingFilterBtns = Array.from(
      document.querySelectorAll<HTMLButtonElement>('#training-filter-bar [data-filter]'),
    );
    this.trainingActivePillEl = document.getElementById('training-active-pill')!;
    this.trainingPillDiffEl = document.getElementById('training-pill-diff')!;
    this.trainingPillTitleEl = document.getElementById('training-pill-title')!;
    this.trainingPillTimerEl = document.getElementById('training-pill-timer')!;
    this.trainingPillPenaltyEl = document.getElementById('training-pill-penalty')!;
    this.trainingGhostChipEl = document.getElementById('training-ghost-chip')!;
    this.trainingPillProgressEl = document.getElementById('training-pill-progress')!;
    this.trainingMeterWrapEl = document.getElementById('training-meter-wrap')!;
    this.trainingMeterLabelEl = document.getElementById('training-meter-label')!;
    this.trainingMeterValEl = document.getElementById('training-meter-val')!;
    this.trainingMeterFillEl = document.getElementById('training-meter-fill')!;
    this.trainingPillTipEl = document.getElementById('training-pill-tip')!;
    this.trainingCountdownOverlayEl = document.getElementById('training-countdown-overlay')!;
    this.trainingCountdownRingEl = document.getElementById('training-countdown-ring')!;
    this.trainingCountdownNumEl = document.getElementById('training-countdown-num')!;
    this.trainingCountdownLabelEl = document.getElementById('training-countdown-label')!;

    this.completeOverlayEl = document.getElementById('training-complete-overlay')!;
    this.completeMedalBadgeEl = document.getElementById('complete-medal-badge')!;
    this.completePbBadgeEl = document.getElementById('complete-pb-badge')!;
    this.completeWrBadgeEl = document.getElementById('complete-wr-badge')!;
    this.completeTitleEl = document.getElementById('complete-title')!;
    this.completeFinalTimeEl = document.getElementById('complete-final-time')!;
    this.completeRawTimeEl = document.getElementById('complete-raw-time')!;
    this.completePenaltyTimeEl = document.getElementById('complete-penalty-time')!;
    this.completeNextBtnEl = document.getElementById('btn-complete-next') as HTMLButtonElement;

    // Bind Confirmation Dialog elements
    this.confirmBackdropEl = document.getElementById('confirm-dialog-backdrop')!;
    this.confirmTitleEl = document.getElementById('confirm-dialog-title')!;
    this.confirmMessageEl = document.getElementById('confirm-dialog-message')!;
    this.confirmCancelBtnEl = document.getElementById('btn-confirm-cancel') as HTMLButtonElement;
    this.confirmAcceptBtnEl = document.getElementById('btn-confirm-accept') as HTMLButtonElement;

    // Bind Match Results Summary Modal elements
    this.matchCompleteOverlayEl = document.getElementById('match-complete-overlay')!;
    this.matchCompleteAllianceEl = document.getElementById('match-complete-alliance')!;
    this.matchCompleteTotalEl = document.getElementById('match-complete-total')!;
    this.matchCompleteAutoEl = document.getElementById('match-complete-auto')!;
    this.matchCompleteTeleopEl = document.getElementById('match-complete-teleop')!;
    this.matchCompleteSpeakersEl = document.getElementById('match-complete-speakers')!;
    this.matchCompleteAmpsEl = document.getElementById('match-complete-amps')!;
    this.matchCompleteLeaveEl = document.getElementById('match-complete-leave')!;
    this.matchCompleteRematchBtnEl = document.getElementById(
      'btn-match-complete-rematch',
    ) as HTMLButtonElement;
    this.matchCompleteCloseBtnEl = document.getElementById(
      'btn-match-complete-close',
    ) as HTMLButtonElement;

    // Bind Match & Drive Config HUD elements
    this.matchPanelBtnEl = document.getElementById('btn-match-panel') as HTMLButtonElement;
    this.matchPanelEl = document.getElementById('match-panel')!;
    this.matchPanelPhaseBadgeEl = document.getElementById('match-panel-phase-badge')!;
    this.matchPanelLeaveEl = document.getElementById('match-panel-leave')!;
    this.matchPanelSpeakerEl = document.getElementById('match-panel-speaker')!;
    this.matchPanelAmpEl = document.getElementById('match-panel-amp')!;
    this.matchPanelTotalEl = document.getElementById('match-panel-total')!;
    this.actionIntakeBtnEl = document.getElementById('btn-action-intake') as HTMLButtonElement;
    this.actionSpeakerBtnEl = document.getElementById('btn-action-speaker') as HTMLButtonElement;
    this.actionAmpBtnEl = document.getElementById('btn-action-amp') as HTMLButtonElement;
    this.controlsHintEl = document.getElementById('controls-hint')!;
    this.scoreToastEl = document.getElementById('score-toast')!;

    this.matchPillEl = document.getElementById('match-scoreboard-pill')!;
    this.matchPhaseBadgeEl = document.getElementById('match-phase-badge')!;
    this.matchClockEl = document.getElementById('match-clock')!;
    this.matchTotalScoreEl = document.getElementById('match-total-score')!;
    this.matchAutoScoreEl = document.getElementById('match-auto-score')!;
    this.matchTeleopScoreEl = document.getElementById('match-teleop-score')!;
    this.matchSpeakerCountEl = document.getElementById('match-speaker-count')!;
    this.matchAmpCountEl = document.getElementById('match-amp-count')!;
    this.matchLeaveChipEl = document.getElementById('match-leave-chip')!;
    this.matchNoteChipEl = document.getElementById('match-note-chip')!;
    this.matchAutonStepEl = document.getElementById('match-auton-step')!;
    this.matchCarryChipEl = document.getElementById('match-carry-chip')!;
    this.matchAutonSelectEl = document.getElementById('match-auton-select') as HTMLSelectElement;

    this.driveModeSegBtns = Array.from(
      document.querySelectorAll<HTMLButtonElement>('#drive-mode-group [data-drive-mode]'),
    );
    this.speedProfileSegBtns = Array.from(
      document.querySelectorAll<HTMLButtonElement>('#speed-profile-group [data-speed-profile]'),
    );

    // Feature 2: 2D Field Radar Mini-Map
    this.miniMapToggleBtnEl = document.getElementById('btn-minimap-toggle') as HTMLButtonElement;
    this.miniMap = new FieldMiniMap(
      document.getElementById('minimap-card')!,
      document.getElementById('minimap-canvas') as HTMLCanvasElement,
    );
    this.miniMapToggleBtnEl.classList.toggle('active-blue', this.miniMap.isVisible());

    // Feature 1: Mobile/Tablet Virtual Touch Controls
    this.touchToggleBtnEl = document.getElementById('btn-touch-toggle') as HTMLButtonElement;
    this.touchControls = new TouchControlsOverlay(
      document.getElementById('touch-controls-overlay')!,
      {
        onStickChange: (lx, ly, rx, ry) => this.engine.input.setTouchInput(lx, ly, rx, ry),
        onPrecisionChange: (active) => this.engine.input.setTouchPrecision(active),
        onIntake: () => this.engine.triggerIntake(),
        onShootSpeaker: () => this.engine.triggerShootSpeaker(),
        onScoreAmp: () => this.engine.triggerScoreAmp(),
      },
    );
    this.touchToggleBtnEl.classList.toggle('active-blue', this.touchControls.isVisible());

    // Feature 4: Gamepad Visualizer & Live Calibration Modal
    this.gamepadModal = new GamepadCalibrationModal(
      document.getElementById('gamepad-modal-backdrop')!,
      {
        getCalibration: () => this.engine.input.getGamepadCalibration(),
        setCalibration: (partial) => this.engine.input.setGamepadCalibration(partial),
        resetCalibration: () => this.engine.input.resetGamepadCalibration(),
        getLiveDriveDiag: () => {
          const cmd = this.engine.input.sampleDriveCommand();
          const snap = this.engine.getSnapshot();
          return `mode=${cmd.driveMode} · vx=${cmd.vx.toFixed(2)} vy=${cmd.vy.toFixed(2)} ω=${cmd.omega.toFixed(2)} · sess=${snap.sessionMode} · drill=${snap.training.status}`;
        },
        onOpenChange: (open) => {
          if (open) this.engine.input.clearPressedKeys();
        },
      },
    );

    // Customizable Keyboard & Controller Bindings Modal
    this.controlsModal = new ControlsModal(document.getElementById('controls-modal-backdrop')!, {
      getBindings: () => this.engine.input.getControlBindings(),
      onReassign: (actionId, slot, value) => this.engine.input.setActionBinding(actionId, slot, value),
      onResetDefaults: () => this.engine.input.resetControlBindings(),
      onOpenChange: (open) => {
        if (open) this.engine.input.clearPressedKeys();
      },
    });
    this.refreshControlBindingHints();

    // Feature 5: Custom Autonomous Path Builder Modal
    this.autonBuilderModal = new AutonBuilderModal(
      document.getElementById('auton-builder-backdrop')!,
      {
        onRunCustomAuton: (waypoints, preload) => {
          this.engine.runCustomAuton(waypoints, preload);
          this.showScoreToast(`CUSTOM AUTO (${waypoints.length} WP)`);
        },
        onOpenChange: (open) => {
          if (open) this.engine.input.clearPressedKeys();
        },
      },
    );

    // First-Time Onboarding Quick-Start Card
    this.onboardingCardEl = document.getElementById('onboarding-card')!;
    this.initOnboardingVisibility();

    // Session Mode, Account Bar & 3v3 Multiplayer HUD elements
    this.accountBarEl = document.getElementById('hud-account-bar')!;
    this.accountUserEl = document.getElementById('hud-account-user')!;
    this.openAdminBtnEl = document.getElementById('btn-open-admin') as HTMLButtonElement;
    this.adminChipRowEl = document.getElementById('hud-admin-chip-row');
    this.adminChipBtnEl = document.getElementById('btn-admin-chip') as HTMLButtonElement | null;
    this.openAccountBtnEl = document.getElementById('btn-open-account') as HTMLButtonElement;
    this.signOutBtnEl = document.getElementById('btn-sign-out') as HTMLButtonElement;
    this.sessionModeBtns = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-hud-session-mode]'),
    );
    this.ntRowEl = document.getElementById('hud-nt-row')!;
    this.mpHudStripEl = document.getElementById('hud-mp-strip')!;
    this.mpHudRoomMetaEl = document.getElementById('hud-mp-room-meta')!;
    this.openMpLobbyBtnEl = document.getElementById('btn-open-mp-lobby') as HTMLButtonElement;

    this.mpPillEl = document.getElementById('mp-scoreboard-pill')!;
    this.mpPillBlueBotsEl = document.getElementById('mp-pill-blue-bots')!;
    this.mpPillBluePtsEl = document.getElementById('mp-pill-blue-pts')!;
    this.mpPillRedBotsEl = document.getElementById('mp-pill-red-bots')!;
    this.mpPillRedPtsEl = document.getElementById('mp-pill-red-pts')!;
    this.mpPillPhaseEl = document.getElementById('mp-pill-phase')!;
    this.mpPillClockEl = document.getElementById('mp-pill-clock')!;
    this.mpPillRoomTagEl = document.getElementById('mp-pill-room-tag')!;
    this.mpPillSeatEl = document.getElementById('mp-pill-seat')!;
    this.mpPillNoteEl = document.getElementById('mp-pill-note')!;
    this.mpPillEventEl = document.getElementById('mp-pill-event')!;
    this.mpPillLobbyBtnEl = document.getElementById('btn-mp-pill-lobby') as HTMLButtonElement;

    if (this.sessionOptions) {
      const authClient = this.sessionOptions.authClient;
      this.authModal = new AuthModal(authClient, {
        onAuthenticated: (user) => {
          this.renderAccountBar(user);
          this.sessionOptions?.onAuthenticated?.(user);
        },
      });
      this.adminModal = new AdminModal(authClient, {
        onConfirmAction: (title, message, onAccept) => {
          this.openConfirmDialog(title, message, 'Confirm', onAccept);
        },
        onToast: (msg) => this.showScoreToast(msg),
      });
      this.multiplayerModal = new MultiplayerModal({
        getSessionMode: () => this.engine.getSessionMode(),
        getMultiplayerState: () => this.engine.multiplayer.getClientState(),
        getServerHttpBaseUrl: () => authClient.getBaseUrl(),
        isServerEnabled: () => this.sessionOptions?.isServerEnabled() ?? false,
        isAuthEnabled: () => authClient.isAuthEnabled(),
        onSelectSessionMode: (mode) => {
          this.engine.setSessionMode(mode);
          if (mode === 'multiplayer' && this.sessionOptions?.isServerEnabled() && !this.engine.multiplayer.isConnected()) {
            void this.connectMultiplayerNow();
          }
        },
        onConnectServer: async (customBaseUrl, guestName) => {
          if (customBaseUrl !== undefined && customBaseUrl !== authClient.getBaseUrl()) {
            authClient.setBaseUrl(customBaseUrl);
            this.sessionOptions?.onServerBaseUrlChange?.(customBaseUrl);
            const status = await authClient.fetchStatus();
            if (status.authEnabled && !status.user) {
              this.multiplayerModal.close();
              if (status.needsSetup) this.authModal.openSetup();
              else this.authModal.openLogin();
              return;
            }
            this.renderAccountBar(status.user);
          }
          await this.connectMultiplayerNow(guestName);
        },
        onRefreshRooms: () => this.engine.multiplayer.requestRoomList(),
        onCreateRoom: (name, side: PreferredSide) => this.engine.createMultiplayerRoom(name, side),
        onJoinRoom: (code, side: PreferredSide) => this.engine.joinMultiplayerRoom(code, side),
        onSwitchSide: (side) => this.engine.switchMultiplayerSide(side),
        onLeaveRoom: () => this.engine.leaveMultiplayerRoom(),
        onStartMatch: () => this.engine.startMatch(),
        onStartTeleop: () => this.engine.startTeleop(),
        onResetMatch: () => this.engine.resetMatch(),
        onToast: (msg) => this.showScoreToast(msg),
      });
    }

    // On mobile viewports (<= 768px), start with telemetry collapsed so the 3D field stays visible
    if (this.isCompactViewport()) {
      this.setTelemetryCollapsed(true);
    }
  }

  private setOnboardingOpen(open: boolean): void {
    this.onboardingCardEl.classList.toggle('hidden', !open);
    document.body.classList.toggle('onboarding-open', open);
  }

  private initOnboardingVisibility(): void {
    let dismissed = false;
    try {
      if (typeof localStorage !== 'undefined') {
        dismissed = localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1';
      }
    } catch {
      dismissed = true;
    }
    this.setOnboardingOpen(!dismissed);
  }

  public dismissOnboarding(): void {
    this.setOnboardingOpen(false);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
      }
    } catch {
      // Ignore storage errors
    }
  }

  public toggleOnboarding(): void {
    const isHidden = this.onboardingCardEl.classList.contains('hidden');
    this.setOnboardingOpen(isHidden);
  }

  public setMiniMapVisible(visible: boolean): void {
    this.miniMap.setVisible(visible);
    this.miniMapToggleBtnEl.classList.toggle('active-blue', visible);
  }

  public toggleMiniMap(): void {
    const next = this.miniMap.toggle();
    this.miniMapToggleBtnEl.classList.toggle('active-blue', next);
  }

  public setTouchControlsVisible(visible: boolean): void {
    this.touchControls.setVisible(visible);
    this.touchToggleBtnEl.classList.toggle('active-blue', visible);
  }

  public setTouchInputPreview(lx: number, ly: number, rx: number, ry: number): void {
    this.touchControls.setProgrammaticPreview(lx, ly, rx, ry);
  }

  public setGamepadCalibration(cal: Partial<GamepadCalibration>): GamepadCalibration {
    const updated = this.engine.input.setGamepadCalibration(cal);
    this.gamepadModal.syncControlsFromCalibration(updated);
    return updated;
  }

  public openGamepadModal(open: boolean): void {
    this.gamepadModal.setOpen(open);
  }

  public openControlsModal(open: boolean): void {
    this.controlsModal.setOpen(open);
  }

  public setSyncUsername(username: string | null): void {
    this.controlsModal.setSyncUsername(username);
    const clean = username && username.trim() ? username.trim() : null;
    if (clean) {
      this.trainingSyncBadgeEl.textContent = `Synced to @${clean}`;
      this.trainingSyncBadgeEl.className = 'sync-pill synced';
    } else {
      this.trainingSyncBadgeEl.textContent = 'Saved locally';
      this.trainingSyncBadgeEl.className = 'sync-pill local';
    }
  }

  public refreshControlBindingHints(): void {
    const b = this.engine.input.getControlBindings();
    const fmt = (code: string | null) => (code ? ` (${formatKeyCode(code)})` : '');
    this.actionIntakeBtnEl.textContent = `Intake${fmt(b.intake.key)}`;
    this.actionSpeakerBtnEl.textContent = `Speaker${fmt(b.shootSpeaker.key)}`;
    this.actionAmpBtnEl.textContent = `Amp${fmt(b.scoreAmp.key)}`;
    this.controlsModal.render();
    this.renderControlsLegend(this.engine.input.getDriveMode(), true);
  }

  public syncGamepadModalFromInput(): void {
    this.gamepadModal.syncControlsFromCalibration(this.engine.input.getGamepadCalibration());
  }

  public forceRefreshTrainingDrawer(): void {
    this.renderTrainingDrawer(this.engine.getScenarioState(), true);
  }

  public refreshTeamLeaderboard(): void {
    void this.loadTeamLeaderboard();
  }

  public clearTeamLeaderboardCache(): void {
    this.leaderboardData = null;
    this.lastDrawerRenderKey = '';
  }

  public openAutonBuilder(open: boolean): void {
    this.autonBuilderModal.setOpen(open);
  }

  public syncAutonBuilderWaypoints(
    waypoints: ReadonlyArray<CustomAutonWaypoint>,
    preload?: boolean,
  ): void {
    this.autonBuilderModal.setWaypoints(waypoints, preload);
  }

  public async connectMultiplayerNow(guestName?: string): Promise<void> {
    if (!this.sessionOptions) return;
    const authClient = this.sessionOptions.authClient;
    await this.engine.connectMultiplayer(authClient.getBaseUrl(), authClient.getToken(), guestName);
    this.multiplayerModal?.render();
  }

  public renderAccountBar(user: AuthUserSnapshot | null): void {
    const isAdmin = user?.role === 'admin';
    if (this.adminChipRowEl) {
      this.adminChipRowEl.classList.toggle('hidden', !isAdmin);
    }
    if (!user) {
      this.accountBarEl.classList.add('hidden');
      return;
    }
    this.accountBarEl.classList.remove('hidden');
    this.accountUserEl.textContent = `${user.displayName} (@${user.username})`;
    this.openAdminBtnEl.classList.toggle('hidden', !isAdmin);
  }

  public openMultiplayerModal(prefillCode?: string): void {
    if (!this.multiplayerModal) return;
    this.engine.input.clearPressedKeys();
    this.multiplayerModal.open(prefillCode);
    if (
      this.sessionOptions?.isServerEnabled() &&
      !this.engine.multiplayer.isConnected()
    ) {
      void this.connectMultiplayerNow().catch((err) => {
        this.multiplayerModal.setError(
          err instanceof Error ? err.message : 'Could not connect to multiplayer server.',
        );
      });
    } else if (this.engine.multiplayer.isConnected()) {
      this.engine.multiplayer.requestRoomList();
    }
  }

  public toggleMultiplayerModal(): void {
    if (!this.multiplayerModal) return;
    if (this.multiplayerModal.isOpen()) {
      this.multiplayerModal.close();
    } else {
      this.openMultiplayerModal();
    }
  }

  public openAdminConsole(tab: AdminTab = 'users'): void {
    if (!this.adminModal) return;
    this.engine.input.clearPressedKeys();
    this.adminModal.open(tab);
  }

  public onMultiplayerStateChange(state: MultiplayerClientStateSnapshot): void {
    this.multiplayerModal?.render();
    if (state.inRoom) {
      this.mpHudRoomMetaEl.textContent = `Room ${state.roomCode} · ${state.blueCount}B vs ${state.redCount}R`;
    } else if (state.connected) {
      this.mpHudRoomMetaEl.textContent = 'Lobby connected — Join or Create Room';
    } else {
      this.mpHudRoomMetaEl.textContent = 'Not connected to a room';
    }
  }

  public onMultiplayerRoomList(rooms: MultiplayerRoomSummary[]): void {
    this.multiplayerModal?.setRooms(rooms);
  }

  public onMultiplayerError(message: string): void {
    this.multiplayerModal?.setError(message);
  }

  public handleAuthRevoked(reason: string): void {
    if (!this.sessionOptions) return;
    this.sessionOptions.authClient.clearLocalSession();
    this.renderAccountBar(null);
    this.setSyncUsername(null);
    this.adminModal?.close();
    this.multiplayerModal?.close();
    this.engine.input.clearAllOverrides();
    this.engine.input.clearPressedKeys();
    this.sessionOptions.onSignedOut?.();
    this.authModal?.openLogin('', reason);
  }

  public dispose(): void {
    document.body.classList.remove('onboarding-open');
    this.listenerAbort.abort();
    this.touchControls.dispose();
    this.gamepadModal.dispose();
    this.controlsModal.dispose();
    this.autonBuilderModal.dispose();
    this.authModal?.dispose();
    this.adminModal?.dispose();
    this.multiplayerModal?.dispose();
    if (this.ntConnectTimer !== null) {
      clearTimeout(this.ntConnectTimer);
      this.ntConnectTimer = null;
    }
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  public getModalState(): ModalOverlayState {
    if (this.authModal?.isOpen()) return 'auth';
    if (this.pendingConfirmAction !== null) return 'confirm';
    if (this.adminModal?.isOpen()) return 'admin';
    if (this.multiplayerModal?.isOpen()) return 'multiplayer';
    if (this.matchCompleteOpen) return 'match-complete';
    if (this.controlsModal?.isOpen()) return 'controls';
    if (this.gamepadModal?.isOpen()) return 'gamepad';
    if (this.autonBuilderModal?.isOpen()) return 'auton';
    if (this.trainingDrawerOpen) return 'training';
    return 'none';
  }

  private isCompactViewport(): boolean {
    return typeof window !== 'undefined' && window.innerWidth <= 768;
  }

  private setCadError(message: string | null): void {
    if (message) {
      this.cadErrorEl.textContent = message;
      this.cadErrorEl.classList.remove('hidden');
      this.cadStatusEl.classList.add('error');
    } else {
      this.cadErrorEl.textContent = '';
      this.cadErrorEl.classList.add('hidden');
      this.cadStatusEl.classList.remove('error');
    }
  }

  private setTelemetryCollapsed(collapsed: boolean): void {
    this.telemetryCollapsed = collapsed;
    this.telemetryBodyEl.classList.toggle('collapsed', collapsed);
    this.telemetryToggleBtnEl.setAttribute('aria-expanded', String(!collapsed));
    this.telemetryChevronEl.textContent = collapsed ? '▸' : '▾';
    if (!collapsed && this.isCompactViewport()) {
      if (this.matchPanelOpen) this.setMatchPanelOpen(false);
      if (this.botConfigOpen) this.setBotConfigOpen(false);
    }
  }

  private openMatchCompleteOverlay(match: MatchStateSnapshot, alliance: AllianceColor): void {
    if (this.matchCompleteOpen) return;
    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.lastFocusedBeforeMatchComplete = activeEl;
    this.restoreFocusOnMatchCompleteClose = isKeyboardFocused(activeEl);
    this.engine.input.clearPressedKeys();

    const mp = this.engine.multiplayer.getClientState();
    if (this.engine.isInMultiplayerRoom() && mp.match) {
      const b = mp.match.blue.total;
      const r = mp.match.red.total;
      const winnerLabel = b > r ? 'BLUE ALLIANCE WINS!' : r > b ? 'RED ALLIANCE WINS!' : 'TIE MATCH!';
      const badgeClass = b > r ? 'blue' : r > b ? 'red' : alliance;
      this.matchCompleteAllianceEl.textContent = winnerLabel;
      this.matchCompleteAllianceEl.className = `match-alliance-badge ${badgeClass}`;
      this.matchCompleteTotalEl.textContent = `${b} – ${r}`;
      const mySide = alliance === 'red' ? mp.match.red : mp.match.blue;
      this.matchCompleteAutoEl.textContent = `${mp.match.blue.auto} – ${mp.match.red.auto}`;
      this.matchCompleteTeleopEl.textContent = `${mp.match.blue.teleop} – ${mp.match.red.teleop}`;
      this.matchCompleteSpeakersEl.textContent = String(mySide.speakerCount);
      this.matchCompleteAmpsEl.textContent = String(mySide.ampCount);
      this.matchCompleteLeaveEl.textContent = `${mySide.leaveCount * 2} pts`;
    } else {
      this.matchCompleteAllianceEl.textContent =
        alliance === 'red' ? 'RED ALLIANCE' : 'BLUE ALLIANCE';
      this.matchCompleteAllianceEl.className = `match-alliance-badge ${alliance}`;
      this.matchCompleteTotalEl.textContent = String(Math.round(match.totalScore));
      this.matchCompleteAutoEl.textContent = String(Math.round(match.autoScore));
      this.matchCompleteTeleopEl.textContent = String(Math.round(match.teleopScore));
      this.matchCompleteSpeakersEl.textContent = String(Math.round(match.speakerCount));
      this.matchCompleteAmpsEl.textContent = String(Math.round(match.ampCount));
      this.matchCompleteLeaveEl.textContent = match.leaveBonus ? '+2 pts' : '0 pts';
    }

    this.matchCompleteOpen = true;
    this.matchCompleteOverlayEl.classList.remove('hidden');
    this.matchCompleteRematchBtnEl.focus();
  }

  private closeMatchCompleteOverlay(restoreFocus = true): void {
    if (!this.matchCompleteOpen) return;
    this.matchCompleteOpen = false;
    this.matchCompleteOverlayEl.classList.add('hidden');
    if (
      restoreFocus &&
      this.restoreFocusOnMatchCompleteClose &&
      this.lastFocusedBeforeMatchComplete &&
      document.contains(this.lastFocusedBeforeMatchComplete)
    ) {
      this.lastFocusedBeforeMatchComplete.focus();
    } else if (restoreFocus && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.lastFocusedBeforeMatchComplete = null;
    this.restoreFocusOnMatchCompleteClose = false;
  }

  private setNtError(message: string | null, isConnectionFailure = false): void {
    this.ntErrorIsConnectionFailure = Boolean(message) && isConnectionFailure;
    if (message) {
      this.ntErrorEl.textContent = message;
      this.ntErrorEl.classList.remove('hidden');
      this.ntUrlInputEl.setAttribute('aria-invalid', 'true');
    } else {
      this.ntErrorEl.textContent = '';
      this.ntErrorEl.classList.add('hidden');
      this.ntUrlInputEl.removeAttribute('aria-invalid');
    }
  }

  private openConfirmDialog(
    title: string,
    message: string,
    confirmLabel: string,
    onConfirm: () => void,
  ): void {
    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.lastFocusedBeforeModal = activeEl;
    this.restoreFocusOnConfirmClose = isKeyboardFocused(activeEl);
    this.engine.input.clearPressedKeys();
    this.confirmTitleEl.textContent = title;
    this.confirmMessageEl.textContent = message;
    this.confirmAcceptBtnEl.textContent = confirmLabel;
    this.pendingConfirmAction = onConfirm;
    this.confirmBackdropEl.classList.remove('hidden');
    this.confirmAcceptBtnEl.focus();
  }

  private closeConfirmDialog(): void {
    this.pendingConfirmAction = null;
    this.confirmBackdropEl.classList.add('hidden');
    if (
      this.restoreFocusOnConfirmClose &&
      this.lastFocusedBeforeModal &&
      document.contains(this.lastFocusedBeforeModal)
    ) {
      this.lastFocusedBeforeModal.focus();
    } else if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.lastFocusedBeforeModal = null;
    this.restoreFocusOnConfirmClose = false;
  }

  private wireEvents(): void {
    const { signal } = this.listenerAbort;

    // Release focus after pointer clicks on non-modal HUD buttons so Space/Enter driving hotkeys
    // never accidentally re-click the last clicked HUD toggle, while keeping Tab+Enter/Space accessible.
    const hudLayer = document.querySelector<HTMLElement>('.hud-layer');
    hudLayer?.addEventListener(
      'click',
      (e) => {
        const btn = e.target instanceof Element ? e.target.closest('button') : null;
        if (btn instanceof HTMLButtonElement && e instanceof MouseEvent && e.detail > 0) {
          btn.blur();
        }
      },
      { signal },
    );

    // Collapsible Telemetry Panel toggle
    this.telemetryToggleBtnEl.addEventListener(
      'click',
      () => {
        this.setTelemetryCollapsed(!this.telemetryCollapsed);
      },
      { signal },
    );

    // Confirmation Dialog controls & focus trap
    this.confirmCancelBtnEl.addEventListener('click', () => this.closeConfirmDialog(), { signal });
    this.confirmAcceptBtnEl.addEventListener(
      'click',
      () => {
        const action = this.pendingConfirmAction;
        this.closeConfirmDialog();
        action?.();
      },
      { signal },
    );
    this.confirmBackdropEl.addEventListener(
      'click',
      (e) => {
        if (e.target === this.confirmBackdropEl) {
          this.closeConfirmDialog();
        }
      },
      { signal },
    );
    this.confirmBackdropEl.addEventListener(
      'keydown',
      (e) => {
        if (this.pendingConfirmAction) {
          trapFocusInContainer(this.confirmBackdropEl, e);
        }
      },
      { signal },
    );

    // NT4 URL connect button + Enter key with validation & real connection feedback
    const applyNtUrl = () => {
      const validation = validateNt4Url(this.ntUrlInputEl.value);
      if (!validation.valid || !validation.normalized) {
        this.setNtError(validation.error ?? 'Invalid WebSocket URL');
        this.ntUrlInputEl.focus();
        return;
      }
      this.setNtError(null);
      this.ntUrlInputEl.value = validation.normalized;
      this.ntConnectBtnEl.disabled = true;
      this.ntConnectBtnEl.textContent = 'Connecting…';
      if (this.ntConnectTimer !== null) {
        clearTimeout(this.ntConnectTimer);
      }
      if (validation.normalized === this.engine.nt4.getUrl()) {
        this.engine.nt4.reconnectNow();
      } else {
        this.engine.nt4.setUrl(validation.normalized);
      }

      const deadlineMs = performance.now() + 1800;
      const pollConnect = () => {
        if (this.engine.nt4.isConnected()) {
          this.ntConnectBtnEl.disabled = false;
          this.ntConnectBtnEl.textContent = 'Connect';
          this.ntConnectTimer = null;
          this.setNtError(null);
          this.showScoreToast('CONNECTED TO NT4');
          return;
        }
        if (performance.now() >= deadlineMs) {
          this.ntConnectBtnEl.disabled = false;
          this.ntConnectBtnEl.textContent = 'Connect';
          this.ntConnectTimer = null;
          this.setNtError('Could not reach NT4 server — using Local Sim fallback', true);
          return;
        }
        this.ntConnectTimer = setTimeout(pollConnect, 150);
      };
      this.ntConnectTimer = setTimeout(pollConnect, 250);
    };
    this.ntConnectBtnEl.addEventListener('click', applyNtUrl, { signal });
    this.ntUrlInputEl.addEventListener(
      'input',
      () => {
        if (!this.ntErrorEl.classList.contains('hidden')) {
          this.setNtError(null);
        }
      },
      { signal },
    );
    this.ntUrlInputEl.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          applyNtUrl();
          if (this.ntErrorEl.classList.contains('hidden')) {
            this.ntUrlInputEl.blur();
          }
        }
      },
      { signal },
    );

    // Mode toggle (Visual vs Physics)
    this.modeBtnEl.addEventListener('click', () => this.engine.toggleMode(), { signal });

    // Alliance bumper color selectors (synced across Bot Config & Match panels)
    for (const btn of this.allianceChoiceBtns) {
      btn.addEventListener(
        'click',
        () => {
          const alliance = btn.dataset.alliance;
          if (isAllianceColor(alliance)) {
            this.engine.setAlliance(alliance);
          }
        },
        { signal },
      );
    }

    // Mini-Map toggle & close
    this.miniMapToggleBtnEl.addEventListener('click', () => this.toggleMiniMap(), { signal });
    document.getElementById('btn-minimap-close')?.addEventListener(
      'click',
      () => this.setMiniMapVisible(false),
      { signal },
    );

    // Virtual Touch Pad toggle
    this.touchToggleBtnEl.addEventListener(
      'click',
      () => this.setTouchControlsVisible(!this.touchControls.isVisible()),
      { signal },
    );

    // Onboarding Quick-Start dismiss & help toggle
    document.getElementById('btn-onboarding-dismiss')?.addEventListener(
      'click',
      () => this.dismissOnboarding(),
      { signal },
    );
    document.getElementById('btn-onboarding-help')?.addEventListener(
      'click',
      () => this.toggleOnboarding(),
      { signal },
    );

    // Key & Controller Binds, Gamepad Calibration & Custom Auto Builder launchers
    document.getElementById('btn-open-controls')?.addEventListener(
      'click',
      () => this.openControlsModal(true),
      { signal },
    );
    document.getElementById('btn-open-gamepad')?.addEventListener(
      'click',
      () => this.openGamepadModal(true),
      { signal },
    );
    document.getElementById('btn-open-auton-builder')?.addEventListener(
      'click',
      () => this.openAutonBuilder(true),
      { signal },
    );

    // Reset robot & field game pieces (confirm if active match/score would be affected)
    document.getElementById('btn-reset')!.addEventListener(
      'click',
      () => {
        if (this.engine.training.getActiveId() !== 'free') {
          this.engine.restartScenario();
          return;
        }
        const match = this.engine.getMatchState();
        if (match.phase !== 'STANDBY' || match.totalScore > 0) {
          this.openConfirmDialog(
            'Reset Field & Robot?',
            'This repositions the robot and resets all field game pieces during your active match session.',
            'Reset Field',
            () => {
              this.engine.resetAll();
              this.showScoreToast('FIELD RESET');
            },
          );
        } else {
          this.engine.resetAll();
          this.showScoreToast('FIELD RESET');
        }
      },
      { signal },
    );

    // Training Drills Drawer, Filter Bar & Pill controls
    this.trainingDrawerBtnEl.addEventListener(
      'click',
      () => {
        this.toggleTrainingDrawer();
      },
      { signal },
    );
    document.getElementById('btn-training-drawer-close')!.addEventListener(
      'click',
      () => {
        this.setTrainingDrawerOpen(false);
      },
      { signal },
    );
    this.trainingDrawerBackdropEl.addEventListener(
      'click',
      (e) => {
        if (e.target === this.trainingDrawerBackdropEl) {
          this.setTrainingDrawerOpen(false);
        }
      },
      { signal },
    );
    this.trainingDrawerBackdropEl.addEventListener(
      'keydown',
      (e) => {
        if (this.trainingDrawerOpen && !this.pendingConfirmAction) {
          trapFocusInContainer(this.trainingDrawerBackdropEl, e);
        }
      },
      { signal },
    );
    for (const btn of this.trainingTabBtns) {
      btn.addEventListener(
        'click',
        () => {
          const tab = btn.dataset.trainingTab as TrainingDrawerTab;
          if (tab === 'drills' || tab === 'leaderboard') {
            this.selectTrainingDrawerTab(tab);
          }
        },
        { signal },
      );
    }
    this.leaderboardDrillSelectEl.addEventListener(
      'change',
      () => this.renderLeaderboardTable(),
      { signal },
    );
    this.leaderboardRefreshBtnEl.addEventListener(
      'click',
      () => void this.loadTeamLeaderboard(),
      { signal },
    );
    this.leaderboardRetryBtnEl.addEventListener(
      'click',
      () => void this.loadTeamLeaderboard(),
      { signal },
    );
    document.getElementById('btn-select-free')!.addEventListener(
      'click',
      () => {
        this.engine.stopScenario();
        this.setTrainingDrawerOpen(false);
      },
      { signal },
    );
    for (const btn of this.trainingFilterBtns) {
      btn.addEventListener(
        'click',
        () => {
          const raw = btn.dataset.filter;
          this.trainingFilter = isTrainingFilter(raw) ? raw : 'all';
          for (const b of this.trainingFilterBtns) {
            b.classList.toggle('active', b === btn);
          }
          this.renderTrainingDrawer(this.engine.getScenarioState(), true);
        },
        { signal },
      );
    }
    document.getElementById('btn-reset-training-filter')!.addEventListener(
      'click',
      () => {
        this.trainingFilter = 'all';
        for (const b of this.trainingFilterBtns) {
          b.classList.toggle('active', b.dataset.filter === 'all');
        }
        this.renderTrainingDrawer(this.engine.getScenarioState(), true);
      },
      { signal },
    );
    this.clearPbsBtnEl.addEventListener(
      'click',
      () => {
        this.openConfirmDialog(
          'Clear Personal Bests?',
          'This permanently deletes all saved training drill personal best times and medals from this browser.',
          'Clear All PBs',
          () => {
            this.engine.training.clearPersonalBests();
            this.engine.ghostRecorder.clearAll();
            this.sessionOptions?.onClearPersonalBests?.();
            this.renderTrainingDrawer(this.engine.getScenarioState(), true);
            this.showScoreToast('PERSONAL BESTS CLEARED');
          },
        );
      },
      { signal },
    );
    document.getElementById('btn-training-restart')!.addEventListener(
      'click',
      () => {
        this.engine.restartScenario();
      },
      { signal },
    );
    document.getElementById('btn-training-exit')!.addEventListener(
      'click',
      () => {
        this.engine.stopScenario();
      },
      { signal },
    );

    // Completion Card buttons
    document.getElementById('btn-complete-retry')!.addEventListener(
      'click',
      () => {
        this.engine.restartScenario();
      },
      { signal },
    );
    this.completeNextBtnEl.addEventListener(
      'click',
      () => {
        const nextId = this.engine.getScenarioState().nextScenarioId;
        if (nextId) {
          this.engine.startScenario(nextId);
        }
      },
      { signal },
    );
    document.getElementById('btn-complete-free')!.addEventListener(
      'click',
      () => {
        this.engine.stopScenario();
      },
      { signal },
    );

    // Bot Config & Settings panel toggle (B)
    this.botConfigBtnEl.addEventListener('click', () => this.toggleBotConfigPanel(), { signal });
    document.getElementById('btn-bot-config-close')!.addEventListener(
      'click',
      () => {
        this.setBotConfigOpen(false);
      },
      { signal },
    );

    // Match Results Summary Modal buttons, backdrop click & Tab focus trap
    this.matchCompleteRematchBtnEl.addEventListener(
      'click',
      () => {
        this.closeMatchCompleteOverlay(false);
        this.engine.startMatch();
      },
      { signal },
    );
    this.matchCompleteCloseBtnEl.addEventListener(
      'click',
      () => {
        this.closeMatchCompleteOverlay(false);
        this.engine.resetMatch();
      },
      { signal },
    );
    this.matchCompleteOverlayEl.addEventListener(
      'click',
      (e) => {
        if (e.target === this.matchCompleteOverlayEl) {
          this.closeMatchCompleteOverlay();
        }
      },
      { signal },
    );
    this.matchCompleteOverlayEl.addEventListener(
      'keydown',
      (e) => {
        if (this.matchCompleteOpen && !this.pendingConfirmAction) {
          trapFocusInContainer(this.matchCompleteOverlayEl, e);
        }
      },
      { signal },
    );

    // Session Mode Switcher & Account Bar buttons
    for (const btn of this.sessionModeBtns) {
      btn.addEventListener(
        'click',
        () => {
          const mode = btn.dataset.hudSessionMode as SessionMode;
          if (!mode) return;
          if (mode === 'multiplayer') {
            this.engine.setSessionMode('multiplayer');
            this.openMultiplayerModal();
          } else {
            this.engine.setSessionMode(mode);
          }
        },
        { signal },
      );
    }

    this.openMpLobbyBtnEl.addEventListener('click', () => this.openMultiplayerModal(), { signal });
    this.mpPillLobbyBtnEl.addEventListener('click', () => this.openMultiplayerModal(), { signal });

    this.openAdminBtnEl.addEventListener('click', () => this.openAdminConsole('users'), { signal });
    this.adminChipBtnEl?.addEventListener('click', () => this.openAdminConsole('users'), { signal });
    this.openAccountBtnEl.addEventListener('click', () => this.openAdminConsole('account'), { signal });
    this.signOutBtnEl.addEventListener(
      'click',
      () => {
        if (!this.sessionOptions) return;
        const authClient = this.sessionOptions.authClient;
        void (async () => {
          this.engine.disconnectMultiplayer();
          this.engine.setSessionMode('solo');
          await authClient.logout();
          this.renderAccountBar(null);
          this.sessionOptions?.onSignedOut?.();
        })();
      },
      { signal },
    );

    // Match Simulator panel controls (M)
    this.matchPanelBtnEl.addEventListener('click', () => this.toggleMatchPanel(), { signal });
    document.getElementById('btn-match-panel-close')!.addEventListener(
      'click',
      () => {
        this.setMatchPanelOpen(false);
      },
      { signal },
    );

    for (const btn of this.driveModeSegBtns) {
      btn.addEventListener(
        'click',
        () => {
          const mode = btn.dataset.driveMode;
          if (isDriveMode(mode)) this.engine.setDriveMode(mode);
        },
        { signal },
      );
    }
    for (const btn of this.speedProfileSegBtns) {
      btn.addEventListener(
        'click',
        () => {
          const profile = btn.dataset.speedProfile;
          if (isSpeedProfile(profile)) this.engine.setSpeedProfile(profile);
        },
        { signal },
      );
    }

    this.matchAutonSelectEl.addEventListener(
      'change',
      () => {
        const val = this.matchAutonSelectEl.value;
        if (isAutonId(val)) this.engine.selectAuton(val);
      },
      { signal },
    );
    document.getElementById('btn-run-auton')!.addEventListener(
      'click',
      () => {
        this.engine.runAuton();
      },
      { signal },
    );
    document.getElementById('btn-start-match')!.addEventListener(
      'click',
      () => {
        this.engine.startMatch();
      },
      { signal },
    );
    document.getElementById('btn-start-teleop')!.addEventListener(
      'click',
      () => {
        this.engine.startTeleop();
      },
      { signal },
    );
    document.getElementById('btn-reset-match')!.addEventListener(
      'click',
      () => {
        const match = this.engine.getMatchState();
        if (match.phase !== 'STANDBY' || match.totalScore > 0) {
          this.openConfirmDialog(
            'Reset Match Score & Clock?',
            `This will clear the current score (${Math.round(match.totalScore)} pts), stop ${match.phase}, and return the robot to spawn.`,
            'Reset Match',
            () => {
              this.engine.resetMatch();
              this.showScoreToast('MATCH RESET');
            },
          );
        } else {
          this.engine.resetMatch();
          this.showScoreToast('MATCH RESET');
        }
      },
      { signal },
    );
    document.getElementById('btn-action-intake')!.addEventListener(
      'click',
      () => {
        this.engine.triggerIntake();
      },
      { signal },
    );
    document.getElementById('btn-action-speaker')!.addEventListener(
      'click',
      () => {
        this.engine.triggerShootSpeaker();
      },
      { signal },
    );
    document.getElementById('btn-action-amp')!.addEventListener(
      'click',
      () => {
        this.engine.triggerScoreAmp();
      },
      { signal },
    );

    // CAD File input
    this.cadFileInputEl.addEventListener(
      'change',
      async () => {
        const file = this.cadFileInputEl.files?.[0];
        if (!file) return;
        await this.handleCadFile(file);
        this.cadFileInputEl.value = '';
      },
      { signal },
    );

    // CAD Scale & Rotation presets
    this.cadScaleSelectEl.addEventListener(
      'change',
      () => {
        const val = this.cadScaleSelectEl.value;
        if (isCadScalePreset(val)) this.engine.cadLoader.setScalePreset(val);
      },
      { signal },
    );
    this.cadRotSelectEl.addEventListener(
      'change',
      () => {
        const val = this.cadRotSelectEl.value;
        if (isCadRotationPreset(val)) this.engine.cadLoader.setRotationPreset(val);
      },
      { signal },
    );

    // Reset CAD back to default MAXSwerve robot
    this.cadResetBtnEl.addEventListener(
      'click',
      () => {
        this.engine.cadLoader.resetToDefault();
        this.setCadError(null);
        this.cadStatusEl.textContent = 'Default REV MAXSwerve (9721)';
      },
      { signal },
    );

    // Drag-and-drop .glb / .gltf anywhere onto viewport
    let dragDepth = 0;
    window.addEventListener(
      'dragenter',
      (e) => {
        e.preventDefault();
        dragDepth += 1;
        this.dropOverlayEl.classList.add('visible');
      },
      { signal },
    );
    window.addEventListener(
      'dragover',
      (e) => {
        e.preventDefault();
      },
      { signal },
    );
    window.addEventListener(
      'dragleave',
      () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) {
          this.dropOverlayEl.classList.remove('visible');
        }
      },
      { signal },
    );
    window.addEventListener(
      'drop',
      async (e) => {
        e.preventDefault();
        dragDepth = 0;
        this.dropOverlayEl.classList.remove('visible');
        const file = e.dataTransfer?.files?.[0];
        if (!file) return;
        if (/\.(glb|gltf)$/i.test(file.name)) {
          await this.handleCadFile(file);
        } else {
          this.setBotConfigOpen(true);
          this.setCadError(`Unsupported file "${file.name}" — drop a .glb or .gltf file`);
          this.showScoreToast('UNSUPPORTED CAD FORMAT (.GLB/.GLTF ONLY)');
        }
      },
      { signal },
    );
  }

  private async handleCadFile(file: File): Promise<void> {
    this.setCadError(null);
    this.cadSpinnerEl.classList.remove('hidden');
    this.cadFileInputEl.disabled = true;
    this.cadResetBtnEl.disabled = true;
    this.cadFileLabelEl.classList.add('is-loading');
    this.cadStatusEl.textContent = `Loading ${file.name}…`;
    try {
      const res = await this.engine.cadLoader.loadFromFile(file);
      this.cadStatusEl.textContent = `${res.fileName} (${res.meshCount} meshes, ${res.sizeMeters.x.toFixed(2)}×${res.sizeMeters.z.toFixed(2)}m)`;
      this.showScoreToast(`LOADED ${res.fileName}`);
    } catch (err) {
      const errMsg = `Load error: ${err instanceof Error ? err.message : String(err)}`;
      this.setBotConfigOpen(true);
      this.setCadError(errMsg);
      this.cadStatusEl.textContent = 'Default REV MAXSwerve (9721)';
      this.showScoreToast('CAD LOAD FAILED');
    } finally {
      this.cadSpinnerEl.classList.add('hidden');
      this.cadFileInputEl.disabled = false;
      this.cadResetBtnEl.disabled = false;
      this.cadFileLabelEl.classList.remove('is-loading');
    }
  }

  private syncTrainingButtonState(isDrillActive = this.engine.training.getActiveId() !== 'free'): void {
    const isActive = this.trainingDrawerOpen || isDrillActive;
    this.trainingDrawerBtnEl.classList.toggle('active', isActive);
    this.trainingDrawerBtnEl.setAttribute('aria-pressed', String(isActive));
    this.trainingDrawerBtnEl.setAttribute('aria-expanded', String(this.trainingDrawerOpen));
  }

  public setTrainingDrawerOpen(open: boolean): void {
    const wasOpen = this.trainingDrawerOpen;
    this.trainingDrawerOpen = open;
    this.trainingDrawerBackdropEl.classList.toggle('hidden', !open);
    this.syncTrainingButtonState();
    if (open && !wasOpen) {
      const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.lastFocusedBeforeDrawer = activeEl;
      this.restoreFocusOnDrawerClose = isKeyboardFocused(activeEl);
      this.engine.input.clearPressedKeys();
      this.renderTrainingDrawer(this.engine.getScenarioState(), true);
      void this.loadTeamLeaderboard();
      const closeBtn = document.getElementById('btn-training-drawer-close') as HTMLButtonElement | null;
      closeBtn?.focus();
    } else if (!open && wasOpen) {
      if (
        this.restoreFocusOnDrawerClose &&
        this.lastFocusedBeforeDrawer &&
        document.contains(this.lastFocusedBeforeDrawer)
      ) {
        this.lastFocusedBeforeDrawer.focus();
      } else if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      this.lastFocusedBeforeDrawer = null;
      this.restoreFocusOnDrawerClose = false;
    }
  }

  public toggleTrainingDrawer(): void {
    this.setTrainingDrawerOpen(!this.trainingDrawerOpen);
  }

  public setBotConfigOpen(open: boolean): void {
    this.botConfigOpen = open;
    this.botConfigPanelEl.classList.toggle('hidden', !open);
    this.botConfigBtnEl.classList.toggle('active', open);
    this.botConfigBtnEl.setAttribute('aria-pressed', String(open));
    this.botConfigBtnEl.setAttribute('aria-expanded', String(open));
    // Strictly mutually exclusive with Match panel so right column never stacks or clips
    if (open) {
      if (this.matchPanelOpen) {
        this.setMatchPanelOpen(false);
      }
      if (this.isCompactViewport() && !this.telemetryCollapsed) {
        this.setTelemetryCollapsed(true);
      }
    }
  }

  public toggleBotConfigPanel(): void {
    this.setBotConfigOpen(!this.botConfigOpen);
  }

  public setMatchPanelOpen(open: boolean): void {
    this.matchPanelOpen = open;
    this.matchPanelEl.classList.toggle('hidden', !open);
    this.matchPanelBtnEl.classList.toggle('active', open);
    this.matchPanelBtnEl.setAttribute('aria-pressed', String(open));
    this.matchPanelBtnEl.setAttribute('aria-expanded', String(open));
    // Strictly mutually exclusive with Bot Config panel so right column never stacks or clips
    if (open) {
      if (this.botConfigOpen) {
        this.setBotConfigOpen(false);
      }
      if (this.isCompactViewport() && !this.telemetryCollapsed) {
        this.setTelemetryCollapsed(true);
      }
    }
    const snap = this.engine.getSnapshot();
    this.renderMatchHud(snap.match, snap.training.id !== 'free', snap.alliance);
  }

  public toggleMatchPanel(): void {
    this.setMatchPanelOpen(!this.matchPanelOpen);
  }

  public showScoreToast(message: string, variant?: 'positive' | 'endgame'): void {
    if (!message) return;
    this.scoreToastEl.textContent = message;
    const isEndgame = variant === 'endgame';
    const isPositive = variant === 'positive' || (!isEndgame && message.startsWith('+'));
    const extraClass = isEndgame ? ' score-endgame' : isPositive ? ' score-positive' : '';
    this.scoreToastEl.className = `score-toast${extraClass}`;
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = setTimeout(() => {
      this.scoreToastEl.classList.add('hidden');
      this.toastTimer = null;
    }, 2200);
  }

  public handleEscape(): void {
    if (this.authModal?.isOpen()) {
      return;
    }
    if (this.pendingConfirmAction) {
      this.closeConfirmDialog();
      return;
    }
    if (this.adminModal?.isOpen()) {
      this.adminModal.handleEscape();
      return;
    }
    if (this.multiplayerModal?.isOpen()) {
      this.multiplayerModal.close();
      return;
    }
    if (this.matchCompleteOpen) {
      this.closeMatchCompleteOverlay();
      return;
    }
    if (this.controlsModal.isOpen()) {
      this.controlsModal.handleEscape();
      return;
    }
    if (this.gamepadModal.isOpen()) {
      this.gamepadModal.setOpen(false);
      return;
    }
    if (this.autonBuilderModal.isOpen()) {
      this.autonBuilderModal.setOpen(false);
      return;
    }
    if (this.trainingDrawerOpen) {
      this.setTrainingDrawerOpen(false);
      return;
    }
    if (this.botConfigOpen) {
      this.setBotConfigOpen(false);
      return;
    }
    if (this.matchPanelOpen) {
      this.setMatchPanelOpen(false);
      return;
    }
    if (!this.onboardingCardEl.classList.contains('hidden')) {
      this.dismissOnboarding();
      return;
    }
    if (this.engine.training.getActiveId() !== 'free') {
      this.engine.stopScenario();
    }
  }

  private renderControlsLegend(mode: DriveMode, force = false): void {
    if (!force && this.lastLegendDriveMode === mode) return;
    this.lastLegendDriveMode = mode;

    const b = this.engine.input.getControlBindings();
    const k = (code: string | null) => (code ? formatKeyCode(code) : null);

    this.controlsHintEl.textContent = '';
    const appendHintParts = (parts: Array<string | { kbd: string }>) => {
      for (const part of parts) {
        if (typeof part === 'string') {
          this.controlsHintEl.appendChild(document.createTextNode(part));
        } else {
          const kbd = document.createElement('kbd');
          kbd.textContent = part.kbd;
          this.controlsHintEl.appendChild(kbd);
        }
      }
    };

    const actionHints: Array<string | { kbd: string }> = [];
    const addAction = (code: string | null, label: string) => {
      const text = k(code);
      if (!text) return;
      actionHints.push(' · ', { kbd: text }, ` ${label}`);
    };

    if (mode === 'tank') {
      appendHintParts([
        { kbd: 'W' }, '/', { kbd: 'S' }, ' Left Track · ',
        { kbd: '↑' }, '/', { kbd: '↓' }, ' or ', { kbd: 'I' }, '/', { kbd: 'K' }, ' Right Track',
      ]);
      addAction(b.precisionSlow.key, 'Slow');
      addAction(b.cycleDriveMode.key, 'Mode');
      addAction(b.toggleMiniMap.key, 'Map');
      addAction(b.intake.key, 'Intake');
      addAction(b.shootSpeaker.key, 'Speaker');
      addAction(b.scoreAmp.key, 'Amp');
      addAction(b.smartAction.key, 'Smart');
      addAction(b.toggleBotConfig.key, 'Config');
      addAction(b.toggleMatch.key, 'Match');
      appendHintParts(actionHints);
    } else if (mode === 'arcade') {
      appendHintParts([
        { kbd: 'W' }, '/', { kbd: 'S' }, ' Throttle · ',
        { kbd: 'A' }, '/', { kbd: 'D' }, ' Turn (0° Swerve)',
      ]);
      addAction(b.precisionSlow.key, 'Slow');
      addAction(b.cycleDriveMode.key, 'Mode');
      addAction(b.toggleMiniMap.key, 'Map');
      addAction(b.intake.key, 'Intake');
      addAction(b.shootSpeaker.key, 'Speaker');
      addAction(b.scoreAmp.key, 'Amp');
      addAction(b.smartAction.key, 'Smart');
      addAction(b.toggleBotConfig.key, 'Config');
      addAction(b.toggleMatch.key, 'Match');
      appendHintParts(actionHints);
    } else {
      appendHintParts([
        { kbd: 'W' }, { kbd: 'A' }, { kbd: 'S' }, { kbd: 'D' }, ' Drive · ',
        { kbd: 'Q' }, { kbd: 'E' }, ' Rotate',
      ]);
      addAction(b.cycleDriveMode.key, 'Mode');
      addAction(b.toggleMiniMap.key, 'Map');
      addAction(b.intake.key, 'Intake');
      addAction(b.shootSpeaker.key, 'Speaker');
      addAction(b.scoreAmp.key, 'Amp');
      addAction(b.smartAction.key, 'Smart');
      addAction(b.toggleBotConfig.key, 'Config');
      addAction(b.toggleMatch.key, 'Match');
      addAction(b.toggleTraining.key, 'Drills');
      const camRobot = k(b.cameraRobot.key);
      const camOverhead = k(b.cameraOverhead.key);
      actionHints.push(' · ', { kbd: '1' }, '–', { kbd: '6' });
      if (camRobot) actionHints.push('/', { kbd: camRobot });
      if (camOverhead) actionHints.push('/', { kbd: camOverhead });
      actionHints.push(' Cams');
      appendHintParts(actionHints);
    }
  }

  private renderMatchHud(
    match: MatchStateSnapshot,
    trainingActive: boolean,
    alliance: AllianceColor,
  ): void {
    const driveLabel = DRIVE_MODE_LABELS[match.driveMode];

    // 1. Drive Mode & Speed Profile segmented selectors inside Bot Config Panel
    for (const btn of this.driveModeSegBtns) {
      btn.classList.toggle('active', btn.dataset.driveMode === match.driveMode);
    }
    for (const btn of this.speedProfileSegBtns) {
      btn.classList.toggle('active', btn.dataset.speedProfile === match.speedProfile);
    }
    if (this.matchAutonSelectEl.value !== match.autonSelected) {
      this.matchAutonSelectEl.value = match.autonSelected;
    }

    // 3. Endgame detection (last 20s of Teleop) & Match Panel live phase/score breakdown
    const isEndgame =
      match.phase === 'TELEOP' && match.timeRemaining <= 20 && match.timeRemaining > 0;
    if (isEndgame && !this.endgameAnnounced && !trainingActive) {
      this.endgameAnnounced = true;
      this.showScoreToast('ENDGAME — 20s remaining!', 'endgame');
    } else if (!isEndgame && (match.phase !== 'TELEOP' || match.timeRemaining > 20)) {
      this.endgameAnnounced = false;
    }

    const panelPhaseLabel = isEndgame
      ? 'ENDGAME'
      : match.phase === 'AUTON'
        ? 'AUTON 15s'
        : match.phase === 'FINISHED'
          ? 'FINAL'
          : match.phase;
    const phaseClass = isEndgame ? 'endgame' : match.phase.toLowerCase();
    this.matchPanelPhaseBadgeEl.textContent = panelPhaseLabel;
    this.matchPanelPhaseBadgeEl.className = `phase-badge ${phaseClass}`;

    this.matchPanelLeaveEl.textContent = match.leaveBonus ? '+2' : '—';
    this.matchPanelLeaveEl.classList.toggle('earned', match.leaveBonus);
    this.matchPanelSpeakerEl.textContent = String(Math.round(match.speakerCount));
    this.matchPanelAmpEl.textContent = String(Math.round(match.ampCount));
    this.matchPanelTotalEl.textContent = String(Math.round(match.totalScore));

    // 4. Carrying Note chip
    this.matchCarryChipEl.textContent = match.hasGamePiece ? 'CARRYING NOTE' : 'EMPTY';
    this.matchCarryChipEl.className = `carry-chip ${match.hasGamePiece ? 'carrying' : 'empty'}`;

    // 5. Top-Center Match Scoreboard Pill (hidden when in 3v3 Multiplayer room or Training drill!)
    const inMpRoom = this.engine.isInMultiplayerRoom();
    const showMatchPill =
      !trainingActive &&
      !inMpRoom &&
      (match.phase !== 'STANDBY' ||
        match.totalScore > 0 ||
        match.hasGamePiece ||
        this.matchPanelOpen);
    this.matchPillEl.classList.toggle('hidden', !showMatchPill);
    this.matchPillEl.classList.toggle('endgame-alert', showMatchPill && isEndgame);

    if (showMatchPill) {
      this.matchPhaseBadgeEl.textContent = isEndgame
        ? 'ENDGAME'
        : match.phase === 'FINISHED'
          ? 'FINAL'
          : match.phase;
      this.matchPhaseBadgeEl.className = `phase-badge ${phaseClass}`;
      this.matchClockEl.textContent = `${match.timeRemaining.toFixed(1)}s`;
      this.matchTotalScoreEl.textContent = String(Math.round(match.totalScore));
      this.matchAutoScoreEl.textContent = `AUTO ${Math.round(match.autoScore)}`;
      this.matchTeleopScoreEl.textContent = `TELEOP ${Math.round(match.teleopScore)}`;
      this.matchSpeakerCountEl.textContent = `SPK ${Math.round(match.speakerCount)}`;
      this.matchAmpCountEl.textContent = `AMP ${Math.round(match.ampCount)}`;
      this.matchLeaveChipEl.classList.toggle('hidden', !match.leaveBonus);
      this.matchNoteChipEl.classList.toggle('hidden', !match.hasGamePiece);
      this.matchAutonStepEl.textContent =
        isEndgame
          ? 'ENDGAME — Final 20s! Score Speaker / Amp!'
          : match.autonStep || `${driveLabel.label} · ${match.speedProfile.toUpperCase()}`;
    }

    // 6. Match Results Summary Modal on FINISHED transition
    const prevPhase = this.lastObservedMatchPhase;
    this.lastObservedMatchPhase = match.phase;
    if (!trainingActive && prevPhase !== 'FINISHED' && match.phase === 'FINISHED') {
      this.openMatchCompleteOverlay(match, alliance);
    } else if ((match.phase !== 'FINISHED' || trainingActive) && this.matchCompleteOpen) {
      this.closeMatchCompleteOverlay(false);
    }

    // 7. Dynamic bottom controls legend & Touch Controls mode labels
    this.renderControlsLegend(match.driveMode);
    if (this.touchControls.getDriveMode() !== match.driveMode) {
      this.touchControls.setDriveMode(match.driveMode);
    }
  }

  private medalDisplayText(medal: MedalTier): string {
    switch (medal) {
      case 'gold':
        return 'GOLD';
      case 'silver':
        return 'SILVER';
      case 'bronze':
        return 'BRONZE';
      default:
        return 'COMPLETE';
    }
  }

  private selectTrainingDrawerTab(tab: TrainingDrawerTab): void {
    for (const btn of this.trainingTabBtns) {
      const active = btn.dataset.trainingTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    this.trainingDrillsViewEl.classList.toggle('hidden', tab !== 'drills');
    this.trainingLeaderboardViewEl.classList.toggle('hidden', tab !== 'leaderboard');
    if (tab === 'leaderboard') {
      void this.loadTeamLeaderboard();
    }
  }

  private async loadTeamLeaderboard(): Promise<void> {
    this.leaderboardErrorEl.classList.add('hidden');
    this.leaderboardEmptyEl.classList.add('hidden');
    this.leaderboardOfflineEl.classList.add('hidden');
    this.leaderboardTableWrapEl.classList.add('hidden');

    const serverEnabled = this.sessionOptions?.isServerEnabled() ?? false;
    const authClient = this.sessionOptions?.authClient;
    if (!serverEnabled || !authClient || (authClient.isAuthEnabled() && !authClient.getUser())) {
      this.leaderboardOfflineEl.classList.remove('hidden');
      return;
    }

    this.leaderboardLoadingEl.classList.remove('hidden');
    this.leaderboardRefreshBtnEl.disabled = true;
    try {
      this.leaderboardData = await authClient.fetchLeaderboard();
      this.renderLeaderboardTable();
      this.updateCompletionWrBadge();
      if (this.trainingDrawerOpen) {
        this.renderTrainingDrawer(this.engine.getScenarioState(), true);
      }
    } catch (err) {
      const msg =
        err instanceof ApiRequestError ? err.message : 'Could not load team leaderboard.';
      this.leaderboardErrorEl.querySelector('.admin-error-text')!.textContent = msg;
      this.leaderboardErrorEl.classList.remove('hidden');
    } finally {
      this.leaderboardLoadingEl.classList.add('hidden');
      this.leaderboardRefreshBtnEl.disabled = false;
    }
  }

  private renderLeaderboardTable(): void {
    if (!this.leaderboardData) return;
    const selected = this.leaderboardDrillSelectEl.value;
    const currentUserId = this.sessionOptions?.authClient.getUser()?.id ?? null;

    this.leaderboardTheadEl.textContent = '';
    this.leaderboardTbodyEl.textContent = '';
    this.leaderboardEmptyEl.classList.add('hidden');

    if (selected === 'overall') {
      const rows = this.leaderboardData.overall ?? [];
      if (rows.length === 0) {
        this.leaderboardTableWrapEl.classList.add('hidden');
        this.leaderboardEmptyEl.classList.remove('hidden');
        return;
      }

      const headTr = document.createElement('tr');
      for (const col of ['#', 'Driver', 'Medals', 'Drills', 'Best Sum']) {
        const th = document.createElement('th');
        th.textContent = col;
        headTr.appendChild(th);
      }
      this.leaderboardTheadEl.appendChild(headTr);

      rows.forEach((entry, idx) => {
        const tr = document.createElement('tr');
        if (currentUserId && entry.userId === currentUserId) {
          tr.className = 'leaderboard-row-me';
        }

        const tdRank = document.createElement('td');
        tdRank.className = 'admin-cell-mono';
        tdRank.textContent = `#${idx + 1}`;

        const tdDriver = document.createElement('td');
        const strong = document.createElement('strong');
        strong.textContent = entry.displayName || entry.username;
        const sub = document.createElement('div');
        sub.className = 'admin-cell-sub';
        sub.textContent = `@${entry.username}`;
        tdDriver.append(strong, sub);

        const tdMedals = document.createElement('td');
        tdMedals.className = 'admin-cell-mono';
        tdMedals.textContent = `${entry.medalsTotal} · 🥇${entry.goldCount} 🥈${entry.silverCount} 🥉${entry.bronzeCount}`;

        const tdDrills = document.createElement('td');
        tdDrills.className = 'admin-cell-mono';
        tdDrills.textContent = `${entry.completedDrills}/${TRAINING_SCENARIOS.length}`;

        const tdTime = document.createElement('td');
        tdTime.className = 'admin-cell-mono';
        tdTime.textContent = entry.completedDrills > 0 ? `${entry.totalBestTimeSec.toFixed(2)}s` : '—';

        tr.append(tdRank, tdDriver, tdMedals, tdDrills, tdTime);
        this.leaderboardTbodyEl.appendChild(tr);
      });

      this.leaderboardTableWrapEl.classList.remove('hidden');
      return;
    }

    const entries = this.leaderboardData.scenarios?.[selected] ?? [];
    if (entries.length === 0) {
      this.leaderboardTableWrapEl.classList.add('hidden');
      this.leaderboardEmptyEl.classList.remove('hidden');
      return;
    }

    const headTr = document.createElement('tr');
    for (const col of ['#', 'Driver', 'Best Time', 'Medal', 'Runs']) {
      const th = document.createElement('th');
      th.textContent = col;
      headTr.appendChild(th);
    }
    this.leaderboardTheadEl.appendChild(headTr);

    entries.forEach((entry, idx) => {
      const tr = document.createElement('tr');
      if (currentUserId && entry.userId === currentUserId) {
        tr.className = 'leaderboard-row-me';
      }

      const tdRank = document.createElement('td');
      tdRank.className = 'admin-cell-mono';
      tdRank.textContent = `#${idx + 1}`;

      const tdDriver = document.createElement('td');
      const strong = document.createElement('strong');
      strong.textContent = entry.displayName || entry.username;
      const sub = document.createElement('div');
      sub.className = 'admin-cell-sub';
      sub.textContent = `@${entry.username}`;
      tdDriver.append(strong, sub);

      const tdTime = document.createElement('td');
      tdTime.className = 'admin-cell-mono';
      tdTime.textContent = `${entry.bestTimeSec.toFixed(2)}s`;

      const tdMedal = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `progress-time-pill medal-${entry.medal}`;
      badge.textContent = this.medalDisplayText(entry.medal);
      tdMedal.appendChild(badge);

      const tdRuns = document.createElement('td');
      tdRuns.className = 'admin-cell-mono';
      tdRuns.textContent = String(entry.attempts ?? 1);

      tr.append(tdRank, tdDriver, tdTime, tdMedal, tdRuns);
      this.leaderboardTbodyEl.appendChild(tr);
    });

    this.leaderboardTableWrapEl.classList.remove('hidden');
  }

  private renderTrainingDrawer(training: TrainingStateSnapshot, force = false): void {
    const wrKey = this.leaderboardData
      ? TRAINING_SCENARIOS.map((d) => {
          const top = this.leaderboardData?.scenarios?.[d.id]?.[0];
          return top ? `${d.id}:${top.userId}:${top.bestTimeSec}` : `${d.id}:-`;
        }).join(',')
      : 'none';
    const key = `${training.id}|${this.trainingFilter}|${JSON.stringify(training.personalBests)}|${wrKey}`;
    if (!force && key === this.lastDrawerRenderKey) return;
    this.lastDrawerRenderKey = key;

    const currentUserId = this.sessionOptions?.authClient.getUser()?.id ?? null;
    const serverConnected =
      (this.sessionOptions?.isServerEnabled() ?? false) &&
      Boolean(this.sessionOptions?.authClient) &&
      (!this.sessionOptions?.authClient.isAuthEnabled() || Boolean(currentUserId));

    // Update medal summary and Clear PBs button visibility
    const pbRecords = Object.values(training.personalBests).filter(Boolean);
    const earnedMedals = pbRecords.filter((r) => r && r.medal !== 'none').length;
    this.trainingMedalSummaryEl.textContent = `${earnedMedals}/${TRAINING_SCENARIOS.length} Medals`;
    this.clearPbsBtnEl.classList.toggle('hidden', pbRecords.length === 0);

    const filtered = TRAINING_SCENARIOS.filter(
      (def) => this.trainingFilter === 'all' || def.difficulty.toLowerCase() === this.trainingFilter,
    );

    this.trainingGridEl.textContent = '';
    this.trainingEmptyEl.classList.toggle('hidden', filtered.length > 0);
    for (const def of filtered) {
      const pb = training.personalBests[def.id];
      const wr = this.leaderboardData?.scenarios?.[def.id]?.[0] ?? null;
      const isActive = training.id === def.id;
      const card = document.createElement('article');
      card.className = `scenario-card${isActive ? ' active' : ''}`;
      card.dataset.scenarioId = def.id;

      const top = document.createElement('div');
      top.className = 'scenario-card-top';
      const diffBadge = document.createElement('span');
      diffBadge.className = `diff-badge ${def.difficulty.toLowerCase()}`;
      diffBadge.textContent = def.difficulty;
      const skillSpan = document.createElement('span');
      skillSpan.className = 'scenario-skill';
      skillSpan.textContent = def.skillTag;
      top.append(diffBadge, skillSpan);

      const h3 = document.createElement('h3');
      h3.textContent = `${def.order}. ${def.title}`;

      const desc = document.createElement('p');
      desc.textContent = def.description;

      const meta = document.createElement('div');
      meta.className = 'scenario-card-meta';
      const medalsSpan = document.createElement('span');
      medalsSpan.className = 'scenario-medals';
      medalsSpan.textContent = `G ≤${def.medals.goldSec}s · S ≤${def.medals.silverSec}s · B ≤${def.medals.bronzeSec}s`;
      const pbSpan = document.createElement('span');
      pbSpan.className = 'scenario-pb';
      pbSpan.textContent = pb
        ? `PB: ${pb.bestTimeSec.toFixed(2)}s · ${this.medalDisplayText(pb.medal)}`
        : 'No PB yet';
      meta.append(medalsSpan, pbSpan);

      let wrRow: HTMLDivElement | null = null;
      if (serverConnected) {
        wrRow = document.createElement('div');
        const isSelfWr = Boolean(wr && currentUserId && wr.userId === currentUserId);
        wrRow.className = `scenario-wr-row${wr ? (isSelfWr ? ' is-self' : ' has-record') : ' unclaimed'}`;

        const wrLeft = document.createElement('span');
        wrLeft.className = 'scenario-wr-label';
        wrLeft.textContent = wr ? `WR: ${wr.bestTimeSec.toFixed(2)}s` : 'WR: Unclaimed';

        const wrHolder = document.createElement('span');
        wrHolder.className = 'scenario-wr-holder';
        if (wr) {
          const holderUsername = `@${wr.username}`;
          wrHolder.textContent = isSelfWr ? `${holderUsername} (You)` : holderUsername;
          wrHolder.title = `World Record held by ${wr.displayName || wr.username} (${holderUsername}) — ${wr.bestTimeSec.toFixed(2)}s`;
        } else {
          wrHolder.textContent = 'Set the first record!';
        }

        wrRow.append(wrLeft, wrHolder);
      }

      const foot = document.createElement('div');
      foot.className = 'scenario-card-foot';
      const modeSpan = document.createElement('span');
      modeSpan.className = 'scenario-medals';
      modeSpan.textContent =
        def.recommendedMode === 'physics' ? 'Physics Mode' : 'Visual / Swerve';
      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'scenario-start-btn';
      startBtn.textContent = isActive ? 'Restart Drill' : 'Start Drill';
      startBtn.addEventListener('click', () => {
        this.setTrainingDrawerOpen(false);
        this.engine.startScenario(def.id as ScenarioId);
      });
      foot.append(modeSpan, startBtn);

      if (wrRow) {
        card.append(top, h3, desc, meta, wrRow, foot);
      } else {
        card.append(top, h3, desc, meta, foot);
      }
      this.trainingGridEl.appendChild(card);
    }
  }

  private renderTrainingHud(training: TrainingStateSnapshot, ghost: GhostStateSnapshot): void {
    const isActive = training.id !== 'free';
    this.syncTrainingButtonState(isActive);
    this.trainingActivePillEl.classList.toggle('hidden', !isActive);

    if (isActive) {
      const diffText = training.difficulty ?? 'DRILL';
      this.trainingPillDiffEl.textContent = diffText;
      this.trainingPillDiffEl.className = `diff-badge ${diffText.toLowerCase()}`;
      this.trainingPillTitleEl.textContent = training.title;

      this.trainingPillTimerEl.textContent =
        training.status === 'countdown'
          ? `READY ${Math.max(1, Math.ceil(training.countdownRemainingSec))}s`
          : `${training.totalSec.toFixed(2).padStart(5, '0')}s`;
      const hasPen = training.penaltySec > 0;
      this.trainingPillPenaltyEl.textContent =
        training.penaltyFlashSec > 0 && training.lastPenaltyReason
          ? training.lastPenaltyReason
          : `+${training.penaltySec.toFixed(1)}s`;
      this.trainingPillPenaltyEl.classList.toggle('has-penalty', hasPen);
      this.trainingActivePillEl.classList.toggle('penalty-flash', training.penaltyFlashSec > 0);
      this.trainingGhostChipEl.classList.toggle(
        'hidden',
        !(ghost.active && training.status === 'running'),
      );

      this.trainingPillProgressEl.textContent = training.progressLabel;
      this.trainingPillTipEl.textContent = training.coachingTip;

      // 3-2-1-GO launch countdown overlay
      const showCountdown = training.status === 'countdown';
      const showGo = training.status === 'running' && training.goFlashSec > 0;
      if (showCountdown || showGo) {
        const displayKey = showCountdown
          ? String(Math.max(1, Math.ceil(training.countdownRemainingSec)))
          : 'GO!';
        this.trainingCountdownOverlayEl.classList.remove('hidden');
        this.trainingCountdownRingEl.classList.toggle('is-go', showGo);
        if (displayKey !== this.lastCountdownDisplay) {
          this.lastCountdownDisplay = displayKey;
          this.trainingCountdownNumEl.textContent = displayKey;
          this.trainingCountdownLabelEl.textContent = showGo ? 'DRIVE!' : 'GET READY';
          // Retrigger pop animation cleanly on each beat (3 -> 2 -> 1 -> GO!)
          this.trainingCountdownRingEl.style.animation = 'none';
          void this.trainingCountdownRingEl.offsetWidth;
          this.trainingCountdownRingEl.style.animation = '';
        }
      } else {
        this.trainingCountdownOverlayEl.classList.add('hidden');
        this.lastCountdownDisplay = '';
      }

      // Live meter bar (Dock Hold Progress OR Field-Relative Spin Meter)
      if (training.activeTarget?.kind === 'dock') {
        const pct = Math.round(training.dockHoldProgress * 100);
        this.trainingMeterWrapEl.classList.remove('hidden');
        this.trainingMeterLabelEl.textContent = training.dockAligned ? 'Holding Steady' : 'Dock Alignment';
        this.trainingMeterValEl.textContent = `${pct}%`;
        this.trainingMeterFillEl.style.width = `${pct}%`;
      } else if (training.requiredSpinDeg > 0) {
        const pct = Math.min(100, Math.round((training.cumulativeSpinDeg / training.requiredSpinDeg) * 100));
        this.trainingMeterWrapEl.classList.remove('hidden');
        this.trainingMeterLabelEl.textContent = 'Spin Requirement';
        this.trainingMeterValEl.textContent = `Spin: ${Math.round(training.cumulativeSpinDeg)}° / ${training.requiredSpinDeg}°`;
        this.trainingMeterFillEl.style.width = `${pct}%`;
      } else {
        this.trainingMeterWrapEl.classList.add('hidden');
      }
    } else {
      this.trainingCountdownOverlayEl.classList.add('hidden');
      this.lastCountdownDisplay = '';
    }

    // Completion Overlay
    const isComplete = isActive && training.status === 'completed';
    this.completeOverlayEl.classList.toggle('hidden', !isComplete);
    if (isComplete) {
      const compKey = `${training.id}|${training.totalSec.toFixed(3)}|${training.medal}`;
      if (compKey !== this.lastCompletedKey) {
        this.lastCompletedKey = compKey;
        this.lastCompletedRun = {
          scenarioId: training.id,
          totalSec: training.totalSec,
          isNewPb: training.isNewPersonalBest,
        };
        const medalLabel =
          training.medal === 'none' ? 'DRILL COMPLETE' : `${this.medalDisplayText(training.medal)} MEDAL`;
        this.completeMedalBadgeEl.textContent = medalLabel;
        this.completeMedalBadgeEl.className = `medal-badge ${training.medal}`;
        this.completePbBadgeEl.classList.toggle('hidden', !training.isNewPersonalBest);
        this.updateCompletionWrBadge();
        this.completeTitleEl.textContent = training.title;
        this.completeFinalTimeEl.textContent = `${training.totalSec.toFixed(2)}s`;
        this.completeRawTimeEl.textContent = `${training.elapsedSec.toFixed(2)}s`;
        this.completePenaltyTimeEl.textContent = `+${training.penaltySec.toFixed(1)}s (${training.penaltyCount})`;
        this.completeNextBtnEl.classList.toggle('hidden', training.nextScenarioId === null);
      }
    } else {
      this.lastCompletedKey = '';
      this.lastCompletedRun = null;
      this.completeWrBadgeEl.classList.add('hidden');
    }

    if (this.trainingDrawerOpen) {
      this.renderTrainingDrawer(training);
    }
  }

  private updateCompletionWrBadge(): void {
    const run = this.lastCompletedRun;
    const currentUserId = this.sessionOptions?.authClient.getUser()?.id ?? null;
    const serverConnected =
      (this.sessionOptions?.isServerEnabled() ?? false) &&
      Boolean(this.sessionOptions?.authClient) &&
      (!this.sessionOptions?.authClient.isAuthEnabled() || Boolean(currentUserId));

    if (!run || !serverConnected || !this.leaderboardData) {
      this.completeWrBadgeEl.classList.add('hidden');
      return;
    }

    const top = this.leaderboardData.scenarios?.[run.scenarioId]?.[0] ?? null;
    const beatExisting = top ? run.totalSec < top.bestTimeSec - 1e-4 : run.isNewPb;
    const confirmedTopAfterSync = Boolean(
      top &&
        run.isNewPb &&
        currentUserId &&
        top.userId === currentUserId &&
        Math.abs(top.bestTimeSec - run.totalSec) < 0.015,
    );
    this.completeWrBadgeEl.classList.toggle('hidden', !(beatExisting || confirmedTopAfterSync));
  }

  private renderMultiplayerHud(snap: SimStateSnapshot): void {
    const mp = snap.multiplayer;
    const inRoom = snap.sessionMode === 'multiplayer' && mp.inRoom && mp.match !== null;
    this.mpPillEl.classList.toggle('hidden', !inRoom);
    if (!inRoom || !mp.match) return;

    this.mpPillBlueBotsEl.textContent = `${mp.blueCount}/${mp.maxPerSide}`;
    this.mpPillBluePtsEl.textContent = String(Math.round(mp.match.blue.total));
    this.mpPillRedBotsEl.textContent = `${mp.redCount}/${mp.maxPerSide}`;
    this.mpPillRedPtsEl.textContent = String(Math.round(mp.match.red.total));

    const phase = mp.match.phase;
    const isEndgame = phase === 'TELEOP' && mp.match.timeRemaining <= 20 && mp.match.timeRemaining > 0;
    const phaseClass = isEndgame ? 'endgame' : phase.toLowerCase();
    this.mpPillPhaseEl.textContent = isEndgame ? 'ENDGAME' : phase === 'FINISHED' ? 'FINAL' : phase;
    this.mpPillPhaseEl.className = `phase-badge ${phaseClass}`;
    this.mpPillClockEl.textContent = `${mp.match.timeRemaining.toFixed(1)}s`;
    this.mpPillRoomTagEl.textContent = `ROOM ${mp.roomCode}`;

    const seatLabel =
      mp.yourRole === 'blue'
        ? `B${mp.yourSlot ?? 1}`
        : mp.yourRole === 'red'
          ? `R${mp.yourSlot ?? 1}`
          : 'SPEC';
    this.mpPillSeatEl.textContent = seatLabel;
    this.mpPillSeatEl.className = `mp-pill-seat-chip ${mp.yourRole ?? 'spectator'}`;
    this.mpPillNoteEl.classList.toggle('hidden', !snap.match.hasGamePiece);
    this.mpPillEventEl.textContent = mp.match.lastEvent || 'Press L for Room Roster & Match Controls';
  }

  public render(snap: SimStateSnapshot): void {
    // 0. Session Mode buttons & contextual NT4 / Multiplayer controls
    for (const btn of this.sessionModeBtns) {
      btn.classList.toggle('active', btn.dataset.hudSessionMode === snap.sessionMode);
    }
    this.ntRowEl.classList.toggle('hidden', snap.sessionMode !== 'nt4');
    this.mpHudStripEl.classList.toggle('hidden', snap.sessionMode !== 'multiplayer');

    // 1. Connection badge (full + compact mobile header pill)
    const isLive = snap.connection.source === 'NT4 LIVE';
    const isSolo = snap.connection.source === 'SOLO SESSION';
    const isMp = snap.connection.source === 'MULTIPLAYER';

    if (isSolo) {
      this.statusBadgeEl.textContent = 'SOLO SESSION';
      this.statusBadgeEl.className = 'conn-badge solo';
      this.statusBadgeCompactEl.textContent = 'SOLO';
      this.statusBadgeCompactEl.className = 'conn-badge compact-only solo';
      this.statusMetaEl.textContent = 'Private isolated 60 FPS sim';
    } else if (isMp) {
      const mp = snap.multiplayer;
      this.statusBadgeEl.textContent = mp.inRoom ? `ROOM ${mp.roomCode}` : '3v3 MULTIPLAYER';
      this.statusBadgeEl.className = 'conn-badge multiplayer';
      this.statusBadgeCompactEl.textContent = mp.inRoom ? `${mp.blueCount}v${mp.redCount}` : 'MP';
      this.statusBadgeCompactEl.className = 'conn-badge compact-only multiplayer';
      this.statusMetaEl.textContent = mp.inRoom
        ? `${mp.blueCount} Blue vs ${mp.redCount} Red (${mp.maxPerSide}/side max)`
        : mp.connected
          ? 'Lobby connected — join or create room'
          : 'Click Lobby (L) to connect';
    } else {
      this.statusBadgeEl.textContent = isLive
        ? `NT4 LIVE · ${snap.connection.telemetryHz} Hz`
        : 'LOCAL SIM';
      this.statusBadgeEl.className = `conn-badge ${isLive ? 'live' : 'local'}`;
      this.statusBadgeCompactEl.textContent = isLive ? 'NT4' : 'LOCAL';
      this.statusBadgeCompactEl.className = `conn-badge compact-only ${isLive ? 'live' : 'local'}`;
      this.statusMetaEl.textContent = isLive
        ? `Heartbeat ${snap.connection.heartbeat.toFixed(1)}s`
        : 'Fallback kinematics (waiting for NT4)';
    }
    if (isLive && this.ntErrorIsConnectionFailure) {
      this.setNtError(null);
    }

    // 2. FPS
    this.fpsEl.textContent = `${snap.fps} FPS`;

    // 3. Pose & Speeds
    const pose = snap.mode === 'physics' ? snap.renderedPose : {
      wpiX: snap.telemetry.x,
      wpiY: snap.telemetry.y,
      headingDeg: snap.telemetry.headingDeg,
    };
    this.poseXEl.textContent = `${pose.wpiX.toFixed(2)} m`;
    this.poseYEl.textContent = `${pose.wpiY.toFixed(2)} m`;
    this.poseHeadingEl.textContent = `${pose.headingDeg.toFixed(1)}°`;

    const linSpeed =
      snap.mode === 'physics'
        ? snap.renderedPose.speedMps
        : Math.hypot(snap.telemetry.vx, snap.telemetry.vy);
    this.speedLinEl.textContent = `${linSpeed.toFixed(2)} m/s`;
    this.speedOmegaEl.textContent = `${snap.telemetry.omegaDegPerSec.toFixed(0)} °/s`;

    // 4. Active Camera badge & button highlight (locked to Driver Station POV during Training Drills)
    const cameraLocked = snap.training.id !== 'free';
    this.activeCamBadgeEl.textContent = cameraLocked
      ? `${CAMERA_PRESETS[snap.camera].label} · LOCKED`
      : CAMERA_PRESETS[snap.camera].label;
    this.activeCamBadgeEl.classList.toggle('cam-locked', cameraLocked);
    for (const [id, btn] of this.cameraButtons.entries()) {
      const isActiveCam = id === snap.camera;
      btn.classList.toggle('active', isActiveCam);
      btn.disabled = cameraLocked && !isActiveCam;
      btn.title =
        cameraLocked && !isActiveCam
          ? 'Camera locked to Driver Station during Training Drill'
          : CAMERA_PRESETS[id].label;
    }

    // 5. Mode toggle pill (compact consistent label so fixed grid buttons never shift)
    const isPhys = snap.mode === 'physics';
    const modeFullLabel = isPhys ? 'Physics Interaction (P)' : 'Visual Only (P)';
    this.modeBtnEl.textContent = isPhys ? 'PHYSICS (P)' : 'VISUAL (P)';
    this.modeBtnEl.title = modeFullLabel;
    this.modeBtnEl.setAttribute('aria-label', modeFullLabel);
    this.modeBtnEl.className = `pill-btn mode-pill ${isPhys ? 'mode-physics' : 'mode-visual'}`;

    // 6. Alliance Bumper selectors synced across Bot Config & Match panels
    for (const btn of this.allianceChoiceBtns) {
      const isSelected = btn.dataset.alliance === snap.alliance;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
    }

    // 8. CAD status sync
    if (snap.cad.loaded && snap.cad.fileName) {
      if (!this.cadStatusEl.textContent?.includes(snap.cad.fileName)) {
        this.cadStatusEl.textContent = `CAD: ${snap.cad.fileName}`;
      }
    }

    // 9. Update 4-module SVG swerve compass widget
    //    SVG frame: +up is robot forward (+X), +left is robot left (+Y), so angle 0 points UP (0, -len)
    const centers: Array<[number, number]> = [
      [30, 30], // 0: FL (top-left)
      [90, 30], // 1: FR (top-right)
      [30, 90], // 2: BL (bottom-left)
      [90, 90], // 3: BR (bottom-right)
    ];

    for (let i = 0; i < 4; i++) {
      const mod = snap.telemetry.modules[i];
      const [cx, cy] = centers[i];
      const rad = (mod.angleDeg * Math.PI) / 180;
      const speedNorm = Math.min(1, Math.abs(mod.speedMps) / 4.2);
      const len = 10 + speedNorm * 11;
      const dirSign = mod.speedMps < -0.02 ? -1 : 1;

      // In SVG: forward (+X_wpi) is -Y_svg, left (+Y_wpi) is -X_svg
      const dx = -Math.sin(rad) * len * dirSign;
      const dy = -Math.cos(rad) * len * dirSign;

      const line = this.swerveVectors[i];
      if (line) {
        line.setAttribute('x1', String(cx));
        line.setAttribute('y1', String(cy));
        line.setAttribute('x2', (cx + dx).toFixed(1));
        line.setAttribute('y2', (cy + dy).toFixed(1));
        line.setAttribute(
          'stroke',
          Math.abs(mod.speedMps) > 0.08 ? '#38bdf8' : '#f97316',
        );
      }

      const lbl = this.swerveLabels[i];
      if (lbl) {
        lbl.textContent = `${mod.angleDeg.toFixed(0)}° · ${mod.speedMps.toFixed(1)}`;
      }
    }

    // 10. Update Driver Training HUD Pill, PB Ghost Chip, Drawer & Completion Overlay
    this.renderTrainingHud(snap.training, snap.ghost);

    // 11. Update Match Scoreboard Pill, Match/Config Panels & Dynamic Controls Legend
    this.renderMatchHud(snap.match, snap.training.id !== 'free', snap.alliance);

    // 11b. Update 3v3 Multiplayer Scoreboard Pill
    this.renderMultiplayerHud(snap);

    // 12. Render 2D Overhead Field Radar Mini-Map
    this.miniMap.render(snap);
  }
}
