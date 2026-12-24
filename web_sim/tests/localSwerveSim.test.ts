import { describe, expect, it } from 'vitest';
import { DEFAULT_ROBOT_X, DEFAULT_ROBOT_Y } from '../src/core/constants';
import { LocalSwerveSim } from '../src/core/localSwerveSim';

describe('LocalSwerveSim — MAXSwerve fallback kinematics', () => {
  it('drives forward (+vx) along +X without drifting in Y or heading', () => {
    const sim = new LocalSwerveSim();
    for (let i = 0; i < 50; i++) {
      sim.step({ vx: 2.5, vy: 0, omega: 0, fieldRelative: true }, 0.02);
    }
    const t = sim.getTelemetry();
    expect(t.x).toBeGreaterThan(DEFAULT_ROBOT_X + 2.0);
    expect(t.y).toBeCloseTo(DEFAULT_ROBOT_Y, 2);
    expect(t.headingDeg).toBeCloseTo(0, 1);
    for (const m of t.modules) {
      expect(Math.abs(m.speedMps)).toBeGreaterThan(2.0);
    }
  });

  it('strafes left (+vy) along +Y', () => {
    const sim = new LocalSwerveSim();
    for (let i = 0; i < 50; i++) {
      sim.step({ vx: 0, vy: 2.5, omega: 0, fieldRelative: true }, 0.02);
    }
    const t = sim.getTelemetry();
    // Initial 0°->90° azimuth slew creates tiny transient (<0.08m), then steady-state vx converges to 0
    expect(Math.abs(t.x - DEFAULT_ROBOT_X)).toBeLessThan(0.1);
    expect(t.vx).toBeCloseTo(0, 2);
    expect(t.y).toBeGreaterThan(DEFAULT_ROBOT_Y + 1.8);
    expect(t.headingDeg).toBeCloseTo(0, 1);
  });

  it('rotates counter-clockwise (+omega) increasing headingDeg positively', () => {
    const sim = new LocalSwerveSim();
    for (let i = 0; i < 50; i++) {
      sim.step({ vx: 0, vy: 0, omega: 1.5, fieldRelative: true }, 0.02);
    }
    const t = sim.getTelemetry();
    expect(t.headingDeg).toBeGreaterThan(60);
    expect(t.x).toBeCloseTo(DEFAULT_ROBOT_X, 2);
    expect(t.y).toBeCloseTo(DEFAULT_ROBOT_Y, 2);
  });

  it('distinguishes field-relative vs robot-relative driving when rotated 90 degrees', () => {
    const fieldRel = new LocalSwerveSim();
    fieldRel.reset(4.0, 4.0, 90);
    for (let i = 0; i < 50; i++) {
      fieldRel.step({ vx: 2.0, vy: 0, omega: 0, fieldRelative: true }, 0.02);
    }
    // Field-relative +vx still moves in +X regardless of 90° heading
    expect(fieldRel.getTelemetry().x).toBeGreaterThan(5.4);
    expect(fieldRel.getTelemetry().y).toBeCloseTo(4.0, 1);

    const robotRel = new LocalSwerveSim();
    robotRel.reset(4.0, 4.0, 90);
    for (let i = 0; i < 50; i++) {
      robotRel.step({ vx: 2.0, vy: 0, omega: 0, fieldRelative: false }, 0.02);
    }
    // Robot-relative +vx when facing +90° (pointing +Y) moves in +Y!
    expect(robotRel.getTelemetry().y).toBeGreaterThan(5.4);
    expect(robotRel.getTelemetry().x).toBeCloseTo(4.0, 1);
  });

  it('resets pose and zeroes velocities cleanly', () => {
    const sim = new LocalSwerveSim();
    for (let i = 0; i < 25; i++) {
      sim.step({ vx: 3.0, vy: 1.5, omega: 1.0, fieldRelative: true }, 0.02);
    }
    sim.reset(2.0, 4.115, 0);
    const t = sim.getTelemetry();
    expect(t.x).toBe(2.0);
    expect(t.y).toBe(4.115);
    expect(t.headingDeg).toBe(0);
    expect(t.vx).toBe(0);
    expect(t.vy).toBe(0);
    expect(t.omegaDegPerSec).toBe(0);
  });

  it('defaults to physics mode and swerve-robot (fieldRelative=false), and preserves toggling to visual mode', () => {
    const sim = new LocalSwerveSim();
    expect(sim.getTelemetry().mode).toBe('physics');
    expect(sim.getDriveMode()).toBe('swerve-robot');
    expect(sim.getTelemetry().fieldRelative).toBe(false);
    sim.setMode('visual');
    expect(sim.getTelemetry().mode).toBe('visual');
    sim.setMode('physics');
    expect(sim.getTelemetry().mode).toBe('physics');
  });
});
