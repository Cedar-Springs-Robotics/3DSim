import { describe, expect, it } from 'vitest';
import {
  BLUE_AMP_WPI,
  DEFAULT_ROBOT_X,
  DEFAULT_ROBOT_Y,
  STAGE_PILLAR_SPAWNS,
} from '../src/core/constants';
import {
  threeToWpi,
  threeYawRadToWpiHeadingDeg,
  wpiHeadingToThreeYawRad,
  wpiToThree,
} from '../src/core/axisConverter';
import { LocalSwerveSim } from '../src/core/localSwerveSim';
import type { DriveCommand } from '../src/core/types';
import { type PhysicsRobotPose, PhysicsWorld } from '../src/physics/physicsWorld';

describe('PhysicsWorld — Rapier3D Visual-Only vs Physics-Interaction', () => {
  it('pushes a 5 kg game piece in Physics mode and stops at perimeter walls', async () => {
    const start = wpiToThree(DEFAULT_ROBOT_X, DEFAULT_ROBOT_Y, 0);
    const phys = new PhysicsWorld();
    await phys.init(start.x, start.z, 0);
    phys.setMode('physics', { x: start.x, y: 0, z: start.z, yawRad: 0 });

    // Drive straight forward from wx=2.0 toward wx=5.0 (colliding with note-start-center at wx=3.65)
    let wx = DEFAULT_ROBOT_X;
    for (let i = 0; i < 90; i++) {
      wx += 0.04; // 2.4 m/s at 60 Hz
      const target = wpiToThree(wx, DEFAULT_ROBOT_Y, 0);
      phys.step(1 / 60, target.x, target.z, 0);
    }

    const pieces = phys.getGamePieceSnapshots();
    const centerNote = pieces.find((p) => p.id === 'note-start-center')!;
    expect(centerNote).toBeDefined();
    expect(centerNote.massKg).toBe(5.0);
    expect(centerNote.displacementFromSpawn).toBeGreaterThan(0.5);

    // Reset pieces and verify displacement returns to ~0
    phys.resetGamePieces();
    const afterReset = phys.getGamePieceSnapshots().find((p) => p.id === 'note-start-center')!;
    expect(afterReset.displacementFromSpawn).toBeLessThan(0.01);

    // Now drive backward straight into the Blue wall (wx=0) and verify robot is physically blocked!
    phys.teleportRobot(start.x, start.z, 0);
    let wallWx = DEFAULT_ROBOT_X;
    let lastPose = { x: start.x, y: 0, z: start.z, yawRad: 0 };
    for (let i = 0; i < 120; i++) {
      wallWx -= 0.05; // tries to push way past wx=0 down to wx=-4.0
      const target = wpiToThree(wallWx, DEFAULT_ROBOT_Y, 0);
      lastPose = phys.step(1 / 60, target.x, target.z, 0);
    }
    const renderedWpi = threeToWpi(lastPose.x, 0, lastPose.z);
    // Robot center must stay inside the Blue wall (bumper half-width is 0.43 m)
    expect(renderedWpi.x).toBeGreaterThan(0.35);
  });

  it('reliably pushes note-start-center > 1.5 m across 3 consecutive post-reset trials without riding over it', async () => {
    const start = wpiToThree(DEFAULT_ROBOT_X, DEFAULT_ROBOT_Y, 0);
    const phys = new PhysicsWorld();
    await phys.init(start.x, start.z, 0);
    phys.setMode('physics', { x: start.x, y: 0, z: start.z, yawRad: 0 });

    const speedsMps = [2.8, 3.8, 4.2];
    for (let trial = 0; trial < 3; trial++) {
      phys.resetGamePieces();
      phys.teleportRobot(start.x, start.z, 0);
      // Let settled pieces rest for a few frames just like real interactive reset
      for (let settle = 0; settle < 12; settle++) {
        phys.step(1 / 60, start.x, start.z, 0);
      }

      let wx = DEFAULT_ROBOT_X;
      const stepDx = speedsMps[trial] / 60;
      for (let i = 0; i < 95; i++) {
        wx += stepDx;
        const target = wpiToThree(wx, DEFAULT_ROBOT_Y, 0);
        phys.step(1 / 60, target.x, target.z, 0);
      }

      const centerNote = phys.getGamePieceSnapshots().find((p) => p.id === 'note-start-center')!;
      expect(centerNote.displacementFromSpawn).toBeGreaterThan(1.5);
      // Note must stay upright on carpet, never squished below floor
      expect(centerNote.threePosition.y).toBeGreaterThan(0.04);
    }
  });

  it('passes cleanly through game pieces in Visual-Only mode without moving them', async () => {
    const start = wpiToThree(DEFAULT_ROBOT_X, DEFAULT_ROBOT_Y, 0);
    const phys = new PhysicsWorld();
    await phys.init(start.x, start.z, 0);
    phys.setMode('visual', { x: start.x, y: 0, z: start.z, yawRad: 0 });

    let wx = DEFAULT_ROBOT_X;
    for (let i = 0; i < 90; i++) {
      wx += 0.04;
      const target = wpiToThree(wx, DEFAULT_ROBOT_Y, 0);
      phys.step(1 / 60, target.x, target.z, 0);
    }

    const centerNote = phys.getGamePieceSnapshots().find((p) => p.id === 'note-start-center')!;
    expect(centerNote.displacementFromSpawn).toBeLessThan(0.02);
    phys.dispose();
  });

  it('guards NaN/Infinity inputs, collides with Speaker subwoofer & Amp cabinet, filters hidden pieces, and disposes cleanly', async () => {
    const start = wpiToThree(DEFAULT_ROBOT_X, DEFAULT_ROBOT_Y, 0);
    const phys = new PhysicsWorld();
    await phys.init(start.x, start.z, 0);
    phys.setMode('physics', { x: start.x, y: 0, z: start.z, yawRad: 0 });

    // 1. NaN/Infinity guards never poison Rapier pose
    phys.teleportRobot(Number.NaN, Number.POSITIVE_INFINITY, Number.NaN);
    const safePose = phys.step(Number.NaN, Number.NaN, Number.NEGATIVE_INFINITY, Number.NaN);
    expect(Number.isFinite(safePose.x)).toBe(true);
    expect(Number.isFinite(safePose.z)).toBe(true);

    // 2. Blue Speaker subwoofer (protrudes x=0..0.95m) physically blocks robot before wall x=0
    let wx = DEFAULT_ROBOT_X;
    let lastPose = { x: start.x, y: 0, z: start.z, yawRad: 0 };
    for (let i = 0; i < 100; i++) {
      wx -= 0.04;
      const t = wpiToThree(wx, DEFAULT_ROBOT_Y, 0);
      lastPose = phys.step(1 / 60, t.x, t.z, 0);
    }
    const subBlockedWpi = threeToWpi(lastPose.x, 0, lastPose.z);
    // Subwoofer extends to 0.95m + robot half-bumper 0.43m = 1.38m
    expect(subBlockedWpi.x).toBeGreaterThan(1.25);

    // 3. Blue Amp cabinet on Left wall (x=2.4, y=8.04..8.23) physically blocks robot
    const ampStart = wpiToThree(BLUE_AMP_WPI.x, 6.8, 0);
    phys.teleportRobot(ampStart.x, ampStart.z, Math.PI / 2);
    let wy = 6.8;
    for (let i = 0; i < 90; i++) {
      wy += 0.04;
      const t = wpiToThree(BLUE_AMP_WPI.x, wy, 0);
      lastPose = phys.step(1 / 60, t.x, t.z, Math.PI / 2);
    }
    const ampBlockedWpi = threeToWpi(lastPose.x, 0, lastPose.z);
    expect(ampBlockedWpi.y).toBeLessThan(7.72);

    // 4. Hidden/parked game pieces (y = -10) are filtered from getGamePieceSnapshots()
    expect(phys.getGamePieceSnapshots()).toHaveLength(10);
    phys.hideGamePiece('note-start-center');
    const afterHide = phys.getGamePieceSnapshots();
    expect(afterHide).toHaveLength(9);
    expect(afterHide.find((p) => p.id === 'note-start-center')).toBeUndefined();

    // 5. dispose() frees WASM world cleanly and allows safe re-init
    phys.dispose();
    expect(phys.isReady()).toBe(false);
    await phys.init(start.x, start.z, 0);
    expect(phys.isReady()).toBe(true);
    phys.dispose();
  });

  it('defaults to physics mode on init and solidly blocks robot at Stage Truss pillar, Speaker subwoofer, Amp cabinet, and pushes 5 kg Note > 1.5 m', async () => {
    const start = wpiToThree(DEFAULT_ROBOT_X, DEFAULT_ROBOT_Y, 0);
    const phys = new PhysicsWorld();
    await phys.init(start.x, start.z, 0);
    // Notice: NO setMode('physics') call — PhysicsWorld MUST default to 'physics' out of the box!

    // 1. Drive straight into Blue Stage Truss pillar at (5.15, 1.98)
    const blueRightPillar = STAGE_PILLAR_SPAWNS.find((p) => p.id === 'stage-blue-right')!;
    expect(blueRightPillar).toBeDefined();
    expect(blueRightPillar.wpiX).toBeCloseTo(5.15, 3);
    expect(blueRightPillar.wpiY).toBeCloseTo(1.98, 3);

    const pillarApproach = wpiToThree(3.8, blueRightPillar.wpiY, 0);
    phys.teleportRobot(pillarApproach.x, pillarApproach.z, 0);
    let px = 3.8;
    let lastPose = { x: pillarApproach.x, y: 0, z: pillarApproach.z, yawRad: 0 };
    for (let i = 0; i < 120; i++) {
      px += 0.04; // drives straight through x=5.15 up to x=8.60
      const t = wpiToThree(px, blueRightPillar.wpiY, 0);
      lastPose = phys.step(1 / 60, t.x, t.z, 0);
    }
    const pillarBlockedWpi = threeToWpi(lastPose.x, 0, lastPose.z);
    const distToPillar = Math.hypot(
      pillarBlockedWpi.x - blueRightPillar.wpiX,
      pillarBlockedWpi.y - blueRightPillar.wpiY,
    );
    // Robot half-bumper (0.43 m) + pillar half-extent (0.19 m) = 0.62 m -> must stop cleanly outside (>= 0.45 m)
    expect(distToPillar).toBeGreaterThanOrEqual(0.45);
    expect(pillarBlockedWpi.x).toBeLessThan(blueRightPillar.wpiX - 0.45);

    // 2. Drive straight into Blue Speaker subwoofer (x = 0..0.95 m, y = 4.115 m)
    phys.teleportRobot(start.x, start.z, 0);
    let sx = DEFAULT_ROBOT_X;
    for (let i = 0; i < 100; i++) {
      sx -= 0.04;
      const t = wpiToThree(sx, DEFAULT_ROBOT_Y, 0);
      lastPose = phys.step(1 / 60, t.x, t.z, 0);
    }
    const speakerBlockedWpi = threeToWpi(lastPose.x, 0, lastPose.z);
    expect(speakerBlockedWpi.x).toBeGreaterThan(1.25);

    // 3. Drive straight into Blue Amp cabinet (x = 2.4 m, y = 8.04..8.23 m)
    const ampApproach = wpiToThree(BLUE_AMP_WPI.x, 6.8, 0);
    phys.teleportRobot(ampApproach.x, ampApproach.z, Math.PI / 2);
    let ay = 6.8;
    for (let i = 0; i < 90; i++) {
      ay += 0.04;
      const t = wpiToThree(BLUE_AMP_WPI.x, ay, 0);
      lastPose = phys.step(1 / 60, t.x, t.z, Math.PI / 2);
    }
    const ampBlockedWpi = threeToWpi(lastPose.x, 0, lastPose.z);
    expect(ampBlockedWpi.y).toBeLessThan(7.72);

    // 4. Drive straight into 5 kg orange Note (note-start-center at x=3.65, y=4.115) -> pushes > 1.5 m
    phys.resetGamePieces();
    phys.teleportRobot(start.x, start.z, 0);
    for (let settle = 0; settle < 10; settle++) {
      phys.step(1 / 60, start.x, start.z, 0);
    }
    let nx = DEFAULT_ROBOT_X;
    for (let i = 0; i < 95; i++) {
      nx += 3.8 / 60;
      const t = wpiToThree(nx, DEFAULT_ROBOT_Y, 0);
      phys.step(1 / 60, t.x, t.z, 0);
    }
    const pushedNote = phys.getGamePieceSnapshots().find((p) => p.id === 'note-start-center')!;
    expect(pushedNote.massKg).toBe(5.0);
    expect(pushedNote.displacementFromSpawn).toBeGreaterThan(1.5);

    phys.dispose();
  });

  it('eliminates invisible-wall clamping after 3 s Stage Truss pillar ram and reaches all 4 field corners at 60 FPS and 170 FPS', async () => {
    const blueRightPillar = STAGE_PILLAR_SPAWNS.find((p) => p.id === 'stage-blue-right')!;

    for (const fps of [60, 170]) {
      const dt = 1 / fps;
      const localSim = new LocalSwerveSim();
      localSim.setDriveMode('swerve-field');
      localSim.setSpeedProfile('standard'); // 4.8 m/s
      localSim.reset(3.8, blueRightPillar.wpiY, 0);

      const startThree = wpiToThree(3.8, blueRightPillar.wpiY, 0);
      const phys = new PhysicsWorld();
      await phys.init(startThree.x, startThree.z, 0);

      let peakSpeedMps = 0;

      const stepIntegrated = (cmd: DriveCommand, durationSec: number) => {
        const steps = Math.round(durationSec * fps);
        let pose: PhysicsRobotPose = { x: startThree.x, y: 0, z: startThree.z, yawRad: 0, speedMps: 0 };
        for (let i = 0; i < steps; i++) {
          const tel = localSim.step(cmd, dt);
          const targetPos = wpiToThree(tel.x, tel.y, 0);
          const targetYawRad = wpiHeadingToThreeYawRad(tel.headingDeg);
          pose = phys.step(
            dt,
            targetPos.x,
            targetPos.z,
            targetYawRad,
            tel.vx,
            -tel.vy,
            (tel.omegaDegPerSec * Math.PI) / 180,
            true,
          );
          const wpi = threeToWpi(pose.x, 0, pose.z);
          const headingDeg = threeYawRadToWpiHeadingDeg(pose.yawRad);
          localSim.syncPose(wpi.x, wpi.y, headingDeg);
          if (pose.speedMps !== undefined && pose.speedMps > peakSpeedMps) {
            peakSpeedMps = pose.speedMps;
          }
        }
        return threeToWpi(pose.x, 0, pose.z);
      };

      // 1. Ram straight into Blue Stage Truss pillar (5.15, 1.98) for 3 full seconds at 4.8 m/s
      //    (Previously drove LocalSwerveSim all the way to Red wall clamp 16.03 m, causing permanent invisible wall!)
      const blocked = stepIntegrated(
        { vx: 4.8, vy: 0, omega: 0, fieldRelative: true, driveMode: 'swerve-field' },
        3.0,
      );
      const distToPillar = Math.hypot(
        blocked.x - blueRightPillar.wpiX,
        blocked.y - blueRightPillar.wpiY,
      );
      expect(distToPillar).toBeGreaterThanOrEqual(0.45);
      expect(blocked.x).toBeLessThan(blueRightPillar.wpiX - 0.45);
      // LocalSwerveSim must remain synced near the pillar, NOT wound up to 16.03 m!
      expect(localSim.getTelemetry().x).toBeLessThan(5.0);

      // 2. Strafe around the pillar into the clear center lane (wy ~ 4.1 m)
      const cleared = stepIntegrated(
        { vx: -1.5, vy: 4.8, omega: 0, fieldRelative: true, driveMode: 'swerve-field' },
        0.75,
      );
      expect(cleared.y).toBeGreaterThan(3.4);

      // 3. Drive all the way across the 16.46 m field to far Red-Left corner (wx > 14.5, wy > 6.8)
      const midRed = stepIntegrated(
        { vx: 4.8, vy: 0, omega: 0, fieldRelative: true, driveMode: 'swerve-field' },
        2.6,
      );
      expect(midRed.x).toBeGreaterThan(14.5);
      // Full speed achieved with zero ~2.88 m/s lag throttling at both 60 FPS and 170 FPS!
      expect(peakSpeedMps).toBeGreaterThan(4.4);

      const redLeft = stepIntegrated(
        { vx: 2.0, vy: 4.8, omega: 0, fieldRelative: true, driveMode: 'swerve-field' },
        1.2,
      );
      expect(redLeft.x).toBeGreaterThan(14.5);
      expect(redLeft.y).toBeGreaterThan(6.8);

      // 4. Drive down the Red wing (clearing Red Speaker subwoofer at x=15.51..16.46) to far Red-Right corner (wx > 14.5, wy < 1.5)
      stepIntegrated(
        { vx: -3.5, vy: 0, omega: 0, fieldRelative: true, driveMode: 'swerve-field' },
        0.35,
      );
      const redRight = stepIntegrated(
        { vx: 0.2, vy: -4.8, omega: 0, fieldRelative: true, driveMode: 'swerve-field' },
        2.0,
      );
      expect(redRight.x).toBeGreaterThan(14.5);
      expect(redRight.y).toBeLessThan(1.5);

      // 5. Drive back along the Right lane to Blue-Right corner (wx < 2.0, wy < 1.5)
      const blueRight = stepIntegrated(
        { vx: -4.8, vy: -0.5, omega: 0, fieldRelative: true, driveMode: 'swerve-field' },
        3.5,
      );
      expect(blueRight.x).toBeLessThan(2.0);
      expect(blueRight.y).toBeLessThan(1.5);

      // 6. Drive up the Blue wing (clearing Blue Speaker subwoofer at x=0..0.95) to Blue-Left corner (wx < 2.2, wy > 6.8)
      stepIntegrated(
        { vx: 3.5, vy: 0, omega: 0, fieldRelative: true, driveMode: 'swerve-field' },
        0.35,
      );
      const blueLeft = stepIntegrated(
        { vx: -0.1, vy: 4.8, omega: 0, fieldRelative: true, driveMode: 'swerve-field' },
        2.0,
      );
      expect(blueLeft.x).toBeLessThan(2.2);
      expect(blueLeft.y).toBeGreaterThan(6.8);

      phys.dispose();
    }
  });

  it('navigates freely across the full field after obstacle collision in Swerve Robot (86.1 deg), Arcade, and Tank modes', async () => {
    const dt = 1 / 120;

    // 1. Swerve Robot mode starting at 86.1 deg heading ramming into Blue Amp, then strafing +X all the way to Red wing
    {
      const localSim = new LocalSwerveSim();
      localSim.setDriveMode('swerve-robot');
      localSim.setSpeedProfile('standard');
      localSim.reset(BLUE_AMP_WPI.x, 7.0, 86.1);

      const startThree = wpiToThree(BLUE_AMP_WPI.x, 7.0, 0);
      const phys = new PhysicsWorld();
      await phys.init(startThree.x, startThree.z, wpiHeadingToThreeYawRad(86.1));

      const drive = (cmd: DriveCommand, sec: number) => {
        const steps = Math.round(sec / dt);
        let pose = { x: startThree.x, y: 0, z: startThree.z, yawRad: 0 };
        for (let i = 0; i < steps; i++) {
          const tel = localSim.step(cmd, dt);
          const tp = wpiToThree(tel.x, tel.y, 0);
          const tyaw = wpiHeadingToThreeYawRad(tel.headingDeg);
          pose = phys.step(dt, tp.x, tp.z, tyaw, tel.vx, -tel.vy, (tel.omegaDegPerSec * Math.PI) / 180, true);
          const wpi = threeToWpi(pose.x, 0, pose.z);
          localSim.syncPose(wpi.x, wpi.y, threeYawRadToWpiHeadingDeg(pose.yawRad));
        }
        return threeToWpi(pose.x, 0, pose.z);
      };

      // Ram forward (robot +X ~ field +Y at 86.1 deg) into Blue Amp for 2.5 s
      const ampBlocked = drive(
        { vx: 4.8, vy: 0, omega: 0, fieldRelative: false, driveMode: 'swerve-robot' },
        2.5,
      );
      expect(ampBlocked.y).toBeLessThan(7.72);

      // Back off slightly (robot -X -> field -Y) into clear lane, then strafe robot-right (vy = -4.8 -> field +X) to Red wing!
      drive({ vx: -3.5, vy: 0, omega: 0, fieldRelative: false, driveMode: 'swerve-robot' }, 0.9);
      const redSide = drive(
        { vx: 0, vy: -4.8, omega: 0, fieldRelative: false, driveMode: 'swerve-robot' },
        3.0,
      );
      expect(redSide.x).toBeGreaterThan(14.5);
      phys.dispose();
    }

    // 2. Arcade and Tank modes: ram Blue Stage Truss pillar for 2 s, reverse, turn, and drive across field
    for (const mode of ['arcade', 'tank'] as const) {
      const localSim = new LocalSwerveSim();
      localSim.setDriveMode(mode);
      localSim.setSpeedProfile('standard');
      localSim.reset(3.8, 1.98, 0);

      const startThree = wpiToThree(3.8, 1.98, 0);
      const phys = new PhysicsWorld();
      await phys.init(startThree.x, startThree.z, 0);

      const drive = (cmd: DriveCommand, sec: number) => {
        const steps = Math.round(sec / dt);
        let pose = { x: startThree.x, y: 0, z: startThree.z, yawRad: 0 };
        for (let i = 0; i < steps; i++) {
          const tel = localSim.step(cmd, dt);
          const tp = wpiToThree(tel.x, tel.y, 0);
          const tyaw = wpiHeadingToThreeYawRad(tel.headingDeg);
          pose = phys.step(dt, tp.x, tp.z, tyaw, tel.vx, -tel.vy, (tel.omegaDegPerSec * Math.PI) / 180, true);
          const wpi = threeToWpi(pose.x, 0, pose.z);
          localSim.syncPose(wpi.x, wpi.y, threeYawRadToWpiHeadingDeg(pose.yawRad));
        }
        return threeToWpi(pose.x, 0, pose.z);
      };

      const fwdCmd: DriveCommand =
        mode === 'arcade'
          ? { vx: 0, vy: 0, omega: 0, fieldRelative: false, driveMode: 'arcade', throttle: 1, turn: 0 }
          : { vx: 0, vy: 0, omega: 0, fieldRelative: false, driveMode: 'tank', leftTrack: 1, rightTrack: 1 };
      const revCmd: DriveCommand =
        mode === 'arcade'
          ? { vx: 0, vy: 0, omega: 0, fieldRelative: false, driveMode: 'arcade', throttle: -0.8, turn: 0 }
          : { vx: 0, vy: 0, omega: 0, fieldRelative: false, driveMode: 'tank', leftTrack: -0.8, rightTrack: -0.8 };
      const spinCcwCmd: DriveCommand =
        mode === 'arcade'
          ? { vx: 0, vy: 0, omega: 0, fieldRelative: false, driveMode: 'arcade', throttle: 0, turn: 0.65 }
          : { vx: 0, vy: 0, omega: 0, fieldRelative: false, driveMode: 'tank', leftTrack: -0.45, rightTrack: 0.45 };
      const spinCwCmd: DriveCommand =
        mode === 'arcade'
          ? { vx: 0, vy: 0, omega: 0, fieldRelative: false, driveMode: 'arcade', throttle: 0, turn: -0.65 }
          : { vx: 0, vy: 0, omega: 0, fieldRelative: false, driveMode: 'tank', leftTrack: 0.45, rightTrack: -0.45 };

      const blocked = drive(fwdCmd, 2.0);
      expect(blocked.x).toBeLessThan(4.75);

      // Reverse clear of pillar, turn toward open center lane (y ~ 4.1), align to 0 deg, and drive across field!
      drive(revCmd, 0.45);
      while (localSim.getTelemetry().headingDeg < 50) {
        drive(spinCcwCmd, 0.02);
      }
      drive(fwdCmd, 0.7);
      while (localSim.getTelemetry().headingDeg > 3) {
        drive(spinCwCmd, 0.02);
      }
      const across = drive(fwdCmd, 2.5);
      expect(across.x).toBeGreaterThan(13.5);
      phys.dispose();
    }
  });

  it('achieves full 4.8 m/s in proportional AUTON tracking mode at 170 FPS with zero transition jump from direct velocity', async () => {
    const fps = 170;
    const dt = 1 / fps;
    const start = wpiToThree(2.0, 4.115, 0);
    const phys = new PhysicsWorld();
    await phys.init(start.x, start.z, 0);

    // 1. Start in direct velocity mode (manual driving) for 0.5 s at 4.8 m/s
    let wx = 2.0;
    let lastPose: PhysicsRobotPose = { x: start.x, y: 0, z: start.z, yawRad: 0, speedMps: 0 };
    for (let i = 0; i < Math.round(0.5 * fps); i++) {
      wx += 4.8 * dt;
      const t = wpiToThree(wx, 4.115, 0);
      lastPose = phys.step(dt, t.x, t.z, 0, 4.8, 0, 0, true);
    }
    const poseBeforeSwitch = threeToWpi(lastPose.x, 0, lastPose.z);

    // 2. Switch seamlessly to proportional tracking mode (AUTON) at 170 FPS and verify zero jump + full 4.8 m/s speed
    let peakAutonSpeed = 0;
    for (let i = 0; i < Math.round(1.5 * fps); i++) {
      wx += 4.8 * dt;
      const t = wpiToThree(wx, 4.115, 0);
      const nextPose = phys.step(dt, t.x, t.z, 0);
      if (i === 0) {
        const jumpM = Math.hypot(nextPose.x - lastPose.x, nextPose.z - lastPose.z);
        expect(jumpM).toBeLessThan(0.1);
      }
      if (nextPose.speedMps !== undefined && nextPose.speedMps > peakAutonSpeed) {
        peakAutonSpeed = nextPose.speedMps;
      }
      lastPose = nextPose;
    }

    const poseAfterAuton = threeToWpi(lastPose.x, 0, lastPose.z);
    expect(poseAfterAuton.x - poseBeforeSwitch.x).toBeGreaterThan(6.5);
    expect(peakAutonSpeed).toBeGreaterThan(4.4);
    phys.dispose();
  });
});
