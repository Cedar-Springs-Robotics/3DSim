import './styles.css';
import { AuthClient, isStaticPassUnlocked } from './core/authClient';
import {
  exportCustomAutonToJava,
  type CustomAutonWaypoint,
} from './core/customAuton';
import type { PreferredSide } from './core/multiplayerClient';
import { resolveServerConfig } from './core/serverConfig';
import type {
  AllianceColor,
  AuthUserSnapshot,
  AutonId,
  CadRotationPreset,
  CadScalePreset,
  CameraId,
  ControlBindings,
  DriveMode,
  GamepadCalibration,
  GhostStateSnapshot,
  MatchStateSnapshot,
  MultiplayerSeatRole,
  SessionMode,
  SimMode,
  SimStateSnapshot,
  SpeedProfile,
  UserPreferences,
} from './core/types';
import { SimEngine } from './scene/simEngine';
import type { ScenarioMetadata } from './training/scenarios';
import type { TrainingStateSnapshot } from './training/trainingManager';
import type { AdminTab } from './ui/adminModal';
import { HudController } from './ui/hudController';

export interface FrcSimTestHook {
  getState: () => SimStateSnapshot;
  setSessionMode: (mode: SessionMode) => void;
  openMultiplayerModal: (prefillCode?: string) => void;
  openAdminConsole: (tab?: AdminTab) => void;
  connectMultiplayer: (guestName?: string) => Promise<void>;
  createMultiplayerRoom: (name?: string, side?: PreferredSide) => void;
  joinMultiplayerRoom: (code: string, side?: PreferredSide) => void;
  switchMultiplayerSide: (side: MultiplayerSeatRole) => void;
  leaveMultiplayerRoom: () => void;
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
  openControlsModal: (open: boolean) => void;
  getControlBindings: () => ControlBindings;
  setControlBindings: (partial: Partial<ControlBindings>) => ControlBindings;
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

    const config = resolveServerConfig();
    let serverEnabled = config.serverEnabled;
    const authClient = new AuthClient(config.httpBaseUrl);

    let hud: HudController | null = null;
    let hydratingProfile = false;
    let prefSaveTimer: ReturnType<typeof setTimeout> | null = null;

    const canSyncProfile = (): boolean =>
      serverEnabled && (authClient.getUser() !== null || !authClient.isAuthEnabled());

    const clearPendingPrefSave = (): void => {
      if (prefSaveTimer !== null) {
        clearTimeout(prefSaveTimer);
        prefSaveTimer = null;
      }
    };

    const schedulePreferencesSave = (): void => {
      if (hydratingProfile || !canSyncProfile()) return;
      clearPendingPrefSave();
      prefSaveTimer = setTimeout(() => {
        prefSaveTimer = null;
        if (hydratingProfile || !canSyncProfile()) return;
        const prefs: UserPreferences = {
          driveMode: engine.input.getDriveMode(),
          speedProfile: engine.input.getSpeedProfile(),
          alliance: engine.getSnapshot().alliance,
          gamepadCalibration: engine.input.getGamepadCalibration(),
          controlBindings: engine.input.getControlBindings(),
        };
        void authClient.savePreferences(prefs).catch((err) => {
          console.warn('[sim3d] Failed to save user preferences:', err);
        });
      }, 350);
    };

    const engine = new SimEngine(viewport, {
      initialSessionMode: config.defaultSessionMode,
      onHudUpdate: (snap) => hud?.render(snap),
      onToggleTrainingDrawer: () => hud?.toggleTrainingDrawer(),
      onToggleMatchPanel: () => hud?.toggleMatchPanel(),
      onToggleBotConfig: () => hud?.toggleBotConfigPanel(),
      onToggleMultiplayerModal: () => hud?.toggleMultiplayerModal(),
      onToggleMiniMap: () => hud?.toggleMiniMap(),
      onScoreToast: (msg) => hud?.showScoreToast(msg),
      onMultiplayerStateChange: (state) => hud?.onMultiplayerStateChange(state),
      onMultiplayerRoomList: (rooms) => hud?.onMultiplayerRoomList(rooms),
      onMultiplayerError: (_code, msg) => hud?.onMultiplayerError(msg),
      onMultiplayerAuthRevoked: (reason) => hud?.handleAuthRevoked(reason),
      onDrillComplete: (trainingSnap) => {
        if (trainingSnap.id === 'free' || !canSyncProfile()) return;
        const localPb = trainingSnap.personalBests[trainingSnap.id];
        void authClient
          .recordTrainingPB({
            scenarioId: trainingSnap.id,
            bestTimeSec: Number(trainingSnap.totalSec.toFixed(3)),
            medal: trainingSnap.medal,
            attempts: localPb?.attempts,
            updatedAt: localPb?.updatedAt,
          })
          .then(() => {
            hud?.refreshTeamLeaderboard();
          })
          .catch((err) => {
            console.warn('[sim3d] Failed to upload training PB:', err);
          });
      },
      onPreferencesChanged: () => schedulePreferencesSave(),
      onControlBindingsChanged: () => hud?.refreshControlBindingHints(),
      onEscape: () => hud?.handleEscape(),
      getModalState: () => hud?.getModalState() ?? 'none',
    });
    activeEngine = engine;

    const applyUserScopeAndHydrateProfile = async (
      user: AuthUserSnapshot | null,
    ): Promise<void> => {
      clearPendingPrefSave();
      const scope = user?.id ?? null;
      engine.training.setUserScope(scope);
      engine.ghostRecorder.setUserScope(scope);
      engine.input.setUserScope(scope);
      hud?.setSyncUsername(user?.username ?? null);
      hud?.syncGamepadModalFromInput();
      hud?.refreshControlBindingHints();
      hud?.forceRefreshTrainingDrawer();

      if (!canSyncProfile()) return;

      try {
        const profile = await authClient.fetchProfile();
        hydratingProfile = true;
        try {
          const prefs = profile.preferences;
          if (prefs) {
            if (prefs.controlBindings) {
              engine.input.setControlBindings(prefs.controlBindings, { notify: false });
            }
            if (prefs.gamepadCalibration) {
              engine.input.setGamepadCalibration(prefs.gamepadCalibration, { notify: false });
            }
            if (prefs.driveMode) {
              engine.setDriveMode(prefs.driveMode);
            }
            if (prefs.speedProfile) {
              engine.setSpeedProfile(prefs.speedProfile);
            }
            if (prefs.alliance) {
              engine.setAlliance(prefs.alliance);
            }
          }
          const localHasFaster = engine.training.mergeRemotePBs(profile.trainingPBs ?? {});
          if (localHasFaster) {
            void authClient.syncTrainingPBs(engine.training.exportPBs()).catch((err) => {
              console.warn('[sim3d] Failed to sync local training PBs:', err);
            });
          }
        } finally {
          hydratingProfile = false;
        }
        hud?.syncGamepadModalFromInput();
        hud?.refreshControlBindingHints();
        hud?.forceRefreshTrainingDrawer();
        hud?.refreshTeamLeaderboard();
      } catch (err) {
        console.warn('[sim3d] Failed to hydrate user profile:', err);
      }
    };

    const handlePostAuthRoutes = async (): Promise<void> => {
      if (!hud) return;
      if (config.initialAdminRoute) {
        if (authClient.getUser()?.role === 'admin') {
          hud.openAdminConsole('users');
        } else {
          if (typeof window !== 'undefined' && /\/admin\/?$/.test(window.location.pathname)) {
            const nextPath = window.location.pathname.replace(/\/admin\/?$/, '/') || '/';
            window.history.replaceState({}, '', `${nextPath}${window.location.search}${window.location.hash}`);
          }
          hud.showScoreToast('Administrator access required for /admin');
        }
      } else if (config.initialRoomCode && serverEnabled) {
        engine.setSessionMode('multiplayer');
        try {
          await hud.connectMultiplayerNow();
          engine.joinMultiplayerRoom(config.initialRoomCode, 'auto');
        } catch (err) {
          hud.openMultiplayerModal(config.initialRoomCode);
          hud.onMultiplayerError(
            err instanceof Error ? err.message : 'Could not join room automatically.',
          );
        }
      }
    };

    hud = new HudController(engine, {
      authClient,
      isServerEnabled: () => serverEnabled,
      onServerBaseUrlChange: (nextUrl) => {
        serverEnabled = nextUrl.length > 0 || Boolean(window.__FRC_SIM_SERVER__?.enabled);
      },
      onAuthenticated: (user) => {
        void (async () => {
          await applyUserScopeAndHydrateProfile(user);
          await handlePostAuthRoutes();
        })();
      },
      onSignedOut: () => {
        clearPendingPrefSave();
        engine.training.setUserScope(null);
        engine.ghostRecorder.setUserScope(null);
        engine.input.setUserScope(null);
        hud?.setSyncUsername(null);
        hud?.clearTeamLeaderboardCache();
        hud?.syncGamepadModalFromInput();
        hud?.refreshControlBindingHints();
        hud?.forceRefreshTrainingDrawer();
        if (authClient.isAuthEnabled()) {
          hud?.authModal.openLogin();
        }
      },
      onClearPersonalBests: () => {
        if (!canSyncProfile()) return;
        void authClient
          .clearTrainingPBs()
          .then(() => {
            hud?.refreshTeamLeaderboard();
          })
          .catch((err) => {
            console.warn('[sim3d] Failed to clear remote training PBs:', err);
          });
      },
    });
    activeHud = hud;

    // Expose thin deterministic observer/automation hook alongside normal keyboard & UI controls
    window.__FRC_SIM__ = {
      getState: () => engine.getSnapshot(),
      setSessionMode: (mode) => engine.setSessionMode(mode),
      openMultiplayerModal: (prefillCode) => hud?.openMultiplayerModal(prefillCode),
      openAdminConsole: (tab) => hud?.openAdminConsole(tab),
      connectMultiplayer: (guestName) =>
        hud ? hud.connectMultiplayerNow(guestName) : Promise.resolve(),
      createMultiplayerRoom: (name, side) => engine.createMultiplayerRoom(name, side),
      joinMultiplayerRoom: (code, side) => engine.joinMultiplayerRoom(code, side),
      switchMultiplayerSide: (side) => engine.switchMultiplayerSide(side),
      leaveMultiplayerRoom: () => engine.leaveMultiplayerRoom(),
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
      setNt4Url: (url) => {
        if (engine.getSessionMode() !== 'nt4') {
          engine.setSessionMode('nt4');
        }
        engine.nt4.setUrl(url);
      },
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
      openControlsModal: (open) => hud?.openControlsModal(open),
      getControlBindings: () => engine.input.getControlBindings(),
      setControlBindings: (partial) => engine.input.setControlBindings(partial),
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

    // Initialize Auth / Multi-User Gate when sim_server or static passcode is configured
    if (serverEnabled) {
      const requireFailClosedAuth =
        Boolean(window.__FRC_SIM_SERVER__?.authEnabled) ||
        Boolean(
          typeof import.meta !== 'undefined' &&
            import.meta.env &&
            String(import.meta.env.VITE_SIM_SERVER_URL || '').trim(),
        );
      try {
        const status = await authClient.fetchStatus();
        hud.renderAccountBar(status.user);
        if (status.authEnabled && status.needsSetup) {
          hud.authModal.openSetup();
        } else if (status.authEnabled && !status.user) {
          hud.authModal.openLogin();
        } else {
          await applyUserScopeAndHydrateProfile(status.user);
          await handlePostAuthRoutes();
        }
      } catch (err) {
        console.warn('[sim3d] Server status check failed:', err);
        if (requireFailClosedAuth) {
          hud.authModal.openLogin(
            '',
            'Unable to reach authentication server. Check network and sign in to continue.',
          );
        }
      }
    } else if (config.staticAccessHash && !isStaticPassUnlocked(config.staticAccessHash)) {
      hud.authModal.openStaticPasscode(config.staticAccessHash);
    }
  } catch (err) {
    disposeActiveInstances();
    const message = err instanceof Error ? err.message : String(err);
    setBootOverlayState('error', message);
  }
}

void bootstrap();
