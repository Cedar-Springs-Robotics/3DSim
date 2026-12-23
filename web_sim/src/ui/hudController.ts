import { CAMERA_PRESETS, DRIVE_MODE_LABELS } from '../core/constants';
import type {
  AutonId,
  CadRotationPreset,
  CadScalePreset,
  CameraId,
  DriveMode,
  MatchStateSnapshot,
  SimStateSnapshot,
  SpeedProfile,
} from '../core/types';
import type { SimEngine } from '../scene/simEngine';
import { TRAINING_SCENARIOS, type MedalTier, type ScenarioId } from '../training/scenarios';
import type { TrainingStateSnapshot } from '../training/trainingManager';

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
  private statusMetaEl!: HTMLElement;
  private ntUrlInputEl!: HTMLInputElement;
  private fpsEl!: HTMLElement;
  private poseXEl!: HTMLElement;
  private poseYEl!: HTMLElement;
  private poseHeadingEl!: HTMLElement;
  private speedLinEl!: HTMLElement;
  private speedOmegaEl!: HTMLElement;
  private activeCamBadgeEl!: HTMLElement;
  private modeBtnEl!: HTMLButtonElement;
  private fieldRelBtnEl!: HTMLButtonElement;
  private allianceBtnEl!: HTMLButtonElement;
  private cadStatusEl!: HTMLElement;
  private cadScaleSelectEl!: HTMLSelectElement;
  private cadRotSelectEl!: HTMLSelectElement;
  private dropOverlayEl!: HTMLElement;
  private cameraButtons = new Map<CameraId, HTMLButtonElement>();
  private swerveVectors: SVGLineElement[] = [];
  private swerveLabels: HTMLElement[] = [];

  // Training Drills HUD elements
  private trainingDrawerBackdropEl!: HTMLElement;
  private trainingGridEl!: HTMLElement;
  private trainingActivePillEl!: HTMLElement;
  private trainingPillDiffEl!: HTMLElement;
  private trainingPillTitleEl!: HTMLElement;
  private trainingPillTimerEl!: HTMLElement;
  private trainingPillPenaltyEl!: HTMLElement;
  private trainingPillProgressEl!: HTMLElement;
  private trainingMeterWrapEl!: HTMLElement;
  private trainingMeterLabelEl!: HTMLElement;
  private trainingMeterValEl!: HTMLElement;
  private trainingMeterFillEl!: HTMLElement;
  private trainingPillTipEl!: HTMLElement;

  // Completion card elements
  private completeOverlayEl!: HTMLElement;
  private completeMedalBadgeEl!: HTMLElement;
  private completePbBadgeEl!: HTMLElement;
  private completeTitleEl!: HTMLElement;
  private completeFinalTimeEl!: HTMLElement;
  private completeRawTimeEl!: HTMLElement;
  private completePenaltyTimeEl!: HTMLElement;
  private completeNextBtnEl!: HTMLButtonElement;

  private trainingDrawerOpen = false;
  private matchPanelOpen = false;
  private lastDrawerRenderKey = '';
  private lastCompletedKey = '';
  private lastLegendDriveMode: DriveMode | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  // Match, Auton & Drive Config HUD elements
  private matchPanelBtnEl!: HTMLButtonElement;
  private driveModeBtnEl!: HTMLButtonElement;
  private matchPanelEl!: HTMLElement;
  private cadBodyEl!: HTMLElement;
  private cadToggleBtnEl!: HTMLButtonElement;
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

  constructor(engine: SimEngine) {
    this.engine = engine;
    this.bindElements();
    this.wireEvents();
  }

  private bindElements(): void {
    this.statusBadgeEl = document.getElementById('hud-conn-badge')!;
    this.statusMetaEl = document.getElementById('hud-conn-meta')!;
    this.ntUrlInputEl = document.getElementById('hud-nt-url') as HTMLInputElement;
    this.fpsEl = document.getElementById('hud-fps')!;
    this.poseXEl = document.getElementById('hud-pose-x')!;
    this.poseYEl = document.getElementById('hud-pose-y')!;
    this.poseHeadingEl = document.getElementById('hud-pose-heading')!;
    this.speedLinEl = document.getElementById('hud-speed-lin')!;
    this.speedOmegaEl = document.getElementById('hud-speed-omega')!;
    this.activeCamBadgeEl = document.getElementById('hud-active-cam')!;
    this.modeBtnEl = document.getElementById('btn-mode-toggle') as HTMLButtonElement;
    this.fieldRelBtnEl = document.getElementById('btn-field-rel') as HTMLButtonElement;
    this.allianceBtnEl = document.getElementById('btn-alliance') as HTMLButtonElement;
    this.cadStatusEl = document.getElementById('cad-status')!;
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
      btn.addEventListener('click', () => this.engine.setCamera(id));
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
    this.trainingDrawerBackdropEl = document.getElementById('training-drawer-backdrop')!;
    this.trainingGridEl = document.getElementById('training-scenario-grid')!;
    this.trainingActivePillEl = document.getElementById('training-active-pill')!;
    this.trainingPillDiffEl = document.getElementById('training-pill-diff')!;
    this.trainingPillTitleEl = document.getElementById('training-pill-title')!;
    this.trainingPillTimerEl = document.getElementById('training-pill-timer')!;
    this.trainingPillPenaltyEl = document.getElementById('training-pill-penalty')!;
    this.trainingPillProgressEl = document.getElementById('training-pill-progress')!;
    this.trainingMeterWrapEl = document.getElementById('training-meter-wrap')!;
    this.trainingMeterLabelEl = document.getElementById('training-meter-label')!;
    this.trainingMeterValEl = document.getElementById('training-meter-val')!;
    this.trainingMeterFillEl = document.getElementById('training-meter-fill')!;
    this.trainingPillTipEl = document.getElementById('training-pill-tip')!;

    this.completeOverlayEl = document.getElementById('training-complete-overlay')!;
    this.completeMedalBadgeEl = document.getElementById('complete-medal-badge')!;
    this.completePbBadgeEl = document.getElementById('complete-pb-badge')!;
    this.completeTitleEl = document.getElementById('complete-title')!;
    this.completeFinalTimeEl = document.getElementById('complete-final-time')!;
    this.completeRawTimeEl = document.getElementById('complete-raw-time')!;
    this.completePenaltyTimeEl = document.getElementById('complete-penalty-time')!;
    this.completeNextBtnEl = document.getElementById('btn-complete-next') as HTMLButtonElement;

    // Bind Match, Auton & Drive Config HUD elements
    this.matchPanelBtnEl = document.getElementById('btn-match-panel') as HTMLButtonElement;
    this.driveModeBtnEl = document.getElementById('btn-drive-mode') as HTMLButtonElement;
    this.matchPanelEl = document.getElementById('match-panel')!;
    this.cadBodyEl = document.getElementById('cad-panel-body')!;
    this.cadToggleBtnEl = document.getElementById('btn-cad-panel-toggle') as HTMLButtonElement;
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
  }

  private wireEvents(): void {
    // NT4 URL connect button + Enter key
    const connectBtn = document.getElementById('btn-nt-connect')!;
    const applyNtUrl = () => {
      const nextUrl = this.ntUrlInputEl.value.trim();
      if (nextUrl) {
        this.engine.nt4.setUrl(nextUrl);
      }
    };
    connectBtn.addEventListener('click', applyNtUrl);
    this.ntUrlInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        applyNtUrl();
        this.ntUrlInputEl.blur();
      }
    });

    // Mode toggle (Visual vs Physics)
    this.modeBtnEl.addEventListener('click', () => this.engine.toggleMode());

    // Field-Relative toggle
    this.fieldRelBtnEl.addEventListener('click', () => {
      this.engine.setFieldRelative(!this.engine.input.isFieldRelative());
    });

    // Alliance bumper color toggle
    this.allianceBtnEl.addEventListener('click', () => this.engine.toggleAlliance());

    // Reset robot & field game pieces
    document.getElementById('btn-reset')!.addEventListener('click', () => {
      if (this.engine.training.getActiveId() !== 'free') {
        this.engine.restartScenario();
      } else {
        this.engine.resetAll();
      }
    });

    // Training Drills Drawer & Pill controls
    document.getElementById('btn-training-drawer')!.addEventListener('click', () => {
      this.toggleTrainingDrawer();
    });
    document.getElementById('btn-training-drawer-close')!.addEventListener('click', () => {
      this.setTrainingDrawerOpen(false);
    });
    this.trainingDrawerBackdropEl.addEventListener('click', (e) => {
      if (e.target === this.trainingDrawerBackdropEl) {
        this.setTrainingDrawerOpen(false);
      }
    });
    document.getElementById('btn-select-free')!.addEventListener('click', () => {
      this.engine.stopScenario();
      this.setTrainingDrawerOpen(false);
    });
    document.getElementById('btn-training-restart')!.addEventListener('click', () => {
      this.engine.restartScenario();
    });
    document.getElementById('btn-training-exit')!.addEventListener('click', () => {
      this.engine.stopScenario();
    });

    // Completion Card buttons
    document.getElementById('btn-complete-retry')!.addEventListener('click', () => {
      this.engine.restartScenario();
    });
    this.completeNextBtnEl.addEventListener('click', () => {
      const nextId = this.engine.getScenarioState().nextScenarioId;
      if (nextId) {
        this.engine.startScenario(nextId);
      }
    });
    document.getElementById('btn-complete-free')!.addEventListener('click', () => {
      this.engine.stopScenario();
    });

    // Collapsible CAD panel
    this.cadToggleBtnEl.addEventListener('click', () => {
      const collapsed = this.cadBodyEl.classList.toggle('collapsed');
      this.cadToggleBtnEl.textContent = collapsed ? 'CAD Import ▸' : 'CAD Import ▾';
    });

    // Match, Auton & Drive Config controls
    this.matchPanelBtnEl.addEventListener('click', () => this.toggleMatchPanel());
    document.getElementById('btn-match-panel-close')!.addEventListener('click', () => {
      this.setMatchPanelOpen(false);
    });
    this.driveModeBtnEl.addEventListener('click', () => this.engine.cycleDriveMode());

    for (const btn of this.driveModeSegBtns) {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.driveMode as DriveMode | undefined;
        if (mode) this.engine.setDriveMode(mode);
      });
    }
    for (const btn of this.speedProfileSegBtns) {
      btn.addEventListener('click', () => {
        const profile = btn.dataset.speedProfile as SpeedProfile | undefined;
        if (profile) this.engine.setSpeedProfile(profile);
      });
    }

    this.matchAutonSelectEl.addEventListener('change', () => {
      this.engine.selectAuton(this.matchAutonSelectEl.value as AutonId);
    });
    document.getElementById('btn-run-auton')!.addEventListener('click', () => {
      this.engine.runAuton();
    });
    document.getElementById('btn-start-match')!.addEventListener('click', () => {
      this.engine.startMatch();
    });
    document.getElementById('btn-start-teleop')!.addEventListener('click', () => {
      this.engine.startTeleop();
    });
    document.getElementById('btn-reset-match')!.addEventListener('click', () => {
      this.engine.resetMatch();
    });
    document.getElementById('btn-action-intake')!.addEventListener('click', () => {
      this.engine.triggerIntake();
    });
    document.getElementById('btn-action-speaker')!.addEventListener('click', () => {
      this.engine.triggerShootSpeaker();
    });
    document.getElementById('btn-action-amp')!.addEventListener('click', () => {
      this.engine.triggerScoreAmp();
    });

    // CAD File input
    const fileInput = document.getElementById('cad-file-input') as HTMLInputElement;
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      await this.handleCadFile(file);
      fileInput.value = '';
    });

    // CAD Scale & Rotation presets
    this.cadScaleSelectEl.addEventListener('change', () => {
      this.engine.cadLoader.setScalePreset(this.cadScaleSelectEl.value as CadScalePreset);
    });
    this.cadRotSelectEl.addEventListener('change', () => {
      this.engine.cadLoader.setRotationPreset(this.cadRotSelectEl.value as CadRotationPreset);
    });

    // Reset CAD back to default MAXSwerve robot
    document.getElementById('btn-cad-reset')!.addEventListener('click', () => {
      this.engine.cadLoader.resetToDefault();
      this.cadStatusEl.textContent = 'Default REV MAXSwerve (9721)';
    });

    // Drag-and-drop .glb / .gltf anywhere onto viewport
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragDepth += 1;
      this.dropOverlayEl.classList.add('visible');
    });
    window.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    window.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        this.dropOverlayEl.classList.remove('visible');
      }
    });
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragDepth = 0;
      this.dropOverlayEl.classList.remove('visible');
      const file = e.dataTransfer?.files?.[0];
      if (file && /\.(glb|gltf)$/i.test(file.name)) {
        await this.handleCadFile(file);
      }
    });
  }

  private async handleCadFile(file: File): Promise<void> {
    this.cadStatusEl.textContent = `Loading ${file.name}...`;
    try {
      const res = await this.engine.cadLoader.loadFromFile(file);
      this.cadStatusEl.textContent = `${res.fileName} (${res.meshCount} meshes, ${res.sizeMeters.x.toFixed(2)}×${res.sizeMeters.z.toFixed(2)}m)`;
    } catch (err) {
      this.cadStatusEl.textContent = `Load error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  public setTrainingDrawerOpen(open: boolean): void {
    this.trainingDrawerOpen = open;
    this.trainingDrawerBackdropEl.classList.toggle('hidden', !open);
    if (open) {
      this.renderTrainingDrawer(this.engine.getScenarioState(), true);
    }
  }

  public toggleTrainingDrawer(): void {
    this.setTrainingDrawerOpen(!this.trainingDrawerOpen);
  }

  public setMatchPanelOpen(open: boolean): void {
    this.matchPanelOpen = open;
    this.matchPanelEl.classList.toggle('hidden', !open);
    this.matchPanelBtnEl.classList.toggle('active', open);
    // Keep right column sleek and never overlapping bottom bar on 1280x720
    if (open && !this.cadBodyEl.classList.contains('collapsed')) {
      this.cadBodyEl.classList.add('collapsed');
      this.cadToggleBtnEl.textContent = 'CAD Import ▸';
    }
    this.renderMatchHud(this.engine.getMatchState(), this.engine.training.getActiveId() !== 'free');
  }

  public toggleMatchPanel(): void {
    this.setMatchPanelOpen(!this.matchPanelOpen);
  }

  public showScoreToast(message: string): void {
    if (!message) return;
    this.scoreToastEl.textContent = message;
    const isPositive = message.startsWith('+');
    this.scoreToastEl.className = `score-toast${isPositive ? ' score-positive' : ''}`;
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = setTimeout(() => {
      this.scoreToastEl.classList.add('hidden');
      this.toastTimer = null;
    }, 2200);
  }

  public handleEscape(): void {
    if (this.trainingDrawerOpen) {
      this.setTrainingDrawerOpen(false);
      return;
    }
    if (this.matchPanelOpen) {
      this.setMatchPanelOpen(false);
      return;
    }
    if (this.engine.training.getActiveId() !== 'free') {
      this.engine.stopScenario();
    }
  }

  private renderControlsLegend(mode: DriveMode): void {
    if (this.lastLegendDriveMode === mode) return;
    this.lastLegendDriveMode = mode;

    if (mode === 'tank') {
      this.controlsHintEl.innerHTML =
        '<kbd>W</kbd>/<kbd>S</kbd> Left Track · <kbd>↑</kbd>/<kbd>↓</kbd> or <kbd>I</kbd>/<kbd>K</kbd> Right Track · ' +
        '<kbd>Shift</kbd> Slow · <kbd>G</kbd> Mode · <kbd>Z</kbd> Intake · <kbd>X</kbd> Speaker · <kbd>C</kbd> Amp · <kbd>Space</kbd> Smart · <kbd>M</kbd> Match';
    } else if (mode === 'arcade') {
      this.controlsHintEl.innerHTML =
        '<kbd>W</kbd>/<kbd>S</kbd> Throttle · <kbd>A</kbd>/<kbd>D</kbd> Turn (0° Swerve) · ' +
        '<kbd>Shift</kbd> Slow · <kbd>G</kbd> Mode · <kbd>Z</kbd> Intake · <kbd>X</kbd> Speaker · <kbd>C</kbd> Amp · <kbd>Space</kbd> Smart · <kbd>M</kbd> Match';
    } else {
      this.controlsHintEl.innerHTML =
        '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Drive · <kbd>Q</kbd><kbd>E</kbd> Rotate · ' +
        '<kbd>G</kbd> Mode · <kbd>Z</kbd> Intake · <kbd>X</kbd> Speaker · <kbd>C</kbd> Amp · <kbd>Space</kbd> Smart · <kbd>M</kbd> Match · <kbd>T</kbd> Drills · <kbd>1</kbd>–<kbd>6</kbd>/<kbd>R</kbd>/<kbd>0</kbd> Cams';
    }
  }

  private renderMatchHud(match: MatchStateSnapshot, trainingActive: boolean): void {
    // 1. Top-right Drive Mode cycle pill
    const driveLabel = DRIVE_MODE_LABELS[match.driveMode];
    this.driveModeBtnEl.textContent = `${driveLabel.short} (G)`;

    // 2. Drive Mode & Speed Profile segmented selectors inside Match Panel
    for (const btn of this.driveModeSegBtns) {
      btn.classList.toggle('active', btn.dataset.driveMode === match.driveMode);
    }
    for (const btn of this.speedProfileSegBtns) {
      btn.classList.toggle('active', btn.dataset.speedProfile === match.speedProfile);
    }
    if (this.matchAutonSelectEl.value !== match.autonSelected) {
      this.matchAutonSelectEl.value = match.autonSelected;
    }

    // 3. Carrying Note chip
    this.matchCarryChipEl.textContent = match.hasGamePiece ? 'CARRYING NOTE' : 'EMPTY';
    this.matchCarryChipEl.className = `carry-chip ${match.hasGamePiece ? 'carrying' : 'empty'}`;

    // 4. Top-Center Match Scoreboard Pill (cooperates with Training Pill: only one shows at a time!)
    const showMatchPill =
      !trainingActive &&
      (match.phase !== 'STANDBY' ||
        match.totalScore > 0 ||
        match.hasGamePiece ||
        this.matchPanelOpen);
    this.matchPillEl.classList.toggle('hidden', !showMatchPill);

    if (showMatchPill) {
      this.matchPhaseBadgeEl.textContent = match.phase;
      this.matchPhaseBadgeEl.className = `phase-badge ${match.phase.toLowerCase()}`;
      this.matchClockEl.textContent = `${match.timeRemaining.toFixed(1)}s`;
      this.matchTotalScoreEl.textContent = String(Math.round(match.totalScore));
      this.matchAutoScoreEl.textContent = `AUTO ${Math.round(match.autoScore)}`;
      this.matchTeleopScoreEl.textContent = `TELEOP ${Math.round(match.teleopScore)}`;
      this.matchSpeakerCountEl.textContent = `SPK ${Math.round(match.speakerCount)}`;
      this.matchAmpCountEl.textContent = `AMP ${Math.round(match.ampCount)}`;
      this.matchLeaveChipEl.classList.toggle('hidden', !match.leaveBonus);
      this.matchNoteChipEl.classList.toggle('hidden', !match.hasGamePiece);
      this.matchAutonStepEl.textContent =
        match.autonStep || `${driveLabel.label} · ${match.speedProfile.toUpperCase()}`;
    }

    // 5. Dynamic bottom controls legend
    this.renderControlsLegend(match.driveMode);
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

  private renderTrainingDrawer(training: TrainingStateSnapshot, force = false): void {
    const key = `${training.id}|${JSON.stringify(training.personalBests)}`;
    if (!force && key === this.lastDrawerRenderKey) return;
    this.lastDrawerRenderKey = key;

    this.trainingGridEl.innerHTML = '';
    for (const def of TRAINING_SCENARIOS) {
      const pb = training.personalBests[def.id];
      const isActive = training.id === def.id;
      const card = document.createElement('article');
      card.className = `scenario-card${isActive ? ' active' : ''}`;
      card.dataset.scenarioId = def.id;

      const diffClass = def.difficulty.toLowerCase();
      const pbText = pb
        ? `PB: ${pb.bestTimeSec.toFixed(2)}s · ${this.medalDisplayText(pb.medal)}`
        : 'No PB yet';

      card.innerHTML = `
        <div class="scenario-card-top">
          <span class="diff-badge ${diffClass}">${def.difficulty}</span>
          <span class="scenario-skill">${def.skillTag}</span>
        </div>
        <h3>${def.order}. ${def.title}</h3>
        <p>${def.description}</p>
        <div class="scenario-card-meta">
          <span class="scenario-medals">G ≤${def.medals.goldSec}s · S ≤${def.medals.silverSec}s · B ≤${def.medals.bronzeSec}s</span>
          <span class="scenario-pb">${pbText}</span>
        </div>
        <div class="scenario-card-foot">
          <span class="scenario-medals">${def.recommendedMode === 'physics' ? 'Physics Mode' : 'Visual / Swerve'}</span>
          <button type="button" class="scenario-start-btn">${isActive ? 'Restart Drill' : 'Start Drill'}</button>
        </div>
      `;

      const startBtn = card.querySelector('.scenario-start-btn') as HTMLButtonElement;
      startBtn.addEventListener('click', () => {
        this.setTrainingDrawerOpen(false);
        this.engine.startScenario(def.id as ScenarioId);
      });

      this.trainingGridEl.appendChild(card);
    }
  }

  private renderTrainingHud(training: TrainingStateSnapshot): void {
    const isActive = training.id !== 'free';
    this.trainingActivePillEl.classList.toggle('hidden', !isActive);

    if (isActive) {
      const diffText = training.difficulty ?? 'DRILL';
      this.trainingPillDiffEl.textContent = diffText;
      this.trainingPillDiffEl.className = `diff-badge ${diffText.toLowerCase()}`;
      this.trainingPillTitleEl.textContent = training.title;

      this.trainingPillTimerEl.textContent = `${training.totalSec.toFixed(2).padStart(5, '0')}s`;
      const hasPen = training.penaltySec > 0;
      this.trainingPillPenaltyEl.textContent =
        training.penaltyFlashSec > 0 && training.lastPenaltyReason
          ? training.lastPenaltyReason
          : `+${training.penaltySec.toFixed(1)}s`;
      this.trainingPillPenaltyEl.classList.toggle('has-penalty', hasPen);
      this.trainingActivePillEl.classList.toggle('penalty-flash', training.penaltyFlashSec > 0);

      this.trainingPillProgressEl.textContent = training.progressLabel;
      this.trainingPillTipEl.textContent = training.coachingTip;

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
    }

    // Completion Overlay
    const isComplete = isActive && training.status === 'completed';
    this.completeOverlayEl.classList.toggle('hidden', !isComplete);
    if (isComplete) {
      const compKey = `${training.id}|${training.totalSec.toFixed(3)}|${training.medal}`;
      if (compKey !== this.lastCompletedKey) {
        this.lastCompletedKey = compKey;
        const medalLabel =
          training.medal === 'none' ? 'DRILL COMPLETE' : `${this.medalDisplayText(training.medal)} MEDAL`;
        this.completeMedalBadgeEl.textContent = medalLabel;
        this.completeMedalBadgeEl.className = `medal-badge ${training.medal}`;
        this.completePbBadgeEl.classList.toggle('hidden', !training.isNewPersonalBest);
        this.completeTitleEl.textContent = training.title;
        this.completeFinalTimeEl.textContent = `${training.totalSec.toFixed(2)}s`;
        this.completeRawTimeEl.textContent = `${training.elapsedSec.toFixed(2)}s`;
        this.completePenaltyTimeEl.textContent = `+${training.penaltySec.toFixed(1)}s (${training.penaltyCount})`;
        this.completeNextBtnEl.classList.toggle('hidden', training.nextScenarioId === null);
      }
    } else {
      this.lastCompletedKey = '';
    }

    if (this.trainingDrawerOpen) {
      this.renderTrainingDrawer(training);
    }
  }

  public render(snap: SimStateSnapshot): void {
    // 1. Connection badge
    const isLive = snap.connection.source === 'NT4 LIVE';
    this.statusBadgeEl.textContent = isLive
      ? `NT4 LIVE · ${snap.connection.telemetryHz} Hz`
      : 'LOCAL SIM';
    this.statusBadgeEl.className = `conn-badge ${isLive ? 'live' : 'local'}`;
    this.statusMetaEl.textContent = isLive
      ? `Heartbeat ${snap.connection.heartbeat.toFixed(1)}s`
      : 'Fallback kinematics (waiting for NT4)';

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

    const linSpeed = Math.hypot(snap.telemetry.vx, snap.telemetry.vy);
    this.speedLinEl.textContent = `${linSpeed.toFixed(2)} m/s`;
    this.speedOmegaEl.textContent = `${snap.telemetry.omegaDegPerSec.toFixed(0)} °/s`;

    // 4. Active Camera badge & button highlight
    this.activeCamBadgeEl.textContent = CAMERA_PRESETS[snap.camera].label;
    for (const [id, btn] of this.cameraButtons.entries()) {
      btn.classList.toggle('active', id === snap.camera);
    }

    // 5. Mode toggle pill (Physics vs Visual-Only)
    const isPhys = snap.mode === 'physics';
    this.modeBtnEl.textContent = isPhys
      ? 'PHYSICS INTERACTION (P)'
      : 'VISUAL ONLY (P)';
    this.modeBtnEl.className = `pill-btn mode-pill ${isPhys ? 'mode-physics' : 'mode-visual'}`;

    // 6. Field-Relative toggle
    const isSwerveMode =
      snap.match.driveMode === 'swerve-field' || snap.match.driveMode === 'swerve-robot';
    this.fieldRelBtnEl.textContent = snap.fieldRelative ? 'FIELD-REL (F)' : 'ROBOT-REL (F)';
    this.fieldRelBtnEl.classList.toggle('active-blue', snap.fieldRelative);
    this.fieldRelBtnEl.classList.toggle('muted-pill', !isSwerveMode);

    // 7. Alliance Bumper toggle
    this.allianceBtnEl.textContent = snap.alliance === 'blue' ? 'BLUE 9721' : 'RED 9721';
    this.allianceBtnEl.className = `pill-btn alliance-${snap.alliance}`;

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

    // 10. Update Driver Training HUD Pill, Drawer & Completion Overlay
    this.renderTrainingHud(snap.training);

    // 11. Update Match Scoreboard Pill, Match/Drive Panel & Dynamic Controls Legend
    this.renderMatchHud(snap.match, snap.training.id !== 'free');
  }
}
