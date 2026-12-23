import * as THREE from 'three';
import {
  DEFAULT_ROBOT_HEADING_DEG,
  DEFAULT_ROBOT_X,
  DEFAULT_ROBOT_Y,
} from '../core/constants';
import {
  threeToWpi,
  threeYawRadToWpiHeadingDeg,
  wpiHeadingToThreeYawRad,
  wpiToThree,
  wrapAngleRad,
} from '../core/axisConverter';
import { InputManager } from '../core/inputManager';
import { LocalSwerveSim } from '../core/localSwerveSim';
import { Nt4Client } from '../core/nt4Client';
import type {
  AllianceColor,
  CameraId,
  DriveCommand,
  RobotTelemetry,
  SimMode,
  SimStateSnapshot,
} from '../core/types';
import { PhysicsWorld } from '../physics/physicsWorld';
import { buildArena, type ArenaAssets } from './arenaBuilder';
import { CadLoaderController } from './cadLoader';
import { CameraRigController } from './cameraRig';
import { buildRobot, type RobotVisualRig } from './robotBuilder';
import type { ScenarioId, ScenarioMetadata } from '../training/scenarios';
import { TrainingManager, type TrainingStateSnapshot } from '../training/trainingManager';
import { TrainingVisuals } from '../training/trainingVisuals';

export interface SimEngineCallbacks {
  onHudUpdate?: (snapshot: SimStateSnapshot) => void;
  onToggleTrainingDrawer?: () => void;
  onEscape?: () => void;
}

/**
 * Core 3D & Physics Simulation Engine orchestrating:
 * - Three.js WebGLRenderer + Arena + REV MAXSwerve Robot + CAD Loader + 8 Cameras
 * - Rapier3D Physics World (Visual-Only vs Physics-Interaction mode)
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
  public readonly localSim: LocalSwerveSim;
  public readonly physics: PhysicsWorld;
  public readonly input: InputManager;
  public readonly training: TrainingManager;
  public readonly trainingVisuals: TrainingVisuals;

  private container: HTMLElement;
  private mode: SimMode = 'visual';
  private alliance: AllianceColor = 'blue';
  private latestTelemetry: RobotTelemetry;

  // Rendered robot pose (Three.js world space)
  private renderedX = 0;
  private renderedZ = 0;
  private renderedYawRad = 0;

  // Brief NT4 reset grace window so stale in-flight telemetry never triggers phantom gates/penalties
  private ntResetGraceSec = 0;
  private ntResetTargetWpi: { x: number; y: number } | null = null;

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

    this.scene = new THREE.Scene();
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.container.appendChild(this.renderer.domElement);

    // Build Arena & Robot
    this.arena = buildArena(this.scene);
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
    this.latestTelemetry = this.localSim.getTelemetry();
    this.nt4 = new Nt4Client();
    this.physics = new PhysicsWorld();
    this.training = new TrainingManager();
    this.trainingVisuals = new TrainingVisuals(this.scene);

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
        this.pushHudNow();
      },
      onReset: () => {
        if (this.training.getActiveId() !== 'free') {
          this.restartScenario();
        } else {
          this.resetAll();
        }
      },
      onToggleTrainingDrawer: () => this.callbacks.onToggleTrainingDrawer?.(),
      onRestartScenario: () => {
        if (this.training.getActiveId() !== 'free') {
          this.restartScenario();
        }
      },
      onEscape: () => this.callbacks.onEscape?.(),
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

    this.nt4.start();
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
    this.nt4.dispose();
    this.trainingVisuals.clear();
    this.cameraRig.dispose();
    this.renderer.dispose();
  }

  private handleResize(): void {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);
    this.cameraRig.resize(width, height);
  }

  public setCamera(id: CameraId): void {
    this.cameraRig.setCamera(id);
    this.pushHudNow();
  }

  public focusRobot(offsetX?: number, offsetY?: number, offsetZ?: number): void {
    this.cameraRig.focusOnRobot(offsetX, offsetY, offsetZ);
    this.pushHudNow();
  }

  public getMode(): SimMode {
    return this.mode;
  }

  public setMode(mode: SimMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.localSim.setMode(mode);
    this.physics.setMode(mode, {
      x: this.renderedX,
      y: 0,
      z: this.renderedZ,
      yawRad: this.renderedYawRad,
    });
    this.nt4.publishMode(mode);
    this.pushHudNow();
  }

  public toggleMode(): void {
    this.setMode(this.mode === 'visual' ? 'physics' : 'visual');
  }

  public setAlliance(alliance: AllianceColor): void {
    this.alliance = alliance;
    this.robot.setAllianceColor(alliance);
    this.pushHudNow();
  }

  public toggleAlliance(): void {
    this.setAlliance(this.alliance === 'blue' ? 'red' : 'blue');
  }

  public setFieldRelative(enabled: boolean): void {
    this.input.setFieldRelative(enabled);
    this.pushHudNow();
  }

  public listScenarios(): ScenarioMetadata[] {
    return this.training.listScenarios();
  }

  public getScenarioState(): TrainingStateSnapshot {
    return this.training.getState();
  }

  public startScenario(id: ScenarioId | string): TrainingStateSnapshot {
    if (id === 'free') {
      this.stopScenario();
      return this.training.getState();
    }

    const def = this.training.startScenario(id as ScenarioId);
    if (!def) {
      this.stopScenario();
      return this.training.getState();
    }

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
      this.input.setFieldRelative(def.forceFieldRelative);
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
    this.pushHudNow();
    return state;
  }

  public stopScenario(): void {
    this.training.stopScenario();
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
    this.physics.setDefaultPiecesActive(visible);
    for (const mesh of this.arena.gamePieceMeshes.values()) {
      mesh.visible = visible;
    }
    if (visible) {
      this.syncGamePieceMeshes();
    }
  }

  private resetRobotPoseOnly(wpiX: number, wpiY: number, headingDeg: number): void {
    this.localSim.reset(wpiX, wpiY, headingDeg);
    this.latestTelemetry = this.localSim.getTelemetry();
    this.nt4.publishReset(wpiX, wpiY, headingDeg);

    const pos = wpiToThree(wpiX, wpiY, 0);
    const yaw = wpiHeadingToThreeYawRad(headingDeg);
    this.renderedX = pos.x;
    this.renderedZ = pos.z;
    this.renderedYawRad = yaw;
    this.physics.teleportRobot(pos.x, pos.z, yaw);
    this.applyRobotTransform(pos.x, pos.z, yaw);
  }

  public resetAll(
    wpiX = DEFAULT_ROBOT_X,
    wpiY = DEFAULT_ROBOT_Y,
    headingDeg = DEFAULT_ROBOT_HEADING_DEG,
  ): void {
    this.resetRobotPoseOnly(wpiX, wpiY, headingDeg);
    this.physics.resetGamePieces();
    this.syncGamePieceMeshes();
    this.pushHudNow();
  }

  private applyRobotTransform(x: number, z: number, yawRad: number): void {
    this.robot.root.position.set(x, 0, z);
    this.robot.root.rotation.set(0, yawRad, 0);
  }

  private syncGamePieceMeshes(): void {
    if (!this.physics.isReady()) return;
    for (const tf of this.physics.getGamePieceTransforms()) {
      const mesh = this.arena.gamePieceMeshes.get(tf.id);
      if (!mesh) continue;
      mesh.position.set(tf.position.x, tf.position.y, tf.position.z);
      mesh.quaternion.set(tf.quaternion.x, tf.quaternion.y, tf.quaternion.z, tf.quaternion.w);
    }
  }

  public getSnapshot(): SimStateSnapshot {
    const live = this.nt4.hasLiveTelemetry();
    const renderedWpi = threeToWpi(this.renderedX, 0, this.renderedZ);
    const scenarioPieces = this.physics.isReady() ? this.physics.getScenarioPieceSnapshots() : [];
    const defaultPieces = this.physics.isReady() ? this.physics.getGamePieceSnapshots() : [];

    return {
      connection: {
        connected: this.nt4.isConnected(),
        source: live ? 'NT4 LIVE' : 'LOCAL SIM',
        url: this.nt4.getUrl(),
        telemetryHz: live ? this.nt4.getTelemetryHz() : 50,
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
      },
      cad: this.cadLoader.getStatus(),
      gamePieces: scenarioPieces.length > 0 ? scenarioPieces : defaultPieces,
      training: this.training.getState(),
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

    // 1. Sample driver inputs (Keyboard / Gamepad / QA programmatic override)
    const driveCmd: DriveCommand = this.input.sampleDriveCommand();

    // 2. Publish drive commands to NT4 at ~50 Hz (every 20 ms) whenever connected
    if (this.nt4.isConnected() && nowMs - this.lastNtPublishMs >= 20) {
      this.nt4.publishDriveCommand(driveCmd);
      this.lastNtPublishMs = nowMs;
    }

    // 3. Fuse telemetry: NT4 LIVE when backend is streaming, otherwise smooth LOCAL SIM fallback
    if (this.nt4.hasLiveTelemetry()) {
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
    } else {
      this.ntResetGraceSec = 0;
      this.ntResetTargetWpi = null;
      this.latestTelemetry = this.localSim.step(driveCmd, dtSec);
    }

    // 4. Convert WPILib pose -> Three.js target pose
    const targetPos = wpiToThree(this.latestTelemetry.x, this.latestTelemetry.y, 0);
    const targetYawRad = wpiHeadingToThreeYawRad(this.latestTelemetry.headingDeg);

    // 4b. Sync kinematic defender positions into Rapier3D before stepping physics
    const preTrainingState = this.training.getState();
    if (preTrainingState.defenders.length > 0) {
      this.physics.updateScenarioDefenders(preTrainingState.defenders);
    }

    // 5. Step Rapier3D physics world & apply Visual-Only vs Physics-Interaction robot placement
    const physPose = this.physics.step(dtSec, targetPos.x, targetPos.z, targetYawRad);

    if (this.mode === 'physics') {
      // Robot visual tracks the real collision-resolved Rapier3D body
      this.renderedX = physPose.x;
      this.renderedZ = physPose.z;
      this.renderedYawRad = physPose.yawRad;
    } else {
      // Visual-Only mode: smooth kinematic interpolation directly to WPILib target pose (passes through pieces & walls)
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
    }

    this.applyRobotTransform(this.renderedX, this.renderedZ, this.renderedYawRad);

    // 6. Animate all 4 REV MAXSwerve modules (steer angle + rolling wheel spin)
    this.robot.updateModules(this.latestTelemetry.modules, dtSec);

    // 7. Sync dynamic game piece meshes from Rapier3D
    this.syncGamePieceMeshes();

    // 7b. Step active Training Scenario state machine & animate 3D training props
    const activeWpiPose =
      this.mode === 'physics'
        ? threeToWpi(this.renderedX, 0, this.renderedZ)
        : { x: this.latestTelemetry.x, y: this.latestTelemetry.y, z: 0 };
    const activeHeadingDeg =
      this.mode === 'physics'
        ? threeYawRadToWpiHeadingDeg(this.renderedYawRad)
        : this.latestTelemetry.headingDeg;
    const robotSpeedMps = Math.hypot(this.latestTelemetry.vx, this.latestTelemetry.vy);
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
        speedMps: robotSpeedMps,
      },
      scenarioPieceInputs,
    );
    if (trainingState.id !== 'free') {
      this.trainingVisuals.update(
        dtSec,
        trainingState,
        this.physics.isReady() ? this.physics.getScenarioPieceTransforms() : [],
      );
      if (trainingState.status === 'completed' && preTrainingState.status !== 'completed') {
        this.pushHudNow();
      }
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
