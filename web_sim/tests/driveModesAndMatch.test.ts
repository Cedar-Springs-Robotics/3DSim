import { describe, expect, it } from 'vitest';
import { SPEED_PROFILES } from '../src/core/constants';
import { LocalMatchEngine } from '../src/core/localMatchEngine';
import { LocalSwerveSim } from '../src/core/localSwerveSim';
import { encodeNt4BinaryFrame, Nt4Client } from '../src/core/nt4Client';
import type { AutonId } from '../src/core/types';

function runAutonRoutineToCompletion(autonId: AutonId) {
  const sim = new LocalSwerveSim();
  const match = new LocalMatchEngine();
  match.selectAuton(autonId);
  const startPose = match.startAuton(false);
  sim.reset(startPose.x, startPose.y, startPose.headingDeg);

  // Run full 15.0s autonomous at 50 Hz (750 ticks + 5 extra ticks to ensure FINISHED)
  for (let i = 0; i < 755; i++) {
    const tel = sim.getTelemetry();
    const res = match.step(0.02, tel.x, tel.y, tel.headingDeg);
    if (res.autonDriveCmd) {
      sim.step(res.autonDriveCmd, 0.02);
    }
  }

  return {
    matchState: match.getState(),
    telemetry: sim.getTelemetry(),
  };
}

describe('Multi-Drive Modes & Speed Profiles on MAXSwerve Base', () => {
  it('Arcade mode locks all 4 swerve module angles to 0° and turns cleanly via differential speeds', () => {
    const sim = new LocalSwerveSim();
    sim.setDriveMode('arcade');
    sim.setSpeedProfile('standard');

    // Drive forward + CCW left turn (throttle=+0.7, turn=+0.5) for 0.4s
    for (let i = 0; i < 20; i++) {
      sim.step(
        {
          vx: 0,
          vy: 0,
          omega: 0,
          fieldRelative: false,
          driveMode: 'arcade',
          speedProfile: 'standard',
          throttle: 0.7,
          turn: 0.5,
        },
        0.02,
      );
    }

    const t = sim.getTelemetry();
    // All 4 swerve steer modules stay strictly locked at 0°
    for (const m of t.modules) {
      expect(Math.abs(m.angleDeg)).toBeLessThan(0.01);
    }
    // Left side (FL=0, BL=2) matches; Right side (FR=1, BR=3) matches; Right faster than Left for CCW turn
    expect(t.modules[0].speedMps).toBeCloseTo(t.modules[2].speedMps, 4);
    expect(t.modules[1].speedMps).toBeCloseTo(t.modules[3].speedMps, 4);
    expect(t.modules[1].speedMps).toBeGreaterThan(t.modules[0].speedMps + 0.5);
    expect(t.omegaDegPerSec).toBeGreaterThan(100);
    expect(t.headingDeg).toBeGreaterThan(25);
    expect(t.x).toBeGreaterThan(2.5);
  });

  it('Tank mode locks all 4 swerve module angles to 0° and spins in place with opposing tracks', () => {
    const sim = new LocalSwerveSim();
    sim.setDriveMode('tank');
    sim.setSpeedProfile('standard');

    // Command leftTrack=+0.8, rightTrack=-0.8 -> pure CW spin in place
    for (let i = 0; i < 50; i++) {
      sim.step(
        {
          vx: 0,
          vy: 0,
          omega: 0,
          fieldRelative: false,
          driveMode: 'tank',
          speedProfile: 'standard',
          leftTrack: 0.8,
          rightTrack: -0.8,
        },
        0.02,
      );
    }

    const t = sim.getTelemetry();
    for (const m of t.modules) {
      expect(Math.abs(m.angleDeg)).toBeLessThan(0.01);
    }
    expect(t.modules[0].speedMps).toBeGreaterThan(3.0);
    expect(t.modules[2].speedMps).toBeCloseTo(t.modules[0].speedMps, 4);
    expect(t.modules[1].speedMps).toBeLessThan(-3.0);
    expect(t.modules[3].speedMps).toBeCloseTo(t.modules[1].speedMps, 4);
    // Robot rotates CW in place without translating
    expect(t.omegaDegPerSec).toBeLessThan(-200);
    expect(t.x).toBeCloseTo(2.0, 2);
    expect(t.y).toBeCloseTo(4.115, 2);
  });

  it('SpeedProfiles scale top speed accurately across rookie (2.5), standard (4.8), and turbo (5.5)', () => {
    const measured: Record<string, number> = {};
    for (const profile of ['rookie', 'standard', 'turbo'] as const) {
      const sim = new LocalSwerveSim();
      sim.setDriveMode('swerve-field');
      sim.setSpeedProfile(profile);
      for (let i = 0; i < 80; i++) {
        sim.step(
          {
            vx: 8.0, // deliberately above max so desaturation caps to profile speed
            vy: 0,
            omega: 0,
            fieldRelative: true,
            driveMode: 'swerve-field',
            speedProfile: profile,
          },
          0.02,
        );
      }
      measured[profile] = sim.getTelemetry().vx;
      expect(measured[profile]).toBeCloseTo(SPEED_PROFILES[profile].maxLinearMps, 1);
    }

    expect(measured.rookie).toBeLessThan(measured.standard);
    expect(measured.standard).toBeLessThan(measured.turbo);
  });
});

describe('LocalMatchEngine — All 4 Autonomous Routines & Live Match Scoring', () => {
  it('runs mobility auton and scores exactly 2 pts (Leave Bonus)', () => {
    const { matchState, telemetry } = runAutonRoutineToCompletion('mobility');
    expect(matchState.phase).toBe('FINISHED');
    expect(matchState.leaveBonus).toBe(true);
    expect(matchState.autoScore).toBe(2);
    expect(matchState.totalScore).toBe(2);
    expect(telemetry.x).toBeGreaterThan(4.2);
  });

  it('runs one-piece-score auton and scores exactly 7 pts (5 Auto Speaker + 2 Leave)', () => {
    const { matchState } = runAutonRoutineToCompletion('one-piece-score');
    expect(matchState.phase).toBe('FINISHED');
    expect(matchState.speakerCount).toBe(1);
    expect(matchState.leaveBonus).toBe(true);
    expect(matchState.autoScore).toBe(7);
    expect(matchState.totalScore).toBe(7);
    expect(matchState.hasGamePiece).toBe(false);
  });

  it('runs two-piece-center auton and scores exactly 12 pts (2x5 Auto Speaker + 2 Leave)', () => {
    const { matchState } = runAutonRoutineToCompletion('two-piece-center');
    expect(matchState.phase).toBe('FINISHED');
    expect(matchState.speakerCount).toBe(2);
    expect(matchState.leaveBonus).toBe(true);
    expect(matchState.autoScore).toBe(12);
    expect(matchState.totalScore).toBe(12);
  });

  it('runs amp-side-auto auton and scores exactly 9 pts (2 Auto Amp + 5 Auto Speaker + 2 Leave)', () => {
    const { matchState } = runAutonRoutineToCompletion('amp-side-auto');
    expect(matchState.phase).toBe('FINISHED');
    expect(matchState.ampCount).toBe(1);
    expect(matchState.speakerCount).toBe(1);
    expect(matchState.leaveBonus).toBe(true);
    expect(matchState.autoScore).toBe(9);
    expect(matchState.totalScore).toBe(9);
  });

  it('transitions full match smoothly from AUTON (15s) -> TELEOP (120s) -> FINISHED', () => {
    const match = new LocalMatchEngine();
    match.selectAuton('mobility');
    match.startMatch();
    expect(match.getState().phase).toBe('AUTON');

    // Step 15.1s -> should transition automatically into TELEOP
    for (let i = 0; i < 151; i++) {
      match.step(0.1, 4.0, 4.115, 0);
    }
    expect(match.getState().phase).toBe('TELEOP');
    expect(match.getState().timeRemaining).toBeGreaterThan(118);

    // Step remaining 120.1s -> should transition to FINISHED
    for (let i = 0; i < 1202; i++) {
      match.step(0.1, 4.0, 4.115, 0);
    }
    expect(match.getState().phase).toBe('FINISHED');
    expect(match.getState().timeRemaining).toBe(0);
  });

  it('awards correct Auto vs Teleop points for Intake, Speaker, and Amp with range checks', () => {
    const match = new LocalMatchEngine();

    // Auto scoring
    match.startAuton(false);
    match.preload();
    expect(match.getState().hasGamePiece).toBe(true);
    // Out of range Speaker shot should fail & keep Note
    const farShot = match.shootSpeaker(8.0, 4.115);
    expect(farShot.success).toBe(false);
    expect(match.getState().hasGamePiece).toBe(true);
    // In-range Blue Speaker shot in AUTON -> +5 pts
    const autoSpk = match.shootSpeaker(1.8, 4.115);
    expect(autoSpk.success).toBe(true);
    expect(autoSpk.points).toBe(5);
    expect(autoSpk.event).toBe('+5 AUTO SPEAKER!');

    // Intake & Blue Amp score in AUTON -> +2 pts
    expect(match.intake(false).success).toBe(false);
    expect(match.intake(true).success).toBe(true);
    const autoAmp = match.scoreAmp(2.4, 7.5);
    expect(autoAmp.success).toBe(true);
    expect(autoAmp.points).toBe(2);
    expect(autoAmp.event).toBe('+2 AUTO AMP!');
    expect(match.getState().autoScore).toBe(7);

    // Teleop scoring: Speaker +2, Amp +1
    match.startTeleop();
    match.intake(true);
    const teleSpk = match.shootSpeaker(2.0, 4.115);
    expect(teleSpk.success).toBe(true);
    expect(teleSpk.points).toBe(2);
    expect(teleSpk.event).toBe('+2 TELEOP SPEAKER!');

    match.intake(true);
    const teleAmp = match.scoreAmp(2.4, 7.5);
    expect(teleAmp.success).toBe(true);
    expect(teleAmp.points).toBe(1);
    expect(teleAmp.event).toBe('+1 TELEOP AMP!');

    const s = match.getState();
    expect(s.autoScore).toBe(7);
    expect(s.teleopScore).toBe(3);
    expect(s.totalScore).toBe(10);
    expect(s.speakerCount).toBe(2);
    expect(s.ampCount).toBe(2);
  });
});

describe('NT4 Multi-Drive, Auton & Scoring Topic Contract', () => {
  it('registers all extended /sim/ publishers, decodes match/scoring state, and emits monotonic commandSeqs', () => {
    const client = new Nt4Client('ws://127.0.0.1:5810/nt/test');
    const pubs = client.getRegisteredPublisherNames();

    for (const requiredTopic of [
      '/sim/control/driveMode',
      '/sim/control/speedProfile',
      '/sim/input/leftTrack',
      '/sim/input/rightTrack',
      '/sim/input/throttle',
      '/sim/input/turn',
      '/sim/auton/selected',
      '/sim/match/command',
      '/sim/match/commandSeq',
      '/sim/scoring/command',
      '/sim/scoring/commandSeq',
    ]) {
      expect(pubs).toContain(requiredTopic);
    }

    // Announce server-published topics and ingest binary frames
    client.handleTextFrame(
      JSON.stringify([
        { method: 'announce', params: { name: '/sim/robot/driveMode', id: 10, type: 'string' } },
        { method: 'announce', params: { name: '/sim/robot/speedProfile', id: 11, type: 'string' } },
        { method: 'announce', params: { name: '/sim/match/phase', id: 12, type: 'string' } },
        { method: 'announce', params: { name: '/sim/match/timeRemaining', id: 13, type: 'double' } },
        { method: 'announce', params: { name: '/sim/match/autonSelected', id: 14, type: 'string' } },
        { method: 'announce', params: { name: '/sim/match/autonStep', id: 15, type: 'string' } },
        { method: 'announce', params: { name: '/sim/scoring/hasGamePiece', id: 16, type: 'boolean' } },
        { method: 'announce', params: { name: '/sim/scoring/totalScore', id: 17, type: 'double' } },
        { method: 'announce', params: { name: '/sim/scoring/autoScore', id: 18, type: 'double' } },
        { method: 'announce', params: { name: '/sim/scoring/teleopScore', id: 19, type: 'double' } },
        { method: 'announce', params: { name: '/sim/scoring/speakerCount', id: 20, type: 'double' } },
        { method: 'announce', params: { name: '/sim/scoring/ampCount', id: 21, type: 'double' } },
        { method: 'announce', params: { name: '/sim/scoring/leaveBonus', id: 22, type: 'boolean' } },
        { method: 'announce', params: { name: '/sim/scoring/lastEvent', id: 23, type: 'string' } },
        { method: 'announce', params: { name: '/sim/scoring/lastEventSeq', id: 24, type: 'double' } },
        { method: 'announce', params: { name: '/sim/match/commandSeq', id: 25, type: 'double' } },
        { method: 'announce', params: { name: '/sim/scoring/commandSeq', id: 26, type: 'double' } },
      ]),
    );

    const priorMatchSeq = Date.now() + 25_000;
    const priorScoringSeq = Date.now() + 40_000;
    const frames = [
      encodeNt4BinaryFrame({ topicId: 10, timestampUs: 1000, typeCode: 4, value: 'tank' }),
      encodeNt4BinaryFrame({ topicId: 11, timestampUs: 1000, typeCode: 4, value: 'turbo' }),
      encodeNt4BinaryFrame({ topicId: 12, timestampUs: 1000, typeCode: 4, value: 'AUTON' }),
      encodeNt4BinaryFrame({ topicId: 13, timestampUs: 1000, typeCode: 1, value: 11.4 }),
      encodeNt4BinaryFrame({ topicId: 14, timestampUs: 1000, typeCode: 4, value: 'two-piece-center' }),
      encodeNt4BinaryFrame({ topicId: 15, timestampUs: 1000, typeCode: 4, value: 'Shooting 2nd Note' }),
      encodeNt4BinaryFrame({ topicId: 16, timestampUs: 1000, typeCode: 0, value: true }),
      encodeNt4BinaryFrame({ topicId: 17, timestampUs: 1000, typeCode: 1, value: 12 }),
      encodeNt4BinaryFrame({ topicId: 18, timestampUs: 1000, typeCode: 1, value: 12 }),
      encodeNt4BinaryFrame({ topicId: 19, timestampUs: 1000, typeCode: 1, value: 0 }),
      encodeNt4BinaryFrame({ topicId: 20, timestampUs: 1000, typeCode: 1, value: 2 }),
      encodeNt4BinaryFrame({ topicId: 21, timestampUs: 1000, typeCode: 1, value: 0 }),
      encodeNt4BinaryFrame({ topicId: 22, timestampUs: 1000, typeCode: 0, value: true }),
      encodeNt4BinaryFrame({ topicId: 23, timestampUs: 1000, typeCode: 4, value: '+5 AUTO SPEAKER!' }),
      encodeNt4BinaryFrame({ topicId: 24, timestampUs: 1000, typeCode: 1, value: 3 }),
      encodeNt4BinaryFrame({ topicId: 25, timestampUs: 1000, typeCode: 1, value: priorMatchSeq }),
      encodeNt4BinaryFrame({ topicId: 26, timestampUs: 1000, typeCode: 1, value: priorScoringSeq }),
    ];

    const totalLen = frames.reduce((s, f) => s + f.length, 0);
    const merged = new Uint8Array(totalLen);
    let offset = 0;
    for (const f of frames) {
      merged.set(f, offset);
      offset += f.length;
    }
    client.handleBinaryFrame(merged);

    const fallback = new LocalMatchEngine().getState();
    const state = client.readMatchState(fallback);
    expect(state.driveMode).toBe('tank');
    expect(state.speedProfile).toBe('turbo');
    expect(state.phase).toBe('AUTON');
    expect(state.timeRemaining).toBeCloseTo(11.4, 3);
    expect(state.autonSelected).toBe('two-piece-center');
    expect(state.autonStep).toBe('Shooting 2nd Note');
    expect(state.hasGamePiece).toBe(true);
    expect(state.totalScore).toBe(12);
    expect(state.autoScore).toBe(12);
    expect(state.teleopScore).toBe(0);
    expect(state.speakerCount).toBe(2);
    expect(state.ampCount).toBe(0);
    expect(state.leaveBonus).toBe(true);
    expect(state.lastEvent).toBe('+5 AUTO SPEAKER!');
    expect(state.lastEventSeq).toBe(3);

    // Strictly monotonic commandSeq counters exceeding server values
    const m1 = client.nextMatchCommandSeq();
    const m2 = client.nextMatchCommandSeq();
    expect(m1).toBeGreaterThan(priorMatchSeq);
    expect(m2).toBeGreaterThan(m1);

    const s1 = client.nextScoringCommandSeq();
    const s2 = client.nextScoringCommandSeq();
    expect(s1).toBeGreaterThan(priorScoringSeq);
    expect(s2).toBeGreaterThan(s1);
  });

  it('supports alliance-aware Auto Leave Line (Blue x>=3.3 vs Red x<=13.16), mirrors live NT4 snapshots, and clamps LocalSwerveSim to field bounds', () => {
    // 1. Red Alliance Leave Line at x <= 13.16
    const redMatch = new LocalMatchEngine();
    redMatch.setAlliance('red');
    redMatch.startAuton(false);
    redMatch.step(0.1, 14.5, 4.115, 180);
    expect(redMatch.getState().leaveBonus).toBe(false);
    redMatch.step(0.1, 13.1, 4.115, 180);
    expect(redMatch.getState().leaveBonus).toBe(true);
    expect(redMatch.getState().autoScore).toBe(2);

    // 2. Mirroring live NT4 state preserves scoreboard on brief disconnect
    const localMatch = new LocalMatchEngine();
    localMatch.syncFromSnapshot({
      phase: 'TELEOP',
      timeRemaining: 84.5,
      autonSelected: 'two-piece-center',
      autonStep: 'Teleop Driver Control',
      driveMode: 'swerve-field',
      speedProfile: 'standard',
      hasGamePiece: true,
      totalScore: 17,
      autoScore: 12,
      teleopScore: 5,
      speakerCount: 3,
      ampCount: 1,
      leaveBonus: true,
      lastEvent: '+2 TELEOP SPEAKER!',
      lastEventSeq: 6,
    });
    const afterBlip = localMatch.getState();
    expect(afterBlip.phase).toBe('TELEOP');
    expect(afterBlip.totalScore).toBe(17);
    expect(afterBlip.hasGamePiece).toBe(true);

    // 3. LocalSwerveSim clamps pose inside field perimeter bounds
    const sim = new LocalSwerveSim();
    sim.reset(1.0, 1.0, 0);
    for (let i = 0; i < 60; i++) {
      sim.step({ vx: -4.8, vy: -4.8, omega: 0, fieldRelative: true }, 0.05);
    }
    const clamped = sim.getTelemetry();
    expect(clamped.x).toBeGreaterThanOrEqual(0.43 - 1e-6);
    expect(clamped.y).toBeGreaterThanOrEqual(0.43 - 1e-6);
  });
});
