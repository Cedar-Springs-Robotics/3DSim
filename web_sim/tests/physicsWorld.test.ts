import { describe, expect, it } from 'vitest';
import { DEFAULT_ROBOT_X, DEFAULT_ROBOT_Y } from '../src/core/constants';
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
  });
});
