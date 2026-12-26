import RAPIER from '@dimforge/rapier3d-compat';
import {
  AMP_CABINET_DEPTH_M,
  AMP_CABINET_HEIGHT_M,
  AMP_CABINET_WIDTH_M,
  AMP_WALL_OFFSET_M,
  BLUE_AMP_WPI,
  BLUE_SPEAKER_WPI,
  FIELD_HALF_LENGTH_M,
  FIELD_HALF_WIDTH_M,
  GAME_PIECE_SPAWNS,
  RED_AMP_WPI,
  RED_SPEAKER_WPI,
  ROBOT_BUMPER_HALF_M,
  ROBOT_MASS_KG,
  SPEAKER_SUBWOOFER_DEPTH_M,
  SPEAKER_SUBWOOFER_HEIGHT_M,
  SPEAKER_SUBWOOFER_WIDTH_M,
  STAGE_PILLAR_SPAWNS,
} from '../core/constants';
import { threeToWpi, wpiHeadingToThreeYawRad, wpiToThree, wrapAngleRad } from '../core/axisConverter';
import type { GamePieceSnapshot, SimMode, Vec3 } from '../core/types';

export interface ScenarioPhysicsConfig {
  cones?: ReadonlyArray<{ id: string; wpiX: number; wpiY: number; radiusM: number }>;
  defenders?: ReadonlyArray<{
    id: string;
    wpiX: number;
    wpiY: number;
    headingDeg: number;
    halfExtentM: number;
  }>;
  targetPieces?: ReadonlyArray<{ id: string; wpiX: number; wpiY: number; massKg: number }>;
}

export interface ScenarioDefenderUpdate {
  id: string;
  wpiX: number;
  wpiY: number;
  headingDeg: number;
}

export interface GamePieceBody {
  id: string;
  kind: 'note' | 'cube';
  massKg: number;
  spawnThree: Vec3;
  body: RAPIER.RigidBody;
}

export interface PhysicsRobotPose {
  x: number;
  y: number;
  z: number;
  yawRad: number;
  /** Actual achieved horizontal speed in m/s (0 when blocked by walls) */
  speedMps?: number;
}

const ROBOT_BODY_CENTER_Y = 0.135;
const ROBOT_HALF_HEIGHT = 0.125; // Collider spans Y in [0.010, 0.260] — cannot ride over Notes!
const PIECE_NOTE_HALF_H = 0.055; // Taller contact cylinder [0.000, 0.110] for pure horizontal impact normal
const PIECE_CUBE_HALF = 0.13;

/**
 * Real Rapier3D physics world for FRC field walls, stage trusses,
 * 5 kg dynamic FRC game pieces, and the dynamic 55 kg MAXSwerve robot proxy.
 */
export class PhysicsWorld {
  private world: RAPIER.World | null = null;
  private robotBody: RAPIER.RigidBody | null = null;
  private robotCollider: RAPIER.Collider | null = null;
  private pieces: GamePieceBody[] = [];
  private scenarioConeBodies: RAPIER.RigidBody[] = [];
  private scenarioDefenders = new Map<string, RAPIER.RigidBody>();
  private remoteRobotBodies = new Map<string, RAPIER.RigidBody>();
  private scenarioPieces: GamePieceBody[] = [];
  private hiddenPieceIds = new Set<string>();
  private defaultPiecesActive = true;
  private mode: SimMode = 'physics';

  // Incremental target tracking so wall-blocking doesn't cause sticky windup
  private hasPrevTarget = false;
  private prevTargetX = 0;
  private prevTargetZ = 0;
  private prevTargetYaw = 0;
  private goalX = 0;
  private goalZ = 0;
  private goalYaw = 0;

  private initialized = false;

  public async init(initialX: number, initialZ: number, initialYawRad: number): Promise<void> {
    await RAPIER.init();
    // Free any prior WASM world to avoid memory leaks on re-initialization
    if (this.world) {
      this.dispose();
    }
    const safeX = Number.isFinite(initialX) ? initialX : 0;
    const safeZ = Number.isFinite(initialZ) ? initialZ : 0;
    const safeYaw = Number.isFinite(initialYawRad) ? initialYawRad : 0;

    this.world = new RAPIER.World({ x: 0.0, y: -9.81, z: 0.0 });
    this.buildStaticArena();
    this.buildRobotBody(safeX, safeZ, safeYaw);
    this.buildGamePieces();
    this.initialized = true;
    this.setMode('physics');
  }

  public dispose(): void {
    this.initialized = false;
    this.pieces = [];
    this.scenarioConeBodies = [];
    this.scenarioDefenders.clear();
    this.remoteRobotBodies.clear();
    this.scenarioPieces = [];
    this.hiddenPieceIds.clear();
    this.robotBody = null;
    this.robotCollider = null;
    this.hasPrevTarget = false;
    if (this.world) {
      try {
        this.world.free();
      } catch {
        // Ignore double-free errors
      }
      this.world = null;
    }
  }

  public isReady(): boolean {
    return this.initialized && this.world !== null;
  }

  private buildStaticArena(): void {
    if (!this.world) return;
    // 1. Floor slab
    const floorBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const floorCollider = RAPIER.ColliderDesc.cuboid(14.0, 0.1, 10.0)
      .setTranslation(0, -0.1, 0)
      .setFriction(0.55)
      .setRestitution(0.15);
    this.world.createCollider(floorCollider, floorBody);

    // 2. Perimeter guardrails matching exact inner field bounds [-8.23..+8.23] x [-4.115..+4.115]
    const wallThick = 0.2;
    const wallHalfH = 1.2;
    const walls: Array<[number, number, number, number, number, number]> = [
      // Blue wall (x = -8.23)
      [-(FIELD_HALF_LENGTH_M + wallThick), wallHalfH, 0, wallThick, wallHalfH, FIELD_HALF_WIDTH_M + wallThick * 2],
      // Red wall (x = +8.23)
      [FIELD_HALF_LENGTH_M + wallThick, wallHalfH, 0, wallThick, wallHalfH, FIELD_HALF_WIDTH_M + wallThick * 2],
      // Left wall (z = -4.115)
      [0, wallHalfH, -(FIELD_HALF_WIDTH_M + wallThick), FIELD_HALF_LENGTH_M + wallThick * 2, wallHalfH, wallThick],
      // Right wall (z = +4.115)
      [0, wallHalfH, FIELD_HALF_WIDTH_M + wallThick, FIELD_HALF_LENGTH_M + wallThick * 2, wallHalfH, wallThick],
    ];

    for (const [cx, cy, cz, hx, hy, hz] of walls) {
      const wb = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      const wc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(cx, cy, cz)
        .setFriction(0.15)
        .setRestitution(0.15);
      this.world.createCollider(wc, wb);
    }

    // 3. Midfield stage truss pillars (symmetric, outside center lane; matches 0.38m base bumper pad)
    for (const pillar of STAGE_PILLAR_SPAWNS) {
      const pos = wpiToThree(pillar.wpiX, pillar.wpiY, 0);
      const pb = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      const pc = RAPIER.ColliderDesc.cuboid(0.19, 1.1, 0.19)
        .setTranslation(pos.x, 1.1, pos.z)
        .setFriction(0.25)
        .setRestitution(0.15);
      this.world.createCollider(pc, pb);
    }

    // 4. Static Blue & Red Speaker Subwoofer colliders (matches arenaBuilder 3D meshes!)
    const subHx = SPEAKER_SUBWOOFER_DEPTH_M / 2;
    const subHy = SPEAKER_SUBWOOFER_HEIGHT_M / 2;
    const subHz = SPEAKER_SUBWOOFER_WIDTH_M / 2;
    const blueSpeakerAnchor = wpiToThree(0.0, BLUE_SPEAKER_WPI.y, 0);
    const redSpeakerAnchor = wpiToThree(FIELD_HALF_LENGTH_M * 2, RED_SPEAKER_WPI.y, 0);
    for (const [cx, cz] of [
      [blueSpeakerAnchor.x + subHx, blueSpeakerAnchor.z],
      [redSpeakerAnchor.x - subHx, redSpeakerAnchor.z],
    ]) {
      const sb = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      const sc = RAPIER.ColliderDesc.cuboid(subHx, subHy, subHz)
        .setTranslation(cx, subHy, cz)
        .setFriction(0.2)
        .setRestitution(0.1);
      this.world.createCollider(sc, sb);
    }

    // 5. Static Blue & Red Amp Cabinet colliders on Left guardrail wall
    const ampHx = AMP_CABINET_WIDTH_M / 2;
    const ampHy = AMP_CABINET_HEIGHT_M / 2;
    const ampHz = AMP_CABINET_DEPTH_M / 2;
    for (const amp of [BLUE_AMP_WPI, RED_AMP_WPI]) {
      const pos = wpiToThree(amp.x, amp.y - AMP_WALL_OFFSET_M, 0);
      const ab = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      const ac = RAPIER.ColliderDesc.cuboid(ampHx, ampHy, ampHz)
        .setTranslation(pos.x, ampHy, pos.z)
        .setFriction(0.2)
        .setRestitution(0.1);
      this.world.createCollider(ac, ab);
    }
  }

  private buildRobotBody(x: number, z: number, yawRad: number): void {
    if (!this.world) return;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, ROBOT_BODY_CENTER_Y, z)
      .setRotation({ x: 0, y: Math.sin(yawRad / 2), z: 0, w: Math.cos(yawRad / 2) })
      .setLinearDamping(1.2)
      .setAngularDamping(2.5)
      .setCcdEnabled(true)
      .setCanSleep(false);

    this.robotBody = this.world.createRigidBody(desc);
    // Lock vertical translation and pitch/roll so robot glides cleanly on the carpet
    this.robotBody.setEnabledTranslations(true, false, true, true);
    this.robotBody.setEnabledRotations(false, true, false, true);

    const colliderDesc = RAPIER.ColliderDesc.cuboid(
      ROBOT_BUMPER_HALF_M,
      ROBOT_HALF_HEIGHT,
      ROBOT_BUMPER_HALF_M,
    )
      .setMass(ROBOT_MASS_KG)
      .setFriction(0.1)
      .setRestitution(0.05);

    this.robotCollider = this.world.createCollider(colliderDesc, this.robotBody);

    this.goalX = x;
    this.goalZ = z;
    this.goalYaw = yawRad;
    this.prevTargetX = x;
    this.prevTargetZ = z;
    this.prevTargetYaw = yawRad;
    this.hasPrevTarget = true;
  }

  private buildGamePieces(): void {
    if (!this.world) return;
    this.pieces = [];
    for (const spawn of GAME_PIECE_SPAWNS) {
      const three = wpiToThree(spawn.wpiX, spawn.wpiY, 0);
      const y = spawn.kind === 'note' ? PIECE_NOTE_HALF_H + 0.005 : PIECE_CUBE_HALF + 0.005;

      const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(three.x, y, three.z)
        .setLinearDamping(0.85)
        .setAngularDamping(1.1)
        .setCcdEnabled(true);
      const body = this.world.createRigidBody(bodyDesc);
      if (spawn.kind === 'note') {
        // Keep flat foam Notes gliding & spinning upright on carpet (never wedging under bumper)
        body.setEnabledRotations(false, true, false, true);
      }

      const colliderDesc =
        spawn.kind === 'note'
          ? RAPIER.ColliderDesc.cylinder(PIECE_NOTE_HALF_H, 0.18)
              .setMass(spawn.massKg)
              .setFriction(0.45)
              .setRestitution(0.35)
          : RAPIER.ColliderDesc.cuboid(PIECE_CUBE_HALF, PIECE_CUBE_HALF, PIECE_CUBE_HALF)
              .setMass(spawn.massKg)
              .setFriction(0.42)
              .setRestitution(0.32);

      this.world.createCollider(colliderDesc, body);

      this.pieces.push({
        id: spawn.id,
        kind: spawn.kind,
        massKg: spawn.massKg,
        spawnThree: { x: three.x, y, z: three.z },
        body,
      });
    }
  }

  public setMode(mode: SimMode, currentVisualPose?: PhysicsRobotPose): void {
    this.mode = mode;
    if (!this.initialized || !this.robotBody || !this.robotCollider) return;

    if (mode === 'visual') {
      // Disable robot collider/body in Visual-Only mode so robot passes through pieces & walls
      this.robotCollider.setEnabled(false);
      this.robotBody.setEnabled(false);
    } else {
      // Enable physics body at current visual pose (clamped just inside arena walls)
      if (
        currentVisualPose &&
        Number.isFinite(currentVisualPose.x) &&
        Number.isFinite(currentVisualPose.z) &&
        Number.isFinite(currentVisualPose.yawRad)
      ) {
        const clampedX = Math.max(
          -(FIELD_HALF_LENGTH_M - ROBOT_BUMPER_HALF_M - 0.02),
          Math.min(FIELD_HALF_LENGTH_M - ROBOT_BUMPER_HALF_M - 0.02, currentVisualPose.x),
        );
        const clampedZ = Math.max(
          -(FIELD_HALF_WIDTH_M - ROBOT_BUMPER_HALF_M - 0.02),
          Math.min(FIELD_HALF_WIDTH_M - ROBOT_BUMPER_HALF_M - 0.02, currentVisualPose.z),
        );
        this.teleportRobot(clampedX, clampedZ, currentVisualPose.yawRad);
      }
      this.robotBody.setEnabled(true);
      this.robotCollider.setEnabled(true);
      this.robotBody.wakeUp();
    }
  }

  public teleportRobot(x: number, z: number, yawRad: number): void {
    if (!this.initialized || !this.robotBody) return;
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(yawRad)) return;
    this.robotBody.setTranslation({ x, y: ROBOT_BODY_CENTER_Y, z }, true);
    this.robotBody.setRotation(
      { x: 0, y: Math.sin(yawRad / 2), z: 0, w: Math.cos(yawRad / 2) },
      true,
    );
    this.robotBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.robotBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.goalX = x;
    this.goalZ = z;
    this.goalYaw = yawRad;
    this.prevTargetX = x;
    this.prevTargetZ = z;
    this.prevTargetYaw = yawRad;
    this.hasPrevTarget = true;
  }

  public resetGamePieces(): void {
    this.hiddenPieceIds.clear();
    if (!this.initialized) return;
    for (const p of this.pieces) {
      if (!this.defaultPiecesActive) {
        p.body.setEnabled(false);
        p.body.setTranslation({ x: p.spawnThree.x, y: -10, z: p.spawnThree.z }, true);
        continue;
      }
      p.body.setEnabled(true);
      p.body.setTranslation(p.spawnThree, true);
      p.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      p.body.wakeUp();
    }
  }

  public hideGamePiece(id: string): void {
    this.hiddenPieceIds.add(id);
    if (!this.initialized) return;
    const piece = this.pieces.find((p) => p.id === id);
    if (!piece) return;
    piece.body.setEnabled(false);
    piece.body.setTranslation({ x: piece.spawnThree.x, y: -10, z: piece.spawnThree.z }, true);
  }

  public restoreGamePiece(id: string): void {
    this.hiddenPieceIds.delete(id);
    if (!this.initialized || !this.defaultPiecesActive) return;
    const piece = this.pieces.find((p) => p.id === id);
    if (!piece) return;
    piece.body.setEnabled(true);
    piece.body.setTranslation(piece.spawnThree, true);
    piece.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    piece.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    piece.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    piece.body.wakeUp();
  }

  public isGamePieceActive(id: string): boolean {
    return this.defaultPiecesActive && !this.hiddenPieceIds.has(id);
  }

  /**
   * Smoothly syncs a default field game piece to an authoritative multiplayer coordinate.
   */
  public syncGamePiecePose(id: string, wpiX: number, wpiY: number, yawRad = 0): void {
    if (!this.initialized || !this.defaultPiecesActive || this.hiddenPieceIds.has(id)) return;
    if (!Number.isFinite(wpiX) || !Number.isFinite(wpiY)) return;
    const piece = this.pieces.find((p) => p.id === id);
    if (!piece) return;
    const three = wpiToThree(wpiX, wpiY, 0);
    const cur = piece.body.translation();
    const dist = Math.hypot(three.x - cur.x, three.z - cur.z);
    if (dist < 0.04) return;
    const y = piece.kind === 'note' ? PIECE_NOTE_HALF_H + 0.005 : PIECE_CUBE_HALF + 0.005;
    const alpha = dist > 1.5 ? 1.0 : 0.35;
    piece.body.setTranslation(
      {
        x: cur.x + (three.x - cur.x) * alpha,
        y,
        z: cur.z + (three.z - cur.z) * alpha,
      },
      true,
    );
    if (Number.isFinite(yawRad)) {
      piece.body.setRotation(
        { x: 0, y: Math.sin(yawRad / 2), z: 0, w: Math.cos(yawRad / 2) },
        true,
      );
    }
    piece.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  }

  /**
   * Creates/updates kinematic Rapier3D colliders for remote multiplayer robots (3v3 bumping & defense!).
   */
  public syncRemoteRobots(
    bots: ReadonlyArray<{ id: string; wpiX: number; wpiY: number; headingDeg: number }>,
  ): void {
    if (!this.initialized || !this.world) return;
    const activeIds = new Set<string>();

    for (const bot of bots) {
      if (!Number.isFinite(bot.wpiX) || !Number.isFinite(bot.wpiY) || !Number.isFinite(bot.headingDeg)) {
        continue;
      }
      activeIds.add(bot.id);
      const pos = wpiToThree(bot.wpiX, bot.wpiY, 0);
      const yaw = wpiHeadingToThreeYawRad(bot.headingDeg);
      const rot = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };

      let body = this.remoteRobotBodies.get(bot.id);
      if (!body) {
        const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(pos.x, ROBOT_BODY_CENTER_Y, pos.z)
          .setRotation(rot);
        body = this.world.createRigidBody(bodyDesc);
        const col = RAPIER.ColliderDesc.cuboid(
          ROBOT_BUMPER_HALF_M,
          ROBOT_HALF_HEIGHT,
          ROBOT_BUMPER_HALF_M,
        )
          .setFriction(0.22)
          .setRestitution(0.14);
        this.world.createCollider(col, body);
        this.remoteRobotBodies.set(bot.id, body);
      } else {
        body.setNextKinematicTranslation({ x: pos.x, y: ROBOT_BODY_CENTER_Y, z: pos.z });
        body.setNextKinematicRotation(rot);
      }
    }

    for (const [id, body] of this.remoteRobotBodies.entries()) {
      if (!activeIds.has(id)) {
        this.world.removeRigidBody(body);
        this.remoteRobotBodies.delete(id);
      }
    }
  }

  public clearRemoteRobots(): void {
    if (!this.initialized || !this.world) {
      this.remoteRobotBodies.clear();
      return;
    }
    for (const body of this.remoteRobotBodies.values()) {
      this.world.removeRigidBody(body);
    }
    this.remoteRobotBodies.clear();
  }

  /**
   * Enables or parks the 10 default Free-Practice game pieces so active training drills
   * (like Cycle Rush or Defense Gauntlet) have a clean, uncluttered arena.
   */
  public setDefaultPiecesActive(active: boolean): void {
    this.defaultPiecesActive = active;
    if (!this.initialized) return;
    this.resetGamePieces();
  }

  public clearScenarioProps(): void {
    if (!this.initialized || !this.world) {
      this.scenarioConeBodies = [];
      this.scenarioDefenders.clear();
      this.scenarioPieces = [];
      return;
    }
    for (const body of this.scenarioConeBodies) {
      this.world.removeRigidBody(body);
    }
    this.scenarioConeBodies = [];

    for (const body of this.scenarioDefenders.values()) {
      this.world.removeRigidBody(body);
    }
    this.scenarioDefenders.clear();

    for (const piece of this.scenarioPieces) {
      this.world.removeRigidBody(piece.body);
    }
    this.scenarioPieces = [];
  }

  public setScenarioProps(config: ScenarioPhysicsConfig): void {
    this.clearScenarioProps();
    if (!this.initialized || !this.world) return;

    // 1. Static cone obstacles
    if (config.cones) {
      for (const cone of config.cones) {
        const pos = wpiToThree(cone.wpiX, cone.wpiY, 0);
        const coneBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
        const coneCollider = RAPIER.ColliderDesc.cylinder(0.28, Math.max(0.12, cone.radiusM * 0.85))
          .setTranslation(pos.x, 0.28, pos.z)
          .setFriction(0.2)
          .setRestitution(0.15);
        this.world.createCollider(coneCollider, coneBody);
        this.scenarioConeBodies.push(coneBody);
      }
    }

    // 2. Kinematic patrolling Defender robots (physically block/bump the player robot!)
    if (config.defenders) {
      for (const def of config.defenders) {
        const pos = wpiToThree(def.wpiX, def.wpiY, 0);
        const yaw = wpiHeadingToThreeYawRad(def.headingDeg);
        const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(pos.x, ROBOT_BODY_CENTER_Y, pos.z)
          .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });
        const body = this.world.createRigidBody(bodyDesc);
        const col = RAPIER.ColliderDesc.cuboid(
          def.halfExtentM,
          ROBOT_HALF_HEIGHT,
          def.halfExtentM,
        )
          .setFriction(0.25)
          .setRestitution(0.12);
        this.world.createCollider(col, body);
        this.scenarioDefenders.set(def.id, body);
      }
    }

    // 3. Dynamic 5 kg scenario target Notes (e.g. Cycle Rush)
    if (config.targetPieces) {
      for (const spawn of config.targetPieces) {
        const three = wpiToThree(spawn.wpiX, spawn.wpiY, 0);
        const y = PIECE_NOTE_HALF_H + 0.005;
        const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(three.x, y, three.z)
          .setLinearDamping(0.85)
          .setAngularDamping(1.1)
          .setCcdEnabled(true);
        const body = this.world.createRigidBody(bodyDesc);
        body.setEnabledRotations(false, true, false, true);

        const colliderDesc = RAPIER.ColliderDesc.cylinder(PIECE_NOTE_HALF_H, 0.18)
          .setMass(spawn.massKg)
          .setFriction(0.45)
          .setRestitution(0.35);
        this.world.createCollider(colliderDesc, body);

        this.scenarioPieces.push({
          id: spawn.id,
          kind: 'note',
          massKg: spawn.massKg,
          spawnThree: { x: three.x, y, z: three.z },
          body,
        });
      }
    }
  }

  public updateScenarioDefenders(updates: ReadonlyArray<ScenarioDefenderUpdate>): void {
    if (!this.initialized || updates.length === 0) return;
    for (const u of updates) {
      if (!Number.isFinite(u.wpiX) || !Number.isFinite(u.wpiY) || !Number.isFinite(u.headingDeg)) {
        continue;
      }
      const body = this.scenarioDefenders.get(u.id);
      if (!body) continue;
      const pos = wpiToThree(u.wpiX, u.wpiY, 0);
      const yaw = wpiHeadingToThreeYawRad(u.headingDeg);
      body.setNextKinematicTranslation({ x: pos.x, y: ROBOT_BODY_CENTER_Y, z: pos.z });
      body.setNextKinematicRotation({
        x: 0,
        y: Math.sin(yaw / 2),
        z: 0,
        w: Math.cos(yaw / 2),
      });
    }
  }

  public getScenarioPieceTransforms(): Array<{
    id: string;
    kind: 'note' | 'cube';
    position: Vec3;
    quaternion: { x: number; y: number; z: number; w: number };
  }> {
    return this.scenarioPieces.map((p) => {
      const t = p.body.translation();
      const r = p.body.rotation();
      return {
        id: p.id,
        kind: p.kind,
        position: { x: t.x, y: t.y, z: t.z },
        quaternion: { x: r.x, y: r.y, z: r.z, w: r.w },
      };
    });
  }

  public getScenarioPieceSnapshots(): GamePieceSnapshot[] {
    return this.scenarioPieces.map((p) => {
      const t = p.body.translation();
      const v = p.body.linvel();
      const wpi = threeToWpi(t.x, t.y, t.z);
      const displacement = Math.hypot(t.x - p.spawnThree.x, t.z - p.spawnThree.z);
      return {
        id: p.id,
        kind: p.kind,
        massKg: p.massKg,
        wpiPosition: wpi,
        threePosition: { x: t.x, y: t.y, z: t.z },
        speed: Math.hypot(v.x, v.y, v.z),
        displacementFromSpawn: displacement,
      };
    });
  }

  /**
   * Advances physics world by `dtSec`.
   * In Physics mode, drives the dynamic 55 kg robot body either directly via achieved field velocity
   * (`useDirectVelocity = true` for manual driving & Local Sim, preventing invisible-wall windup
   * and framerate-dependent speed caps) or via incremental proportional position tracking
   * (`useDirectVelocity = false` for exact NT4 Auton waypoint tracking and legacy callers).
   */
  public step(
    dtSec: number,
    targetX: number,
    targetZ: number,
    targetYawRad: number,
    targetVxThree?: number,
    targetVzThree?: number,
    targetOmegaRad?: number,
    useDirectVelocity = false,
  ): PhysicsRobotPose {
    if (!this.initialized || !this.world || !this.robotBody) {
      return {
        x: Number.isFinite(targetX) ? targetX : 0,
        y: 0,
        z: Number.isFinite(targetZ) ? targetZ : 0,
        yawRad: Number.isFinite(targetYawRad) ? targetYawRad : 0,
        speedMps: 0,
      };
    }

    // Guard against NaN / Infinity poisoning the Rapier WASM world
    if (
      !Number.isFinite(dtSec) ||
      !Number.isFinite(targetX) ||
      !Number.isFinite(targetZ) ||
      !Number.isFinite(targetYawRad)
    ) {
      const pos = this.robotBody.translation();
      const rot = this.robotBody.rotation();
      return {
        x: pos.x,
        y: 0,
        z: pos.z,
        yawRad: wrapAngleRad(2 * Math.atan2(rot.y, rot.w)),
        speedMps: 0,
      };
    }

    const dt = Math.min(Math.max(dtSec, 1 / 240), 1 / 25);
    const prevBodyPos = this.mode === 'physics' ? this.robotBody.translation() : null;
    const hasFiniteVel =
      useDirectVelocity &&
      Number.isFinite(targetVxThree) &&
      Number.isFinite(targetVzThree) &&
      Number.isFinite(targetOmegaRad);

    let directVelActive = false;

    if (this.mode === 'physics') {
      let didTeleport = false;
      if (!this.hasPrevTarget) {
        this.teleportRobot(targetX, targetZ, targetYawRad);
        didTeleport = true;
      } else {
        const jumpDist = Math.hypot(targetX - this.prevTargetX, targetZ - this.prevTargetZ);
        if (jumpDist > 1.2) {
          // Teleport detected (e.g. robot reset or Auton start from NT4)
          this.teleportRobot(targetX, targetZ, targetYawRad);
          didTeleport = true;
        } else if (!hasFiniteVel) {
          // Apply incremental WPILib delta to goal (for exact NT4 Auton / legacy tracking)
          this.goalX += targetX - this.prevTargetX;
          this.goalZ += targetZ - this.prevTargetZ;
          this.goalYaw = wrapAngleRad(this.goalYaw + wrapAngleRad(targetYawRad - this.prevTargetYaw));
        }
        this.prevTargetX = targetX;
        this.prevTargetZ = targetZ;
        this.prevTargetYaw = targetYawRad;
      }

      if (!didTeleport) {
        const pos = this.robotBody.translation();
        const rot = this.robotBody.rotation();
        const currentYaw = 2 * Math.atan2(rot.y, rot.w);

        const maxLinSpeed = 6.5;
        const maxAngSpeed = 7.5;

        let vx: number;
        let vz: number;
        let vyaw: number;

        if (hasFiniteVel) {
          directVelActive = true;
          vx = targetVxThree!;
          vz = targetVzThree!;
          const speed = Math.hypot(vx, vz);
          if (speed > maxLinSpeed) {
            vx = (vx / speed) * maxLinSpeed;
            vz = (vz / speed) * maxLinSpeed;
          }
          // Drive at exact angular velocity while smoothly correcting any collision yaw drift
          // toward targetYawRad (convex combination: 10 * dt <= 0.40, zero overshoot at 25-240 FPS)
          const predictedYaw = wrapAngleRad(currentYaw + targetOmegaRad! * dt);
          const yawDrift = wrapAngleRad(targetYawRad - predictedYaw);
          const kpYawSync = 10.0;
          vyaw = Math.max(
            -maxAngSpeed,
            Math.min(maxAngSpeed, targetOmegaRad! + yawDrift * kpYawSync),
          );
        } else {
          // Proportional velocity controller toward goal (with crisp response + realistic force)
          const errX = this.goalX - pos.x;
          const errZ = this.goalZ - pos.z;
          const errYaw = wrapAngleRad(this.goalYaw - currentYaw);

          const kpLinear = 16.0;
          const kpAngular = 14.0;

          vx = errX * kpLinear;
          vz = errZ * kpLinear;
          const speed = Math.hypot(vx, vz);
          if (speed > maxLinSpeed) {
            vx = (vx / speed) * maxLinSpeed;
            vz = (vz / speed) * maxLinSpeed;
          }
          vyaw = Math.max(-maxAngSpeed, Math.min(maxAngSpeed, errYaw * kpAngular));
        }

        this.robotBody.setLinvel({ x: vx, y: 0, z: vz }, true);
        this.robotBody.setAngvel({ x: 0, y: vyaw, z: 0 }, true);
        this.robotBody.wakeUp();
      }
    } else {
      // Keep prevTarget updated while in visual mode
      this.prevTargetX = targetX;
      this.prevTargetZ = targetZ;
      this.prevTargetYaw = targetYawRad;
      this.hasPrevTarget = true;
    }

    this.world.timestep = dt;
    this.world.step();

    if (this.mode === 'physics') {
      const pos = this.robotBody.translation();
      const rot = this.robotBody.rotation();
      const yawRad = wrapAngleRad(2 * Math.atan2(rot.y, rot.w));
      const actualSpeed =
        prevBodyPos && dt > 0
          ? Math.hypot(pos.x - prevBodyPos.x, pos.z - prevBodyPos.z) / dt
          : 0;

      if (directVelActive) {
        // Keep proportional goal synced to physical body so switching to AUTON has zero jump
        this.goalX = pos.x;
        this.goalZ = pos.z;
        this.goalYaw = yawRad;
      } else {
        // Anti-windup: generous 0.45 m cap allows full 4.8-5.5 m/s without throttling while
        // preventing sticky windup when blocked by a wall or stage pillar
        const lagX = this.goalX - pos.x;
        const lagZ = this.goalZ - pos.z;
        const lagDist = Math.hypot(lagX, lagZ);
        const maxLag = 0.45;
        if (lagDist > maxLag) {
          this.goalX = pos.x + (lagX / lagDist) * maxLag;
          this.goalZ = pos.z + (lagZ / lagDist) * maxLag;
        }
      }

      return { x: pos.x, y: 0, z: pos.z, yawRad, speedMps: actualSpeed };
    }

    return { x: targetX, y: 0, z: targetZ, yawRad: targetYawRad };
  }

  public getGamePieceTransforms(): Array<{
    id: string;
    kind: 'note' | 'cube';
    position: Vec3;
    quaternion: { x: number; y: number; z: number; w: number };
  }> {
    return this.pieces.map((p) => {
      const t = p.body.translation();
      const r = p.body.rotation();
      return {
        id: p.id,
        kind: p.kind,
        position: { x: t.x, y: t.y, z: t.z },
        quaternion: { x: r.x, y: r.y, z: r.z, w: r.w },
      };
    });
  }

  public getGamePieceSnapshots(): GamePieceSnapshot[] {
    const snapshots: GamePieceSnapshot[] = [];
    for (const p of this.pieces) {
      if (!this.isGamePieceActive(p.id)) continue;
      const t = p.body.translation();
      // Filter hidden/parked y = -10 pieces cleanly
      if (t.y < -1.0) continue;
      const v = p.body.linvel();
      const wpi = threeToWpi(t.x, t.y, t.z);
      const displacement = Math.hypot(t.x - p.spawnThree.x, t.z - p.spawnThree.z);
      snapshots.push({
        id: p.id,
        kind: p.kind,
        massKg: p.massKg,
        wpiPosition: wpi,
        threePosition: { x: t.x, y: t.y, z: t.z },
        speed: Math.hypot(v.x, v.y, v.z),
        displacementFromSpawn: displacement,
      });
    }
    return snapshots;
  }
}
