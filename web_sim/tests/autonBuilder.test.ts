import { describe, expect, it } from 'vitest';
import {
  exportCustomAutonToJava,
  sanitizeCustomWaypoints,
  STARTER_CUSTOM_AUTON,
  type CustomAutonWaypoint,
} from '../src/core/customAuton';
import { LocalMatchEngine } from '../src/core/localMatchEngine';
import { LocalSwerveSim } from '../src/core/localSwerveSim';

describe('Custom Autonomous Path Builder — Execution & WPILib Java Export', () => {
  it('sanitizes out-of-bounds coordinates and invalid actions safely', () => {
    const clean = sanitizeCustomWaypoints([
      { x: -5, y: 20, headingDeg: 250, action: 'shoot-speaker' },
      { x: Number.NaN, y: 4.115, headingDeg: -220, action: 'invalid' as unknown as 'move' },
    ]);
    expect(clean).toHaveLength(2);
    expect(clean[0].x).toBeGreaterThanOrEqual(0.43);
    expect(clean[0].y).toBeLessThanOrEqual(8.23 - 0.43);
    expect(clean[0].headingDeg).toBe(180);
    expect(clean[1].x).toBeCloseTo(2.0, 2);
    expect(clean[1].action).toBe('move');
  });

  it('executes a custom multi-waypoint autonomous path live and scores Speaker + 2nd Note + Leave Bonus', () => {
    const sim = new LocalSwerveSim();
    const match = new LocalMatchEngine();

    const start = match.startCustomAuton(STARTER_CUSTOM_AUTON, true);
    expect(match.isCustomAutonActive()).toBe(true);
    sim.reset(start.x, start.y, start.headingDeg);

    for (let i = 0; i < 755; i++) {
      const tel = sim.getTelemetry();
      const res = match.step(0.02, tel.x, tel.y, tel.headingDeg);
      if (res.autonDriveCmd) {
        sim.step(res.autonDriveCmd, 0.02);
      }
    }

    const st = match.getState();
    expect(st.phase).toBe('FINISHED');
    expect(st.speakerCount).toBe(2);
    expect(st.leaveBonus).toBe(true);
    expect(st.autoScore).toBe(12);
    expect(st.totalScore).toBe(12);
  });

  it('exports clean, ready-to-paste WPILib AutonEngine.java code for custom waypoints', () => {
    const waypoints: CustomAutonWaypoint[] = [
      { x: 1.6, y: 6.2, headingDeg: 90, action: 'move' },
      { x: 2.4, y: 7.45, headingDeg: 90, action: 'score-amp' },
      { x: 4.25, y: 4.78, headingDeg: 0, action: 'intake' },
      { x: 2.1, y: 4.8, headingDeg: 165, action: 'shoot-speaker' },
    ];
    const java = exportCustomAutonToJava(waypoints, true);
    expect(java).toContain('private static AutonRoutine buildCustomAuto()');
    expect(java).toContain('new Pose2d(1.60, 6.20, Rotation2d.fromDegrees(90.0))');
    expect(java).toContain('boolean preloadNote = true;');
    expect(java).toContain('AutonStep.driveTo("Waypoint 2", 2.40, 7.45, 90.0)');
    expect(java).toContain('AutonStep.scoreAmp("WP 2: Score Amp", 0.35)');
    expect(java).toContain('AutonStep.intake("WP 3: Intake Note", 0.30)');
    expect(java).toContain('AutonStep.shootSpeaker("WP 4: Shoot Speaker", 0.35)');
    expect(java).toContain('return new AutonRoutine("custom-auto", startPose, preloadNote, steps);');
  });
});
