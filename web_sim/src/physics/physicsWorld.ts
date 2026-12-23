import RAPIER from '@dimforge/rapier3d-compat';
import {
  FIELD_HALF_LENGTH_M,
  FIELD_HALF_WIDTH_M,
  GAME_PIECE_SPAWNS,
  ROBOT_BUMPER_HALF_M,
  ROBOT_MASS_KG,
  STAGE_PILLAR_SPAWNS,
} from '../core/constants';
import { threeToWpi, wpiToThree, wrapAngleRad } from '../core/axisConverter';
import type { GamePieceSnapshot, SimMode, Vec3 } from '../core/types';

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
  private world!: RAPIER.World;
  private robotBody!: RAPIER.RigidBody;
  private robotCollider!: RAPIER.Collider;
  private pieces: GamePieceBody[] = [];
  private mode: SimMode = 'visual';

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
    this.world = new RAPIER.World({ x: 0.0, y: -9.81, z: 0.0 });
    this.buildStaticArena();
    this.buildRobotBody(initialX, initialZ, initialYawRad);
    this.buildGamePieces();
    this.setMode('visual');
    this.initialized = true;
  }

  public isReady(): boolean {
    return this.initialized;
  }

  private buildStaticArena(): void {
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

    // 3. Midfield stage truss pillars (symmetric, outside center lane)
    for (const pillar of STAGE_PILLAR_SPAWNS) {
      const pos = wpiToThree(pillar.wpiX, pillar.wpiY, 0);
      const pb = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      const pc = RAPIER.ColliderDesc.cuboid(0.18, 1.1, 0.18)
        .setTranslation(pos.x, 1.1, pos.z)
        .setFriction(0.25)
        .setRestitution(0.15);
      this.world.createCollider(pc, pb);
    }
  }

  private buildRobotBody(x: number, z: number, yawRad: number): void {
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
    if (!this.initialized) return;

    if (mode === 'visual') {
      // Disable robot collider/body in Visual-Only mode so robot passes through pieces & walls
      this.robotCollider.setEnabled(false);
      this.robotBody.setEnabled(false);
    } else {
      // Enable physics body at current visual pose (clamped just inside arena walls)
      if (currentVisualPose) {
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
    if (!this.initialized) return;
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
    if (!this.initialized) return;
    for (const p of this.pieces) {
      p.body.setTranslation(p.spawnThree, true);
      p.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      p.body.wakeUp();
    }
  }

  /**
   * Advances physics world by `dtSec`.
   * In Physics mode, drives the dynamic 55 kg robot body toward WPILib target pose via velocity tracking
   * so real wall collisions stop the robot and 5 kg game pieces scatter realistically.
   */
  public step(
    dtSec: number,
    targetX: number,
    targetZ: number,
    targetYawRad: number,
  ): PhysicsRobotPose {
    if (!this.initialized) {
      return { x: targetX, y: 0, z: targetZ, yawRad: targetYawRad };
    }

    const dt = Math.min(Math.max(dtSec, 1 / 240), 1 / 25);

    if (this.mode === 'physics') {
      if (!this.hasPrevTarget) {
        this.teleportRobot(targetX, targetZ, targetYawRad);
      } else {
        const jumpDist = Math.hypot(targetX - this.prevTargetX, targetZ - this.prevTargetZ);
        if (jumpDist > 1.2) {
          // Teleport detected (e.g. robot reset from NT4)
          this.teleportRobot(targetX, targetZ, targetYawRad);
        } else {
          // Apply incremental WPILib delta to goal
          this.goalX += targetX - this.prevTargetX;
          this.goalZ += targetZ - this.prevTargetZ;
          this.goalYaw = wrapAngleRad(this.goalYaw + wrapAngleRad(targetYawRad - this.prevTargetYaw));
        }
        this.prevTargetX = targetX;
        this.prevTargetZ = targetZ;
        this.prevTargetYaw = targetYawRad;
      }

      const pos = this.robotBody.translation();
      const rot = this.robotBody.rotation();
      const currentYaw = 2 * Math.atan2(rot.y, rot.w);

      // Proportional velocity controller toward goal (with crisp response + realistic force)
      const errX = this.goalX - pos.x;
      const errZ = this.goalZ - pos.z;
      const errYaw = wrapAngleRad(this.goalYaw - currentYaw);

      const kpLinear = 16.0;
      const kpAngular = 14.0;
      const maxLinSpeed = 6.5;
      const maxAngSpeed = 6.0;

      let vx = errX * kpLinear;
      let vz = errZ * kpLinear;
      const speed = Math.hypot(vx, vz);
      if (speed > maxLinSpeed) {
        vx = (vx / speed) * maxLinSpeed;
        vz = (vz / speed) * maxLinSpeed;
      }
      const vyaw = Math.max(-maxAngSpeed, Math.min(maxAngSpeed, errYaw * kpAngular));

      this.robotBody.setLinvel({ x: vx, y: 0, z: vz }, true);
      this.robotBody.setAngvel({ x: 0, y: vyaw, z: 0 }, true);
      this.robotBody.wakeUp();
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

      // Anti-windup: if a wall or stage pillar blocked the robot, keep goal close to actual body
      const lagX = this.goalX - pos.x;
      const lagZ = this.goalZ - pos.z;
      const lagDist = Math.hypot(lagX, lagZ);
      const maxLag = 0.18;
      if (lagDist > maxLag) {
        this.goalX = pos.x + (lagX / lagDist) * maxLag;
        this.goalZ = pos.z + (lagZ / lagDist) * maxLag;
      }

      return { x: pos.x, y: 0, z: pos.z, yawRad };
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
    return this.pieces.map((p) => {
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
}
