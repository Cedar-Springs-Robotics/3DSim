import * as THREE from 'three';
import {
  AMP_SCORE_RANGE_M,
  BLUE_AMP_WPI,
  BLUE_SPEAKER_WPI,
  DEFAULT_ROBOT_HEADING_DEG,
  DEFAULT_ROBOT_X,
  DEFAULT_ROBOT_Y,
  INTAKE_RANGE_M,
  RED_AMP_WPI,
  RED_SPEAKER_WPI,
} from '../core/constants';
import {
  threeToWpi,
  threeYawRadToWpiHeadingDeg,
  wpiHeadingToThreeYawRad,
  wpiToThree,
  wrapAngleRad,
} from '../core/axisConverter';
import { InputManager, type ModalOverlayState } from '../core/inputManager';
import type { CustomAutonWaypoint } from '../core/customAuton';
import { LocalMatchEngine, type ScoringTargetId } from '../core/localMatchEngine';
import { LocalSwerveSim } from '../core/localSwerveSim';
import {
  MultiplayerClient,
  type MultiplayerShotFx,
  type PreferredSide,
} from '../core/multiplayerClient';
import { Nt4Client } from '../core/nt4Client';
import type {
  AllianceColor,
  AutonId,
  CameraId,
  ControlBindings,
  DriveCommand,
  DriveMode,
  GhostStateSnapshot,
  MatchStateSnapshot,
  MultiplayerClientStateSnapshot,
  MultiplayerRoomSnapshot,
  MultiplayerRoomSummary,
  MultiplayerSeatRole,
  RemoteRobotSnapshot,
  RobotTelemetry,
  SessionMode,
  SimMode,
  SimStateSnapshot,
  SpeedProfile,
} from '../core/types';
import { PhysicsWorld } from '../physics/physicsWorld';
import { buildArena, type ArenaAssets } from './arenaBuilder';
import { CadLoaderController } from './cadLoader';
import { CameraRigController } from './cameraRig';
import { buildRobot, type RobotVisualRig } from './robotBuilder';
import { ScoringVisuals } from './scoringVisuals';
import { GhostRecorder } from '../training/ghostRecorder';
import type { ScenarioId, ScenarioMetadata } from '../training/scenarios';
import {
  DEFAULT_DRILL_COUNTDOWN_SEC,
  TrainingManager,
  type TrainingStateSnapshot,
} from '../training/trainingManager';
import { TrainingVisuals } from '../training/trainingVisuals';

export interface SimEngineCallbacks {
  initialSessionMode?: SessionMode;
  onHudUpdate?: (snapshot: SimStateSnapshot) => void;
  onToggleTrainingDrawer?: () => void;
  onToggleMatchPanel?: () => void;
  onToggleBotConfig?: () => void;
  onToggleMultiplayerModal?: () => void;
  onToggleMiniMap?: () => void;
  onScoreToast?: (message: string) => void;
  onMultiplayerStateChange?: (state: MultiplayerClientStateSnapshot) => void;
  onMultiplayerRoomList?: (rooms: MultiplayerRoomSummary[]) => void;
  onMultiplayerError?: (code: string, message: string) => void;
  onMultiplayerAuthRevoked?: (reason: string) => void;
  onDrillComplete?: (snapshot: TrainingStateSnapshot) => void;
  onPreferencesChanged?: () => void;
  onControlBindingsChanged?: (bindings: ControlBindings) => void;
  onEscape?: () => void;
  getModalState?: () => ModalOverlayState;
}

interface RemoteRobotEntry {
  id: string;
  rig: RobotVisualRig;
  alliance: AllianceColor;
  slot: 1 | 2 | 3;
  displayName: string;
  hasGamePiece: boolean;
  targetThreeX: number;
  targetThreeZ: number;
  targetYawRad: number;
  curThreeX: number;
  curThreeZ: number;
  curYawRad: number;
  modules: RobotTelemetry['modules'];
}

const NOTE_RESPAWN_SEC = 12.0;

/**
 * Core 3D & Physics Simulation Engine orchestrating:
 * - Three.js WebGLRenderer + Arena (with 3D Speakers & Amps) + REV MAXSwerve Robot + CAD Loader + 8 Cameras
 * - Rapier3D Physics World (Visual-Only vs Physics-Interaction mode)
 * - Multi-Drive Modes (Swerve Field/Robot, Arcade, Tank) & 3 Speed Profiles
 * - 4 Autonomous Routines, Live Match Scoreboard & 3D Parabolic Shot Visuals
 * - Live WPILib NT4 v4.1 WebSocket Client with seamless Local MAXSwerve fallback
 */
export class SimEngine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly arena: ArenaAssets;
  public readonly robot: RobotVisualRig;
  public readonly cameraRig: CameraRigController;
  public readonly cadLoader: CadLoaderController;
  public readonly nt4: Nt4Client;
  public readonly multiplayer: MultiplayerClient;
  public readonly localSim: LocalSwerveSim;
  public readonly localMatch: LocalMatchEngine;
  public readonly physics: PhysicsWorld;
  public readonly input: InputManager;
  public readonly training: TrainingManager;
  public readonly trainingVisuals: TrainingVisuals;
  public readonly ghostRecorder: GhostRecorder;
  public readonly scoringVisuals: ScoringVisuals;

  private container: HTMLElement;
  private sessionMode: SessionMode = 'solo';
  private mode: SimMode = 'physics';
  private alliance: AllianceColor = 'blue';
  private latestTelemetry: RobotTelemetry;
  private latestMatchState: MatchStateSnapshot;
  private remoteRobots = new Map<string, RemoteRobotEntry>();
  private lastMpPoseSendMs = 0;
  private lastMpPieceSyncMs = 0;
  private mpSpectating = false;

  // Rendered robot pose (Three.js world space) & actual achieved speed
  private renderedX = 0;
  private renderedZ = 0;
  private renderedYawRad = 0;
  private renderedSpeedMps = 0;
  private unsubscribeNtStatus: (() => void) | null = null;

  // Brief NT4 reset grace window so stale in-flight telemetry never triggers phantom gates/penalties
  private ntResetGraceSec = 0;
  private ntResetTargetWpi: { x: number; y: number } | null = null;

  // Brief optimistic overrides so NT4 echo latency never flickers UI or test hooks
  private pendingDriveMode: { value: DriveMode; untilMs: number } | null = null;
  private pendingSpeedProfile: { value: SpeedProfile; untilMs: number } | null = null;
  private pendingAuton: { value: AutonId; untilMs: number } | null = null;

  // Scoring FX & event edge tracking (works identically in NT4 LIVE & LOCAL SIM)
  private lastObservedEventSeq = 0;
  private lastObservedSpeakerCount = 0;
  private lastObservedAmpCount = 0;
  private lastObservedHasPiece = false;
  private noteRespawnTimers = new Map<string, number>();

  // Loop & timing state
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private lastNtPublishMs = 0;
  private lastHudPushMs = 0;
  private fpsSamples: number[] = [];
  private currentFps = 60;
  private callbacks: SimEngineCallbacks;

  private boundResize: () => void;

  constructor(container: HTMLElement, callbacks: SimEngineCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.sessionMode = callbacks.initialSessionMode ?? 'solo';

    const preserveDrawingBuffer =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('capture') === '1';

    this.scene = new THREE.Scene();
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.container.appendChild(this.renderer.domElement);

    // Build Arena, Scoring Visuals & Robot
    this.arena = buildArena(this.scene);
    this.scoringVisuals = new ScoringVisuals(this.scene, this.arena);
    this.robot = buildRobot();
    this.scene.add(this.robot.root);

    // Cameras & CAD Loader
    this.cameraRig = new CameraRigController(this.renderer.domElement, this.robot);
    this.cadLoader = new CadLoaderController(
      this.robot.defaultChassisGroup,
      this.robot.customCadGroup,
    );

    // Telemetry & Simulation backends
    this.localSim = new LocalSwerveSim();
    this.localMatch = new LocalMatchEngine();
    this.latestTelemetry = this.localSim.getTelemetry();
    this.latestMatchState = this.localMatch.getState();
    this.nt4 = new Nt4Client();
    this.unsubscribeNtStatus = this.nt4.onStatusChange((connected) => {
      if (connected && this.sessionMode === 'nt4') {
        // Push local simulation preferences to NT4 immediately on reconnect
        this.nt4.publishMode(this.mode);
        this.nt4.publishDriveMode(this.input.getDriveMode());
        this.nt4.publishSpeedProfile(this.input.getSpeedProfile());
        this.nt4.publishAutonSelected(this.localMatch.getState().autonSelected);
      }
    });
    this.multiplayer = new MultiplayerClient({
      onConnectionChange: (connected, reason, closeCode) => {
        if (!connected) {
          this.clearRemoteRobots();
          this.setSpectating(false);
          this.robot.setNameplate(null);
          if (reason) {
            this.callbacks.onScoreToast?.(reason);
          }
          if (closeCode === 4001 || closeCode === 4003) {
            this.callbacks.onMultiplayerAuthRevoked?.(
              reason || 'Your session has expired. Please sign in again.',
            );
          }
        }
        this.callbacks.onMultiplayerStateChange?.(this.multiplayer.getClientState());
        this.pushHudNow();
      },
      onRoomList: (rooms) => {
        this.callbacks.onMultiplayerRoomList?.(rooms);
      },
      onRoomState: (snapshot, yourId) => {
        this.applyMultiplayerRoomSnapshot(snapshot, yourId);
      },
      onRoomLeft: (reason) => {
        this.clearRemoteRobots();
        this.setSpectating(false);
        this.robot.setNameplate(null);
        this.restoreAllConsumedNotes();
        if (reason) {
          this.callbacks.onScoreToast?.(reason);
        }
        this.callbacks.onMultiplayerStateChange?.(this.multiplayer.getClientState());
        this.pushHudNow();
      },
      onTeleport: (x, y, headingDeg, hasGamePiece) => {
        this.teleportLocalAndPhysicsPose(x, y, headingDeg);
        this.latestMatchState = { ...this.latestMatchState, hasGamePiece };
        this.robot.setCarryingNote(hasGamePiece);
        this.pushHudNow();
      },
      onShotFx: (shot) => {
        this.handleMultiplayerShotFx(shot);
      },
      onToast: (message) => {
        this.callbacks.onScoreToast?.(message);
      },
      onError: (code, message) => {
        this.callbacks.onMultiplayerError?.(code, message);
        this.callbacks.onScoreToast?.(message);
      },
    });
    this.physics = new PhysicsWorld();
    this.training = new TrainingManager();
    this.trainingVisuals = new TrainingVisuals(this.scene);
    this.ghostRecorder = new GhostRecorder();

    // Initialize visual pose at default WPILib spawn
    const startThree = wpiToThree(DEFAULT_ROBOT_X, DEFAULT_ROBOT_Y, 0);
    this.renderedX = startThree.x;
    this.renderedZ = startThree.z;
    this.renderedYawRad = wpiHeadingToThreeYawRad(DEFAULT_ROBOT_HEADING_DEG);
    this.applyRobotTransform(this.renderedX, this.renderedZ, this.renderedYawRad);

    // Keyboard & Gamepad manager
    this.input = new InputManager({
      onSelectCamera: (cam) => this.setCamera(cam),
      onToggleMode: () => this.toggleMode(),
      onToggleFieldRelative: () => {
        this.setDriveMode(this.input.getDriveMode());
        this.callbacks.onPreferencesChanged?.();
      },
      onCycleDriveMode: () => {
        this.cycleDriveMode();
      },
      onToggleMatchPanel: () => {
        this.callbacks.onToggleMatchPanel?.();
      },
      onToggleBotConfig: () => {
        this.callbacks.onToggleBotConfig?.();
      },
      onToggleMultiplayerModal: () => {
        this.callbacks.onToggleMultiplayerModal?.();
      },
      onIntake: () => this.triggerIntake(),
      onShootSpeaker: () => this.triggerShootSpeaker(),
      onScoreAmp: () => this.triggerScoreAmp(),
      onSmartAction: () => this.triggerSmartAction(),
      onReset: () => {
        if (this.training.getActiveId() !== 'free') {
          this.restartScenario();
        } else {
          this.resetAll();
        }
      },
      onToggleTrainingDrawer: () => this.callbacks.onToggleTrainingDrawer?.(),
      onToggleMiniMap: () => this.callbacks.onToggleMiniMap?.(),
      onRestartScenario: () => {
        if (this.training.getActiveId() !== 'free') {
          this.restartScenario();
        }
      },
      onPreferencesChanged: () => this.callbacks.onPreferencesChanged?.(),
      onControlBindingsChanged: (bindings) => this.callbacks.onControlBindingsChanged?.(bindings),
      onGamepadConnectionChange: (connected, padId) => {
        const shortName = padId.replace(/\s*\(.*?\)\s*/g, ' ').trim().slice(0, 28) || 'Controller';
        this.callbacks.onScoreToast?.(
          connected ? `CONTROLLER CONNECTED: ${shortName}` : `CONTROLLER DISCONNECTED`,
        );
      },
      onEscape: () => this.callbacks.onEscape?.(),
      getModalState: () => this.callbacks.getModalState?.() ?? 'none',
    });

    this.boundResize = this.handleResize.bind(this);
  }

  public async start(): Promise<void> {
    this.handleResize();
    window.addEventListener('resize', this.boundResize);
    this.input.attach();

    await this.physics.init(this.renderedX, this.renderedZ, this.renderedYawRad);
    this.physics.setMode(this.mode, {
      x: this.renderedX,
      y: 0,
      z: this.renderedZ,
      yawRad: this.renderedYawRad,
    });

    if (this.sessionMode === 'nt4') {
      this.nt4.start();
    }
    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
  }

  public dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.boundResize);
    this.input.detach();
    this.unsubscribeNtStatus?.();
    this.unsubscribeNtStatus = null;
    this.nt4.dispose();
    this.multiplayer.disconnect();
    this.clearRemoteRobots();
    this.cadLoader.dispose();
    this.trainingVisuals.dispose();
    this.scoringVisuals.dispose();
    this.robot.dispose();
    this.arena.dispose();
    this.physics.dispose();
    this.cameraRig.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---- Session Mode & 3v3 Multiplayer Orchestration ----

  public getSessionMode(): SessionMode {
    return this.sessionMode;
  }

  public isInMultiplayerRoom(): boolean {
    return this.sessionMode === 'multiplayer' && this.multiplayer.getClientState().inRoom;
  }

  public setSessionMode(nextMode: SessionMode): void {
    if (this.sessionMode === nextMode) return;
    const prev = this.sessionMode;
    this.sessionMode = nextMode;

    if (prev === 'nt4') {
      this.nt4.stop();
    }
    if (prev === 'multiplayer') {
      if (this.multiplayer.getClientState().inRoom) {
        this.multiplayer.leaveRoom();
      }
      this.clearRemoteRobots();
      this.setSpectating(false);
      this.robot.setNameplate(null);
      this.restoreAllConsumedNotes();
      this.localMatch.resetMatch();
      this.latestMatchState = this.localMatch.getState();
    }

    if (nextMode === 'nt4') {
      this.nt4.start();
    } else if (nextMode === 'multiplayer') {
      if (this.training.getActiveId() !== 'free') {
        this.stopScenario();
      }
      this.localMatch.resetMatch();
      this.latestMatchState = this.localMatch.getState();
    } else {
      // solo isolated session
      this.nt4.stop();
      this.clearRemoteRobots();
      this.setSpectating(false);
      this.robot.setNameplate(null);
    }

    this.callbacks.onMultiplayerStateChange?.(this.multiplayer.getClientState());
    this.pushHudNow();
  }

  public async connectMultiplayer(
    httpBaseUrl: string,
    token?: string | null,
    guestName?: string,
  ): Promise<void> {
    if (this.sessionMode !== 'multiplayer') {
      this.setSessionMode('multiplayer');
    }
    await this.multiplayer.connect(httpBaseUrl, token, guestName);
    this.callbacks.onMultiplayerStateChange?.(this.multiplayer.getClientState());
    this.pushHudNow();
  }

  public disconnectMultiplayer(): void {
    this.multiplayer.disconnect();
    this.clearRemoteRobots();
    this.setSpectating(false);
    this.robot.setNameplate(null);
    this.callbacks.onMultiplayerStateChange?.(this.multiplayer.getClientState());
    this.pushHudNow();
  }

  public createMultiplayerRoom(name?: string, preferredSide: PreferredSide = 'blue'): void {
    if (this.training.getActiveId() !== 'free') {
      this.stopScenario();
    }
    this.multiplayer.createRoom(name, preferredSide);
  }

  public joinMultiplayerRoom(code: string, preferredSide: PreferredSide = 'auto'): void {
    if (this.training.getActiveId() !== 'free') {
      this.stopScenario();
    }
    this.multiplayer.joinRoom(code, preferredSide);
  }

  public switchMultiplayerSide(side: MultiplayerSeatRole): void {
    this.multiplayer.switchSide(side);
  }

  public leaveMultiplayerRoom(): void {
    this.multiplayer.leaveRoom();
    this.clearRemoteRobots();
    this.setSpectating(false);
    this.robot.setNameplate(null);
    this.restoreAllConsumedNotes();
    this.localMatch.resetMatch();
    this.latestMatchState = this.localMatch.getState();
    this.callbacks.onMultiplayerStateChange?.(this.multiplayer.getClientState());
    this.pushHudNow();
  }

  private setSpectating(spectating: boolean): void {
    if (this.mpSpectating === spectating) return;
    this.mpSpectating = spectating;
    this.robot.root.visible = !spectating;
    if (spectating) {
      this.physics.setMode('visual');
      if (this.cameraRig.getActiveCamera() === 'robot') {
        this.cameraRig.setCamera('overhead');
      }
    } else {
      this.physics.setMode(this.mode, {
        x: this.renderedX,
        y: 0,
        z: this.renderedZ,
        yawRad: this.renderedYawRad,
      });
    }
  }

  private clearRemoteRobots(): void {
    for (const entry of this.remoteRobots.values()) {
      entry.rig.dispose();
    }
    this.remoteRobots.clear();
    this.physics.clearRemoteRobots();
  }

  private applyMultiplayerRoomSnapshot(snapshot: MultiplayerRoomSnapshot, yourId: string): void {
    const prevEventSeq = this.latestMatchState.lastEventSeq;
    const prevPhase = this.latestMatchState.phase;
    const me = snapshot.players.find((p) => p.id === yourId);
    if (me) {
      const isSpec = me.role === 'spectator';
      this.setSpectating(isSpec);
      if (me.role === 'blue' || me.role === 'red') {
        if (this.alliance !== me.role) {
          this.alliance = me.role;
          this.localMatch.setAlliance(me.role);
          this.robot.setAllianceColor(me.role);
        }
        const tag = `${me.role === 'blue' ? 'B' : 'R'}${me.slot ?? 1} · ${me.displayName}`;
        this.robot.setNameplate(tag, me.role);
      } else {
        this.robot.setNameplate(null);
      }

      // Sync our match scoreboard snapshot from authoritative room match
      const mySideScore = me.role === 'red' ? snapshot.match.red : snapshot.match.blue;
      this.latestMatchState = {
        ...this.latestMatchState,
        phase: snapshot.match.phase,
        timeRemaining: snapshot.match.timeRemaining,
        hasGamePiece: me.hasGamePiece,
        totalScore: mySideScore.total,
        autoScore: mySideScore.auto,
        teleopScore: mySideScore.teleop,
        speakerCount: mySideScore.speakerCount,
        ampCount: mySideScore.ampCount,
        leaveBonus: mySideScore.leaveCount > 0,
        lastEvent: snapshot.match.lastEvent,
        lastEventSeq: snapshot.match.lastEventSeq,
      };
      this.robot.setCarryingNote(me.hasGamePiece);
    }

    // Reconcile remote seated robots (other players in the room, up to 5 remote bots in 3v3)
    const activeRemoteIds = new Set<string>();
    for (const p of snapshot.players) {
      if (p.id === yourId || p.role === 'spectator' || p.slot === null) continue;
      activeRemoteIds.add(p.id);
      const three = wpiToThree(p.x, p.y, 0);
      const yaw = wpiHeadingToThreeYawRad(p.headingDeg);
      const label = `${p.role === 'blue' ? 'B' : 'R'}${p.slot} · ${p.displayName}`;

      let entry = this.remoteRobots.get(p.id);
      if (!entry) {
        const rig = buildRobot();
        rig.setAllianceColor(p.role);
        rig.setNameplate(label, p.role);
        rig.setCarryingNote(p.hasGamePiece);
        rig.root.position.set(three.x, 0, three.z);
        rig.root.rotation.set(0, yaw, 0);
        this.scene.add(rig.root);

        entry = {
          id: p.id,
          rig,
          alliance: p.role,
          slot: p.slot,
          displayName: p.displayName,
          hasGamePiece: p.hasGamePiece,
          targetThreeX: three.x,
          targetThreeZ: three.z,
          targetYawRad: yaw,
          curThreeX: three.x,
          curThreeZ: three.z,
          curYawRad: yaw,
          modules: p.modules,
        };
        this.remoteRobots.set(p.id, entry);
      } else {
        if (entry.alliance !== p.role) {
          entry.alliance = p.role;
          entry.rig.setAllianceColor(p.role);
        }
        entry.slot = p.slot;
        entry.displayName = p.displayName;
        entry.rig.setNameplate(label, p.role);
        entry.hasGamePiece = p.hasGamePiece;
        entry.rig.setCarryingNote(p.hasGamePiece);
        entry.targetThreeX = three.x;
        entry.targetThreeZ = three.z;
        entry.targetYawRad = yaw;
        entry.modules = p.modules;
      }
    }

    for (const [id, entry] of this.remoteRobots.entries()) {
      if (!activeRemoteIds.has(id)) {
        entry.rig.dispose();
        this.remoteRobots.delete(id);
      }
    }

    // Reconcile server-authoritative field game pieces (consumption, respawn, pushed coords)
    if (this.physics.isReady()) {
      const localPose = this.getActiveWpiPose();
      for (const piece of snapshot.pieces) {
        const currentlyActive = this.physics.isGamePieceActive(piece.id);
        if (!piece.active && currentlyActive) {
          this.physics.hideGamePiece(piece.id);
          const mesh = this.arena.gamePieceMeshes.get(piece.id);
          if (mesh) mesh.visible = false;
        } else if (piece.active && !currentlyActive) {
          this.physics.restoreGamePiece(piece.id);
          this.physics.syncGamePiecePose(piece.id, piece.x, piece.y, piece.yawRad);
        } else if (piece.active) {
          // Only pull server piece position if our robot isn't actively touching/pushing it
          const distToMe = Math.hypot(piece.x - localPose.x, piece.y - localPose.y);
          if (this.mpSpectating || distToMe > 1.1) {
            this.physics.syncGamePiecePose(piece.id, piece.x, piece.y, piece.yawRad);
          }
        }
      }
    }

    this.callbacks.onMultiplayerStateChange?.(this.multiplayer.getClientState());
    if (snapshot.match.lastEventSeq !== prevEventSeq || snapshot.match.phase !== prevPhase) {
      this.pushHudNow();
    }
  }

  private handleMultiplayerShotFx(shot: MultiplayerShotFx): void {
    const myId = this.multiplayer.getYourId();
    if (shot.playerId === myId) {
      this.scoringVisuals.launchShot(this.robot.getNoteLaunchWorldPos(), shot.target);
      return;
    }
    const remote = this.remoteRobots.get(shot.playerId);
    if (remote) {
      this.scoringVisuals.launchShot(remote.rig.getNoteLaunchWorldPos(), shot.target);
      return;
    }
    const fallbackPos = wpiToThree(shot.fromX, shot.fromY, 0.38);
    this.scoringVisuals.launchShot(
      new THREE.Vector3(fallbackPos.x, fallbackPos.y, fallbackPos.z),
      shot.target,
    );
  }

  private stepRemoteRobotsVisualsAndPhysics(dtSec: number): void {
    if (this.remoteRobots.size === 0) return;
    const lerpAlpha = 1 - Math.exp(-dtSec * 16);
    const physicsUpdates: Array<{ id: string; wpiX: number; wpiY: number; headingDeg: number }> = [];

    for (const entry of this.remoteRobots.values()) {
      const jump = Math.hypot(
        entry.targetThreeX - entry.curThreeX,
        entry.targetThreeZ - entry.curThreeZ,
      );
      if (jump > 2.2) {
        entry.curThreeX = entry.targetThreeX;
        entry.curThreeZ = entry.targetThreeZ;
        entry.curYawRad = entry.targetYawRad;
      } else {
        entry.curThreeX += (entry.targetThreeX - entry.curThreeX) * lerpAlpha;
        entry.curThreeZ += (entry.targetThreeZ - entry.curThreeZ) * lerpAlpha;
        const yawErr = wrapAngleRad(entry.targetYawRad - entry.curYawRad);
        entry.curYawRad = wrapAngleRad(entry.curYawRad + yawErr * lerpAlpha);
      }

      entry.rig.root.position.set(entry.curThreeX, 0, entry.curThreeZ);
      entry.rig.root.rotation.set(0, entry.curYawRad, 0);
      entry.rig.updateModules(entry.modules, dtSec);

      const wpi = threeToWpi(entry.curThreeX, 0, entry.curThreeZ);
      physicsUpdates.push({
        id: entry.id,
        wpiX: wpi.x,
        wpiY: wpi.y,
        headingDeg: threeYawRadToWpiHeadingDeg(entry.curYawRad),
      });
    }

    this.physics.syncRemoteRobots(physicsUpdates);
  }

  private handleResize(): void {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);
    this.cameraRig.resize(width, height);
  }

  public isCameraLocked(): boolean {
    return this.training.getActiveId() !== 'free';
  }

  public setCamera(id: CameraId): void {
    if (this.isCameraLocked() && id !== this.cameraRig.getActiveCamera()) {
      this.callbacks.onScoreToast?.('CAMERA LOCKED TO DRIVER STATION DURING DRILL');
      return;
    }
    this.cameraRig.setCamera(id);
    this.pushHudNow();
  }

  public focusRobot(offsetX?: number, offsetY?: number, offsetZ?: number): void {
    if (this.isCameraLocked()) return;
    this.cameraRig.focusOnRobot(offsetX, offsetY, offsetZ);
    this.pushHudNow();
  }

  public getMode(): SimMode {
    return this.mode;
  }

  public setMode(mode: SimMode): void {
    if (this.mode === mode) return;
    const prevMode = this.mode;
    this.mode = mode;
    this.localSim.setMode(mode);

    // Sync physics-blocked pose back to localSim when toggling Physics -> Visual so robot never wall-teleports!
    if (prevMode === 'physics' && mode === 'visual' && !this.nt4.hasLiveTelemetry()) {
      const wpi = threeToWpi(this.renderedX, 0, this.renderedZ);
      const headingDeg = threeYawRadToWpiHeadingDeg(this.renderedYawRad);
      this.localSim.syncPose(wpi.x, wpi.y, headingDeg);
      this.latestTelemetry = this.localSim.getTelemetry();
    }

    if (!this.mpSpectating) {
      this.physics.setMode(mode, {
        x: this.renderedX,
        y: 0,
        z: this.renderedZ,
        yawRad: this.renderedYawRad,
      });
    }
    if (this.sessionMode === 'nt4') {
      this.nt4.publishMode(mode);
    }
    this.pushHudNow();
  }

  public toggleMode(): void {
    this.setMode(this.mode === 'visual' ? 'physics' : 'visual');
  }

  public setAlliance(alliance: AllianceColor): void {
    if (this.isInMultiplayerRoom()) {
      this.multiplayer.switchSide(alliance);
      return;
    }
    const changed = this.alliance !== alliance;
    this.alliance = alliance;
    this.localMatch.setAlliance(alliance);
    this.robot.setAllianceColor(alliance);
    if (changed) {
      this.callbacks.onPreferencesChanged?.();
    }
    this.pushHudNow();
  }

  public toggleAlliance(): void {
    this.setAlliance(this.alliance === 'blue' ? 'red' : 'blue');
  }

  public setFieldRelative(enabled: boolean): void {
    this.setDriveMode(enabled ? 'swerve-field' : 'swerve-robot');
  }

  public toggleFieldRelative(): boolean {
    if (!this.input.isSwerveMode()) return false;
    this.setFieldRelative(!this.input.isFieldRelative());
    return true;
  }

  public setDriveMode(mode: DriveMode): void {
    const changed = this.input.getDriveMode() !== mode;
    this.input.setDriveMode(mode);
    this.localSim.setDriveMode(mode);
    this.localMatch.setDriveMode(mode);
    this.latestMatchState = { ...this.latestMatchState, driveMode: mode };
    this.pendingDriveMode = { value: mode, untilMs: performance.now() + 300 };
    if (this.sessionMode === 'nt4') {
      this.nt4.publishDriveMode(mode);
    }
    if (changed) {
      this.callbacks.onPreferencesChanged?.();
    }
    this.pushHudNow();
  }

  public cycleDriveMode(): DriveMode {
    const next = this.input.cycleDriveMode();
    this.setDriveMode(next);
    this.callbacks.onPreferencesChanged?.();
    return next;
  }

  public setSpeedProfile(profile: SpeedProfile): void {
    const changed = this.input.getSpeedProfile() !== profile;
    this.input.setSpeedProfile(profile);
    this.localSim.setSpeedProfile(profile);
    this.localMatch.setSpeedProfile(profile);
    this.latestMatchState = { ...this.latestMatchState, speedProfile: profile };
    this.pendingSpeedProfile = { value: profile, untilMs: performance.now() + 300 };
    if (this.sessionMode === 'nt4') {
      this.nt4.publishSpeedProfile(profile);
    }
    if (changed) {
      this.callbacks.onPreferencesChanged?.();
    }
    this.pushHudNow();
  }

  public selectAuton(id: AutonId): void {
    this.localMatch.selectAuton(id);
    this.latestMatchState = { ...this.latestMatchState, autonSelected: id };
    this.pendingAuton = { value: id, untilMs: performance.now() + 300 };
    if (this.sessionMode === 'nt4') {
      this.nt4.publishAutonSelected(id);
    }
    this.pushHudNow();
  }

  public runAuton(): void {
    if (this.isInMultiplayerRoom()) {
      this.callbacks.onScoreToast?.('Leave Multiplayer room to run solo autonomous routines');
      return;
    }
    if (this.training.getActiveId() !== 'free') {
      this.stopScenario();
    }
    this.input.clearAllOverrides();
    this.restoreAllConsumedNotes();
    this.scoringVisuals.clear();

    const selected = this.localMatch.getState().autonSelected;
    if (this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry()) {
      const startPose = this.localMatch.getAutonStartPose(selected);
      this.nt4.publishAutonSelected(selected);
      this.nt4.publishMatchCommand('start-auton');
      this.ntResetGraceSec = 0.25;
      this.ntResetTargetWpi = { x: startPose.x, y: startPose.y };
      this.teleportLocalAndPhysicsPose(startPose.x, startPose.y, startPose.headingDeg);
      // Optimistically update phase for immediate UI feedback
      this.latestMatchState = {
        ...this.latestMatchState,
        phase: 'AUTON',
        autonSelected: selected,
      };
    } else {
      const startPose = this.localMatch.startAuton(false);
      this.resetRobotPoseOnly(startPose.x, startPose.y, startPose.headingDeg);
      this.latestMatchState = this.localMatch.getState();
      this.robot.setCarryingNote(this.latestMatchState.hasGamePiece);
      this.syncObservedCounters(this.latestMatchState);
    }
    this.pushHudNow();
  }

  public runCustomAuton(waypoints: ReadonlyArray<CustomAutonWaypoint>, preload = true): void {
    if (this.isInMultiplayerRoom()) {
      this.callbacks.onScoreToast?.('Leave Multiplayer room to run Custom Autonomous');
      return;
    }
    if (this.training.getActiveId() !== 'free') {
      this.stopScenario();
    }
    this.input.clearAllOverrides();
    this.restoreAllConsumedNotes();
    this.scoringVisuals.clear();

    const startPose = this.localMatch.startCustomAuton(waypoints, preload);
    if (this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry()) {
      this.nt4.publishMatchCommand('standby');
      this.ntResetGraceSec = 0.25;
      this.ntResetTargetWpi = { x: startPose.x, y: startPose.y };
      if (preload) {
        this.nt4.publishScoringCommand('preload');
      }
    }
    this.resetRobotPoseOnly(startPose.x, startPose.y, startPose.headingDeg);
    this.latestMatchState = this.localMatch.getState();
    this.robot.setCarryingNote(this.latestMatchState.hasGamePiece);
    this.syncObservedCounters(this.latestMatchState);
    this.pushHudNow();
  }

  public startMatch(): void {
    if (this.isInMultiplayerRoom()) {
      this.input.clearAllOverrides();
      this.scoringVisuals.clear();
      this.multiplayer.sendMatchCommand('start-match');
      this.pushHudNow();
      return;
    }
    if (this.training.getActiveId() !== 'free') {
      this.stopScenario();
    }
    this.input.clearAllOverrides();
    this.restoreAllConsumedNotes();
    this.scoringVisuals.clear();

    const selected = this.localMatch.getState().autonSelected;
    if (this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry()) {
      const startPose = this.localMatch.getAutonStartPose(selected);
      this.nt4.publishAutonSelected(selected);
      this.nt4.publishMatchCommand('start-match');
      this.ntResetGraceSec = 0.25;
      this.ntResetTargetWpi = { x: startPose.x, y: startPose.y };
      this.teleportLocalAndPhysicsPose(startPose.x, startPose.y, startPose.headingDeg);
      this.latestMatchState = {
        ...this.latestMatchState,
        phase: 'AUTON',
        autonSelected: selected,
      };
    } else {
      const startPose = this.localMatch.startMatch();
      this.resetRobotPoseOnly(startPose.x, startPose.y, startPose.headingDeg);
      this.latestMatchState = this.localMatch.getState();
      this.robot.setCarryingNote(this.latestMatchState.hasGamePiece);
      this.syncObservedCounters(this.latestMatchState);
    }
    this.pushHudNow();
  }

  public startTeleop(): void {
    if (this.isInMultiplayerRoom()) {
      this.multiplayer.sendMatchCommand('start-teleop');
      this.pushHudNow();
      return;
    }
    if (this.training.getActiveId() !== 'free') {
      this.stopScenario();
    }
    if (this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry()) {
      this.nt4.publishMatchCommand('start-teleop');
      this.latestMatchState = {
        ...this.latestMatchState,
        phase: 'TELEOP',
      };
    } else {
      this.localMatch.startTeleop();
      this.latestMatchState = this.localMatch.getState();
    }
    this.pushHudNow();
  }

  public resetMatch(): void {
    if (this.isInMultiplayerRoom()) {
      this.input.clearAllOverrides();
      this.scoringVisuals.clear();
      this.multiplayer.sendMatchCommand('reset');
      this.pushHudNow();
      return;
    }
    this.input.clearAllOverrides();
    this.scoringVisuals.clear();
    this.restoreAllConsumedNotes();
    this.localMatch.resetMatch();

    if (this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry()) {
      this.nt4.publishMatchCommand('reset');
      this.latestMatchState = this.localMatch.getState();
    } else {
      this.resetRobotPoseOnly(DEFAULT_ROBOT_X, DEFAULT_ROBOT_Y, DEFAULT_ROBOT_HEADING_DEG);
      this.latestMatchState = this.localMatch.getState();
    }
    this.robot.setCarryingNote(false);
    this.syncObservedCounters(this.latestMatchState);
    this.pushHudNow();
  }

  public preloadNote(): void {
    if (this.isInMultiplayerRoom()) {
      this.multiplayer.sendPreload();
      this.pushHudNow();
      return;
    }
    if (this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry()) {
      this.nt4.publishScoringCommand('preload');
      this.latestMatchState = { ...this.latestMatchState, hasGamePiece: true };
      this.robot.setCarryingNote(true);
    } else {
      this.localMatch.preload();
      this.latestMatchState = this.localMatch.getState();
      this.robot.setCarryingNote(this.latestMatchState.hasGamePiece);
      this.callbacks.onScoreToast?.('NOTE PRELOADED');
    }
    this.pushHudNow();
  }

  private getActiveWpiPose(): { x: number; y: number; headingDeg: number } {
    if (this.mode === 'physics') {
      const p = threeToWpi(this.renderedX, 0, this.renderedZ);
      return {
        x: p.x,
        y: p.y,
        headingDeg: threeYawRadToWpiHeadingDeg(this.renderedYawRad),
      };
    }
    return {
      x: this.latestTelemetry.x,
      y: this.latestTelemetry.y,
      headingDeg: this.latestTelemetry.headingDeg,
    };
  }

  private findNearestFieldNote(
    robotX: number,
    robotY: number,
    maxDistM: number,
  ): string | null {
    if (!this.physics.isReady()) return null;
    let bestId: string | null = null;
    let bestDist = maxDistM;
    for (const p of this.physics.getGamePieceSnapshots()) {
      if (p.kind !== 'note') continue;
      if (!this.physics.isGamePieceActive(p.id)) continue;
      const d = Math.hypot(p.wpiPosition.x - robotX, p.wpiPosition.y - robotY);
      if (d <= bestDist) {
        bestDist = d;
        bestId = p.id;
      }
    }
    return bestId;
  }

  private consumeFieldNote(id: string): void {
    this.physics.hideGamePiece(id);
    const mesh = this.arena.gamePieceMeshes.get(id);
    if (mesh) mesh.visible = false;
    this.noteRespawnTimers.set(id, NOTE_RESPAWN_SEC);
  }

  private restoreAllConsumedNotes(): void {
    this.noteRespawnTimers.clear();
    this.physics.resetGamePieces();
    const showDefault = this.training.getActiveId() === 'free';
    for (const mesh of this.arena.gamePieceMeshes.values()) {
      mesh.visible = showDefault;
    }
    if (showDefault) {
      this.syncGamePieceMeshes();
    }
  }

  public triggerIntake(): boolean {
    if (this.isInMultiplayerRoom()) {
      if (this.mpSpectating) return false;
      this.multiplayer.sendIntake();
      return true;
    }
    if (this.latestMatchState.hasGamePiece) {
      return false;
    }
    const pose = this.getActiveWpiPose();
    const nearestId = this.findNearestFieldNote(pose.x, pose.y, INTAKE_RANGE_M);
    const found = nearestId !== null;

    if (nearestId) {
      this.consumeFieldNote(nearestId);
    }

    if (this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry()) {
      if (found) {
        this.nt4.publishScoringCommand('intake');
        this.latestMatchState = { ...this.latestMatchState, hasGamePiece: true };
        this.robot.setCarryingNote(true);
      } else {
        this.callbacks.onScoreToast?.('NO NOTE WITHIN 1.2m');
      }
      this.pushHudNow();
      return found;
    }

    const res = this.localMatch.intake(found);
    this.latestMatchState = this.localMatch.getState();
    this.robot.setCarryingNote(this.latestMatchState.hasGamePiece);
    if (res.event) {
      this.callbacks.onScoreToast?.(res.event);
      this.lastObservedEventSeq = this.latestMatchState.lastEventSeq;
    }
    this.pushHudNow();
    return res.success;
  }

  public triggerShootSpeaker(): boolean {
    if (this.isInMultiplayerRoom()) {
      if (this.mpSpectating) return false;
      this.multiplayer.sendShootSpeaker();
      return true;
    }
    const pose = this.getActiveWpiPose();

    if (this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry()) {
      this.nt4.publishScoringCommand('shoot-speaker');
      this.pushHudNow();
      return true;
    }

    const res = this.localMatch.shootSpeaker(pose.x, pose.y);
    this.latestMatchState = this.localMatch.getState();
    this.robot.setCarryingNote(this.latestMatchState.hasGamePiece);
    if (res.success && res.target) {
      this.scoringVisuals.launchShot(this.robot.getNoteLaunchWorldPos(), res.target);
    }
    if (res.event) {
      this.callbacks.onScoreToast?.(res.event);
      this.lastObservedEventSeq = this.latestMatchState.lastEventSeq;
    }
    this.syncObservedCounters(this.latestMatchState);
    this.pushHudNow();
    return res.success;
  }

  public triggerScoreAmp(): boolean {
    if (this.isInMultiplayerRoom()) {
      if (this.mpSpectating) return false;
      this.multiplayer.sendScoreAmp();
      return true;
    }
    const pose = this.getActiveWpiPose();

    if (this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry()) {
      this.nt4.publishScoringCommand('score-amp');
      this.pushHudNow();
      return true;
    }

    const res = this.localMatch.scoreAmp(pose.x, pose.y);
    this.latestMatchState = this.localMatch.getState();
    this.robot.setCarryingNote(this.latestMatchState.hasGamePiece);
    if (res.success && res.target) {
      this.scoringVisuals.launchShot(this.robot.getNoteLaunchWorldPos(), res.target);
    }
    if (res.event) {
      this.callbacks.onScoreToast?.(res.event);
      this.lastObservedEventSeq = this.latestMatchState.lastEventSeq;
    }
    this.syncObservedCounters(this.latestMatchState);
    this.pushHudNow();
    return res.success;
  }

  public triggerSmartAction(): boolean {
    if (!this.latestMatchState.hasGamePiece) {
      return this.triggerIntake();
    }
    const pose = this.getActiveWpiPose();
    const distBlueAmp = Math.hypot(pose.x - BLUE_AMP_WPI.x, pose.y - BLUE_AMP_WPI.y);
    const distRedAmp = Math.hypot(pose.x - RED_AMP_WPI.x, pose.y - RED_AMP_WPI.y);
    if (Math.min(distBlueAmp, distRedAmp) <= AMP_SCORE_RANGE_M) {
      return this.triggerScoreAmp();
    }
    return this.triggerShootSpeaker();
  }

  public getMatchState(): MatchStateSnapshot {
    return this.latestMatchState;
  }

  private syncObservedCounters(state: MatchStateSnapshot): void {
    this.lastObservedSpeakerCount = state.speakerCount;
    this.lastObservedAmpCount = state.ampCount;
    this.lastObservedHasPiece = state.hasGamePiece;
    this.lastObservedEventSeq = state.lastEventSeq;
  }

  private pickSpeakerTarget(robotX: number, robotY: number): ScoringTargetId {
    const dBlue = Math.hypot(robotX - BLUE_SPEAKER_WPI.x, robotY - BLUE_SPEAKER_WPI.y);
    const dRed = Math.hypot(robotX - RED_SPEAKER_WPI.x, robotY - RED_SPEAKER_WPI.y);
    return dBlue <= dRed ? 'blue-speaker' : 'red-speaker';
  }

  private pickAmpTarget(robotX: number, robotY: number): ScoringTargetId {
    const dBlue = Math.hypot(robotX - BLUE_AMP_WPI.x, robotY - BLUE_AMP_WPI.y);
    const dRed = Math.hypot(robotX - RED_AMP_WPI.x, robotY - RED_AMP_WPI.y);
    return dBlue <= dRed ? 'blue-amp' : 'red-amp';
  }

  public listScenarios(): ScenarioMetadata[] {
    return this.training.listScenarios();
  }

  public getScenarioState(): TrainingStateSnapshot {
    return this.training.getState();
  }

  public getGhostState(): GhostStateSnapshot {
    return this.ghostRecorder.getState();
  }

  public startScenario(
    id: ScenarioId | string,
    countdownSec = DEFAULT_DRILL_COUNTDOWN_SEC,
  ): TrainingStateSnapshot {
    if (id === 'free') {
      this.stopScenario();
      return this.training.getState();
    }

    // Strict mutual exclusion: leave Multiplayer room & stop/reset any active Match or Auton
    // so neither Multiplayer nor Auton can ever hijack a Training Drill!
    if (this.sessionMode === 'multiplayer') {
      this.setSessionMode('solo');
    }
    this.input.clearAllOverrides();
    this.scoringVisuals.clear();
    this.localMatch.resetMatch();
    if (this.sessionMode === 'nt4' && (this.nt4.isConnected() || this.nt4.hasLiveTelemetry())) {
      this.nt4.publishMatchCommand('standby');
    }
    this.latestMatchState = this.localMatch.getState();
    this.robot.setCarryingNote(false);
    this.syncObservedCounters(this.latestMatchState);

    const def = this.training.startScenario(id as ScenarioId, countdownSec);
    if (!def) {
      this.stopScenario();
      return this.training.getState();
    }

    // Start PB Ghost recording & playback for this drill
    this.ghostRecorder.startDrill(def.id);

    // Build 3D props and configure clean arena physics for the drill
    this.trainingVisuals.buildForScenario(def);
    this.setDefaultGamePiecesVisible(false);

    const initialDefenders = this.training.getState().defenders;
    this.physics.setScenarioProps({
      cones: def.cones.map((c) => ({
        id: c.id,
        wpiX: c.wpiX,
        wpiY: c.wpiY,
        radiusM: c.radiusM,
      })),
      defenders: def.defenders.map((d, idx) => ({
        id: d.id,
        wpiX: initialDefenders[idx]?.wpiX ?? d.wpiX,
        wpiY: initialDefenders[idx]?.wpiY ?? (d.yMin + d.yMax) / 2,
        headingDeg: initialDefenders[idx]?.headingDeg ?? 90,
        halfExtentM: d.halfExtentM,
      })),
      targetPieces: def.targetPieces.map((p) => ({
        id: p.id,
        wpiX: p.wpiX,
        wpiY: p.wpiY,
        massKg: p.massKg,
      })),
    });

    // Configure recommended mode, field-relative setting, and camera POV
    this.setMode(def.recommendedMode);
    if (def.forceFieldRelative !== undefined) {
      this.setFieldRelative(def.forceFieldRelative);
    }
    this.cameraRig.setCamera(def.recommendedCamera);

    // Reset robot pose cleanly in both local sim and live NT4 backend
    this.resetRobotPoseOnly(def.startPose.wpiX, def.startPose.wpiY, def.startPose.headingDeg);
    if (this.nt4.hasLiveTelemetry()) {
      this.ntResetGraceSec = 0.25;
      this.ntResetTargetWpi = { x: def.startPose.wpiX, y: def.startPose.wpiY };
    }

    const state = this.training.getState();
    this.trainingVisuals.update(0, state, this.physics.getScenarioPieceTransforms());
    this.trainingVisuals.updateGhost(this.ghostRecorder.samplePlayback(0));
    this.pushHudNow();
    return state;
  }

  public stopScenario(): void {
    this.training.stopScenario();
    this.ghostRecorder.stop();
    this.trainingVisuals.clear();
    this.physics.clearScenarioProps();
    this.setDefaultGamePiecesVisible(true);
    this.ntResetGraceSec = 0;
    this.ntResetTargetWpi = null;
    this.pushHudNow();
  }

  public restartScenario(): TrainingStateSnapshot {
    const activeId = this.training.getActiveId();
    if (activeId === 'free') {
      return this.training.getState();
    }
    return this.startScenario(activeId);
  }

  private setDefaultGamePiecesVisible(visible: boolean): void {
    this.noteRespawnTimers.clear();
    this.physics.setDefaultPiecesActive(visible);
    for (const mesh of this.arena.gamePieceMeshes.values()) {
      mesh.visible = visible;
    }
    if (visible) {
      this.syncGamePieceMeshes();
    }
  }

  private teleportLocalAndPhysicsPose(wpiX: number, wpiY: number, headingDeg: number): void {
    this.localSim.reset(wpiX, wpiY, headingDeg);
    this.latestTelemetry = this.localSim.getTelemetry();

    const pos = wpiToThree(wpiX, wpiY, 0);
    const yaw = wpiHeadingToThreeYawRad(headingDeg);
    this.renderedX = pos.x;
    this.renderedZ = pos.z;
    this.renderedYawRad = yaw;
    this.physics.teleportRobot(pos.x, pos.z, yaw);
    this.applyRobotTransform(pos.x, pos.z, yaw);
  }

  private resetRobotPoseOnly(wpiX: number, wpiY: number, headingDeg: number): void {
    this.teleportLocalAndPhysicsPose(wpiX, wpiY, headingDeg);
    if (this.sessionMode === 'nt4') {
      this.nt4.publishReset(wpiX, wpiY, headingDeg);
    }
  }

  public resetAll(
    wpiX = DEFAULT_ROBOT_X,
    wpiY = DEFAULT_ROBOT_Y,
    headingDeg = DEFAULT_ROBOT_HEADING_DEG,
  ): void {
    if (this.isInMultiplayerRoom()) {
      this.scoringVisuals.clear();
      this.multiplayer.sendMatchCommand('reset');
      this.pushHudNow();
      return;
    }
    this.noteRespawnTimers.clear();
    this.scoringVisuals.clear();
    this.resetRobotPoseOnly(wpiX, wpiY, headingDeg);
    if (this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry()) {
      this.ntResetGraceSec = 0.25;
      this.ntResetTargetWpi = { x: wpiX, y: wpiY };
    }
    this.physics.resetGamePieces();
    const showDefault = this.training.getActiveId() === 'free';
    for (const mesh of this.arena.gamePieceMeshes.values()) {
      mesh.visible = showDefault;
    }
    if (showDefault) {
      this.syncGamePieceMeshes();
    }
    this.pushHudNow();
  }

  private applyRobotTransform(x: number, z: number, yawRad: number): void {
    this.robot.root.position.set(x, 0, z);
    this.robot.root.rotation.set(0, yawRad, 0);
  }

  private syncGamePieceMeshes(): void {
    if (!this.physics.isReady()) return;
    const isFree = this.training.getActiveId() === 'free';
    for (const tf of this.physics.getGamePieceTransforms()) {
      const mesh = this.arena.gamePieceMeshes.get(tf.id);
      if (!mesh) continue;
      const active = isFree && this.physics.isGamePieceActive(tf.id);
      mesh.visible = active;
      if (!active) continue;
      mesh.position.set(tf.position.x, tf.position.y, tf.position.z);
      mesh.quaternion.set(tf.quaternion.x, tf.quaternion.y, tf.quaternion.z, tf.quaternion.w);
    }
  }

  public getSnapshot(): SimStateSnapshot {
    const live = this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry();
    const mpState = this.multiplayer.getClientState();
    const renderedWpi = threeToWpi(this.renderedX, 0, this.renderedZ);
    const scenarioPieces = this.physics.isReady() ? this.physics.getScenarioPieceSnapshots() : [];
    const defaultPieces = this.physics.isReady() ? this.physics.getGamePieceSnapshots() : [];

    const remoteRobots: RemoteRobotSnapshot[] = Array.from(this.remoteRobots.values()).map((r) => {
      const wpi = threeToWpi(r.curThreeX, 0, r.curThreeZ);
      return {
        id: r.id,
        displayName: r.displayName,
        alliance: r.alliance,
        slot: r.slot,
        wpiX: wpi.x,
        wpiY: wpi.y,
        headingDeg: threeYawRadToWpiHeadingDeg(r.curYawRad),
        hasGamePiece: r.hasGamePiece,
      };
    });

    const source: SimStateSnapshot['connection']['source'] =
      this.sessionMode === 'multiplayer'
        ? 'MULTIPLAYER'
        : this.sessionMode === 'solo'
          ? 'SOLO SESSION'
          : live
            ? 'NT4 LIVE'
            : 'LOCAL SIM';

    return {
      sessionMode: this.sessionMode,
      connection: {
        connected:
          this.sessionMode === 'multiplayer'
            ? mpState.connected
            : this.sessionMode === 'nt4'
              ? this.nt4.isConnected()
              : false,
        source,
        url: this.nt4.getUrl(),
        telemetryHz:
          this.sessionMode === 'multiplayer'
            ? 25
            : live
              ? this.nt4.getTelemetryHz()
              : 50,
        heartbeat: this.latestTelemetry.heartbeat,
      },
      mode: this.mode,
      camera: this.cameraRig.getActiveCamera(),
      alliance: this.alliance,
      fieldRelative: this.input.isFieldRelative(),
      fps: this.currentFps,
      telemetry: this.latestTelemetry,
      renderedPose: {
        wpiX: renderedWpi.x,
        wpiY: renderedWpi.y,
        headingDeg: threeYawRadToWpiHeadingDeg(this.renderedYawRad),
        threeX: this.renderedX,
        threeY: 0,
        threeZ: this.renderedZ,
        threeYawRad: this.renderedYawRad,
        speedMps: this.renderedSpeedMps,
      },
      cad: this.cadLoader.getStatus(),
      gamePieces: scenarioPieces.length > 0 ? scenarioPieces : defaultPieces,
      remoteRobots,
      multiplayer: mpState,
      training: this.training.getState(),
      match: this.latestMatchState,
      ghost: this.ghostRecorder.getState(),
    };
  }

  private pushHudNow(): void {
    this.callbacks.onHudUpdate?.(this.getSnapshot());
  }

  private loop = (nowMs: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (nowMs - this.lastFrameMs) / 1000;
    const dtSec = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.lastFrameMs = nowMs;

    // Track rolling FPS
    if (rawDt > 0.0005 && rawDt < 0.5) {
      this.fpsSamples.push(1 / rawDt);
      if (this.fpsSamples.length > 30) this.fpsSamples.shift();
      const sum = this.fpsSamples.reduce((a, b) => a + b, 0);
      this.currentFps = Math.round(sum / this.fpsSamples.length);
    }

    // 1. Sample driver inputs (Keyboard / Touch / Gamepad / QA programmatic override)
    // Lock movement cleanly during the 3-2-1 Training Drill launch countdown to prevent false starts.
    const rawDriveCmd: DriveCommand = this.input.sampleDriveCommand();
    const trainingCountdownLocked = this.training.getState().status === 'countdown';
    const driveCmd: DriveCommand = trainingCountdownLocked
      ? {
          ...rawDriveCmd,
          vx: 0,
          vy: 0,
          omega: 0,
          throttle: 0,
          turn: 0,
          leftTrack: 0,
          rightTrack: 0,
        }
      : rawDriveCmd;

    // 2. Fuse telemetry & match state: NT4 LIVE (nt4 mode), Multiplayer Room, or isolated Solo/Local Sim
    const inMpRoom = this.isInMultiplayerRoom();
    const isLive = this.sessionMode === 'nt4' && this.nt4.hasLiveTelemetry();
    const isCustomAuton = !inMpRoom && this.localMatch.isCustomAutonActive();
    let commandToPublish: DriveCommand = driveCmd;

    if (inMpRoom) {
      // In Multiplayer room: local bot kinematics run smoothly locally (when seated);
      // match state & scoring are authoritative from the room server!
      if (!this.mpSpectating) {
        this.latestTelemetry = this.localSim.step(driveCmd, dtSec);
      }
    } else if (isLive && !isCustomAuton) {
      const liveTel = this.nt4.readTelemetry(this.latestTelemetry);
      if (this.ntResetGraceSec > 0 && this.ntResetTargetWpi) {
        const distToReset = Math.hypot(
          liveTel.x - this.ntResetTargetWpi.x,
          liveTel.y - this.ntResetTargetWpi.y,
        );
        if (distToReset < 0.6) {
          this.ntResetGraceSec = 0;
          this.ntResetTargetWpi = null;
          this.latestTelemetry = liveTel;
          this.localSim.syncFromTelemetry(this.latestTelemetry);
        } else {
          this.ntResetGraceSec = Math.max(0, this.ntResetGraceSec - dtSec);
        }
      } else {
        this.latestTelemetry = liveTel;
        this.localSim.syncFromTelemetry(this.latestTelemetry);
      }

      // Sync authoritative Match & Scoring state from NT4
      const ntMatch = this.nt4.readMatchState(this.latestMatchState);

      if (this.pendingDriveMode) {
        if (ntMatch.driveMode === this.pendingDriveMode.value || nowMs >= this.pendingDriveMode.untilMs) {
          this.pendingDriveMode = null;
        } else {
          ntMatch.driveMode = this.pendingDriveMode.value;
        }
      }
      if (this.pendingSpeedProfile) {
        if (
          ntMatch.speedProfile === this.pendingSpeedProfile.value ||
          nowMs >= this.pendingSpeedProfile.untilMs
        ) {
          this.pendingSpeedProfile = null;
        } else {
          ntMatch.speedProfile = this.pendingSpeedProfile.value;
        }
      }
      if (this.pendingAuton) {
        if (ntMatch.autonSelected === this.pendingAuton.value || nowMs >= this.pendingAuton.untilMs) {
          this.pendingAuton = null;
        } else {
          ntMatch.autonSelected = this.pendingAuton.value;
        }
      }

      // Keep local input/sim drive mode & profile mirrored to NT4 when changed remotely
      if (!this.pendingDriveMode && ntMatch.driveMode !== this.input.getDriveMode()) {
        this.input.setDriveMode(ntMatch.driveMode);
        this.localSim.setDriveMode(ntMatch.driveMode);
        this.localMatch.setDriveMode(ntMatch.driveMode);
      }
      if (!this.pendingSpeedProfile && ntMatch.speedProfile !== this.input.getSpeedProfile()) {
        this.input.setSpeedProfile(ntMatch.speedProfile);
        this.localSim.setSpeedProfile(ntMatch.speedProfile);
        this.localMatch.setSpeedProfile(ntMatch.speedProfile);
      }

      // Trigger 3D shot arc & flash whenever live Speaker or Amp count increments!
      if (ntMatch.speakerCount > this.lastObservedSpeakerCount) {
        const target = this.pickSpeakerTarget(this.latestTelemetry.x, this.latestTelemetry.y);
        this.scoringVisuals.launchShot(this.robot.getNoteLaunchWorldPos(), target);
      }
      if (ntMatch.ampCount > this.lastObservedAmpCount) {
        const target = this.pickAmpTarget(this.latestTelemetry.x, this.latestTelemetry.y);
        this.scoringVisuals.launchShot(this.robot.getNoteLaunchWorldPos(), target);
      }
      if (!this.lastObservedHasPiece && ntMatch.hasGamePiece && ntMatch.phase === 'AUTON') {
        const nearNote = this.findNearestFieldNote(
          this.latestTelemetry.x,
          this.latestTelemetry.y,
          1.5,
        );
        if (nearNote) this.consumeFieldNote(nearNote);
      }
      if (ntMatch.lastEventSeq !== this.lastObservedEventSeq && ntMatch.lastEvent) {
        this.callbacks.onScoreToast?.(ntMatch.lastEvent);
      }

      // Mirror live NT4 match state continuously into localMatch so >2s blips never wipe the scoreboard!
      this.localMatch.syncFromSnapshot(ntMatch);
      this.latestMatchState = ntMatch;
      this.syncObservedCounters(ntMatch);
    } else {
      if (!isLive) {
        this.ntResetGraceSec = 0;
        this.ntResetTargetWpi = null;
      }

      // Step Local Match & Auton Engine (or live Custom Auton path)
      const matchStep = this.localMatch.step(
        dtSec,
        this.latestTelemetry.x,
        this.latestTelemetry.y,
        this.latestTelemetry.headingDeg,
      );
      const effectiveCmd = matchStep.autonDriveCmd ?? driveCmd;
      commandToPublish = effectiveCmd;
      this.latestTelemetry = this.localSim.step(effectiveCmd, dtSec);
      this.latestMatchState = matchStep.state;

      if (matchStep.shotTarget) {
        this.scoringVisuals.launchShot(this.robot.getNoteLaunchWorldPos(), matchStep.shotTarget);
      }
      if (matchStep.intakedInAuton) {
        const nearNote = this.findNearestFieldNote(
          this.latestTelemetry.x,
          this.latestTelemetry.y,
          1.5,
        );
        if (nearNote) this.consumeFieldNote(nearNote);
      }
      if (
        this.latestMatchState.lastEventSeq !== this.lastObservedEventSeq &&
        this.latestMatchState.lastEvent
      ) {
        this.callbacks.onScoreToast?.(this.latestMatchState.lastEvent);
      }
      this.syncObservedCounters(this.latestMatchState);
    }

    // Publish drive commands to NT4 at ~50 Hz (every 20 ms) whenever in NT4 mode & connected
    if (this.sessionMode === 'nt4' && this.nt4.isConnected() && nowMs - this.lastNtPublishMs >= 20) {
      this.nt4.publishDriveCommand(commandToPublish);
      this.lastNtPublishMs = nowMs;
    }

    // Keep carried orange Note visual on robot synced to `hasGamePiece`
    this.robot.setCarryingNote(this.latestMatchState.hasGamePiece);

    // Tick consumed field Note respawn timers (solo/NT4 only; multiplayer server owns note respawns!)
    if (!inMpRoom && this.latestMatchState.phase !== 'AUTON' && this.noteRespawnTimers.size > 0) {
      for (const [id, remaining] of this.noteRespawnTimers.entries()) {
        const next = remaining - dtSec;
        if (next <= 0) {
          this.noteRespawnTimers.delete(id);
          this.physics.restoreGamePiece(id);
        } else {
          this.noteRespawnTimers.set(id, next);
        }
      }
    }

    // 4. Convert WPILib pose & velocity -> Three.js target pose & velocity
    const targetPos = wpiToThree(this.latestTelemetry.x, this.latestTelemetry.y, 0);
    const targetYawRad = wpiHeadingToThreeYawRad(this.latestTelemetry.headingDeg);
    const targetVxThree = this.latestTelemetry.vx;
    const targetVzThree = -this.latestTelemetry.vy;
    const targetOmegaRad = (this.latestTelemetry.omegaDegPerSec * Math.PI) / 180;
    // Use direct velocity in Physics mode everywhere except live NT4 Auton exact-waypoint tracking
    const isLiveAuton = isLive && !isCustomAuton && this.latestMatchState.phase === 'AUTON';
    const useDirectVelocity = !isLiveAuton;

    // 4b. Pre-sync kinematic defender targets & remote multiplayer robots BEFORE Rapier step!
    const preTrainingState = this.training.getState();
    const upcomingDefenders = this.training.peekDefendersAt(dtSec);
    if (upcomingDefenders.length > 0) {
      this.physics.updateScenarioDefenders(upcomingDefenders);
    }
    this.stepRemoteRobotsVisualsAndPhysics(dtSec);

    // 5. Step Rapier3D physics world & apply Visual-Only vs Physics-Interaction robot placement
    const physPose = this.physics.step(
      dtSec,
      targetPos.x,
      targetPos.z,
      targetYawRad,
      targetVxThree,
      targetVzThree,
      targetOmegaRad,
      useDirectVelocity,
    );
    const telemetrySpeedMps = Math.hypot(this.latestTelemetry.vx, this.latestTelemetry.vy);

    if (this.mode === 'physics') {
      this.renderedX = physPose.x;
      this.renderedZ = physPose.z;
      this.renderedYawRad = physPose.yawRad;
      this.renderedSpeedMps = physPose.speedMps ?? telemetrySpeedMps;
    } else {
      const jump = Math.hypot(targetPos.x - this.renderedX, targetPos.z - this.renderedZ);
      if (jump > 1.5) {
        this.renderedX = targetPos.x;
        this.renderedZ = targetPos.z;
        this.renderedYawRad = targetYawRad;
      } else {
        const lerpAlpha = 1 - Math.exp(-dtSec * 22);
        this.renderedX += (targetPos.x - this.renderedX) * lerpAlpha;
        this.renderedZ += (targetPos.z - this.renderedZ) * lerpAlpha;
        const yawErr = wrapAngleRad(targetYawRad - this.renderedYawRad);
        this.renderedYawRad = wrapAngleRad(this.renderedYawRad + yawErr * lerpAlpha);
      }
      this.renderedSpeedMps = telemetrySpeedMps;
    }

    this.applyRobotTransform(this.renderedX, this.renderedZ, this.renderedYawRad);

    // 6. Animate all 4 REV MAXSwerve modules (steer angle + rolling wheel spin)
    this.robot.updateModules(this.latestTelemetry.modules, dtSec);

    // 7. Sync dynamic game piece meshes from Rapier3D
    this.syncGamePieceMeshes();

    // 7b. Step active Training Scenario state machine, Ghost Recorder & animate 3D training props
    const activeWpiPose =
      this.mode === 'physics'
        ? threeToWpi(this.renderedX, 0, this.renderedZ)
        : { x: this.latestTelemetry.x, y: this.latestTelemetry.y, z: 0 };
    const activeHeadingDeg =
      this.mode === 'physics'
        ? threeYawRadToWpiHeadingDeg(this.renderedYawRad)
        : this.latestTelemetry.headingDeg;

    // In LOCAL SIM / Solo / Multiplayer / Custom Auton + Physics mode, keep LocalSwerveSim synced
    if (this.mode === 'physics' && !this.mpSpectating && (!isLive || isCustomAuton)) {
      this.localSim.syncPose(activeWpiPose.x, activeWpiPose.y, activeHeadingDeg);
      this.latestTelemetry = {
        ...this.latestTelemetry,
        x: activeWpiPose.x,
        y: activeWpiPose.y,
        headingDeg: activeHeadingDeg,
      };
    }

    // Stream local robot pose (~25 Hz) and nearby pushed game pieces (~10 Hz) in Multiplayer room
    if (inMpRoom && !this.mpSpectating) {
      if (nowMs - this.lastMpPoseSendMs >= 40) {
        this.lastMpPoseSendMs = nowMs;
        this.multiplayer.sendPose({
          x: activeWpiPose.x,
          y: activeWpiPose.y,
          headingDeg: activeHeadingDeg,
          vx: this.latestTelemetry.vx,
          vy: this.latestTelemetry.vy,
          omegaDegPerSec: this.latestTelemetry.omegaDegPerSec,
          driveMode: this.input.getDriveMode(),
          modules: this.latestTelemetry.modules,
        });
      }
      if (nowMs - this.lastMpPieceSyncMs >= 100 && this.physics.isReady()) {
        this.lastMpPieceSyncMs = nowMs;
        const nearbyMoving = this.physics
          .getGamePieceSnapshots()
          .filter(
            (p) =>
              p.speed > 0.08 &&
              Math.hypot(p.wpiPosition.x - activeWpiPose.x, p.wpiPosition.y - activeWpiPose.y) <= 2.2,
          )
          .map((p) => ({ id: p.id, x: p.wpiPosition.x, y: p.wpiPosition.y }));
        if (nearbyMoving.length > 0) {
          this.multiplayer.sendPieceSync(nearbyMoving);
        }
      }
    }

    // 6b. Animate 3D parabolic Note shot arcs, Speaker/Amp hit flashes & Aim Sightline Range Rings
    this.scoringVisuals.update(dtSec, {
      hasGamePiece: this.latestMatchState.hasGamePiece,
      robotWpiX: activeWpiPose.x,
      robotWpiY: activeWpiPose.y,
    });

    const scenarioPieceInputs = this.physics.isReady()
      ? this.physics.getScenarioPieceSnapshots().map((p) => ({
          id: p.id,
          wpiX: p.wpiPosition.x,
          wpiY: p.wpiPosition.y,
        }))
      : [];

    const trainingState = this.training.step(
      dtSec,
      {
        wpiX: activeWpiPose.x,
        wpiY: activeWpiPose.y,
        headingDeg: activeHeadingDeg,
        speedMps: this.renderedSpeedMps,
      },
      scenarioPieceInputs,
    );

    // Step kinematic defenders AFTER training.step() so Rapier stays locked to training state
    if (trainingState.defenders.length > 0) {
      this.physics.updateScenarioDefenders(trainingState.defenders);
    }

    if (trainingState.id !== 'free') {
      if (trainingState.status === 'running') {
        this.ghostRecorder.recordSample(
          trainingState.elapsedSec,
          activeWpiPose.x,
          activeWpiPose.y,
          activeHeadingDeg,
        );
        this.trainingVisuals.updateGhost(
          this.ghostRecorder.samplePlayback(trainingState.elapsedSec),
        );
      } else if (trainingState.status === 'completed' && preTrainingState.status !== 'completed') {
        this.ghostRecorder.commitIfPersonalBest(
          trainingState.id,
          trainingState.totalSec,
          trainingState.isNewPersonalBest,
          {
            elapsedSec: trainingState.elapsedSec,
            x: activeWpiPose.x,
            y: activeWpiPose.y,
            headingDeg: activeHeadingDeg,
          },
        );
        this.trainingVisuals.updateGhost(null);
        this.callbacks.onDrillComplete?.(trainingState);
        this.pushHudNow();
      } else {
        this.trainingVisuals.updateGhost(null);
      }

      this.trainingVisuals.update(
        dtSec,
        trainingState,
        this.physics.isReady() ? this.physics.getScenarioPieceTransforms() : [],
      );
    } else {
      this.trainingVisuals.updateGhost(null);
    }

    // 8. Update active camera (OrbitControls or Robot-Mounted POV) & render frame
    this.cameraRig.update();
    this.renderer.render(this.scene, this.cameraRig.camera);

    // 9. Update HUD at ~15 Hz to keep DOM crisp and overhead negligible
    if (nowMs - this.lastHudPushMs >= 65) {
      this.lastHudPushMs = nowMs;
      this.pushHudNow();
    }
  };
}
