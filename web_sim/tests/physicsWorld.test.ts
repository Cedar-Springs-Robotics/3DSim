import { describe, expect, it } from 'vitest';
import {
  BLUE_AMP_WPI,
  DEFAULT_ROBOT_X,
  DEFAULT_ROBOT_Y,
  STAGE_PILLAR_SPAWNS,
} from '../src/core/constants';
import { threeToWpi, wpiToThree } from '../src/core/axisConverter';
import { PhysicsWorld } from '../src/physics/physicsWorld';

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
});
