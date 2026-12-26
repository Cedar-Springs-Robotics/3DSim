import { describe, expect, it } from 'vitest';
import { threeToWpi, wpiToThree } from '../src/core/axisConverter';
import { PhysicsWorld } from '../src/physics/physicsWorld';
import {
  evaluateMedal,
  getScenarioDefinition,
  TRAINING_SCENARIOS,
} from '../src/training/scenarios';
import {
  TrainingManager,
  type StorageLike,
} from '../src/training/trainingManager';

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
}

describe('TrainingManager — All 6 Progressive FRC Driver Training Scenarios', () => {
  it('lists Free Practice plus all 6 progressive scenarios with expected metadata', () => {
    const mgr = new TrainingManager(null);
    const list = mgr.listScenarios();
    expect(list.map((s) => s.id)).toEqual([
      'free',
      'figure8',
      'box-dock',
      'field-rel-spin',
      'cycle-rush',
      'defense-gauntlet',
      'blind-pov',
    ]);
    expect(TRAINING_SCENARIOS).toHaveLength(6);

    for (const meta of list) {
      expect(meta.recommendedMode).toBe('physics');
    }
    for (const def of TRAINING_SCENARIOS) {
      expect(def.recommendedMode).toBe('physics');
    }
    expect(getScenarioDefinition('cycle-rush')?.recommendedMode).toBe('physics');
    expect(getScenarioDefinition('defense-gauntlet')?.recommendedMode).toBe('physics');
    expect(getScenarioDefinition('field-rel-spin')?.forceFieldRelative).toBe(true);
    expect(getScenarioDefinition('blind-pov')?.recommendedCamera).toBe('red-left');
  });

  it('Scenario 1 (figure8): enforces sequential gates, applies pylon +2.0s penalty with 1.2s cooldown, and grades medals', () => {
    const mgr = new TrainingManager(null);
    const def = mgr.startScenario('figure8')!;
    expect(def.gates).toHaveLength(8);
    expect(def.cones).toHaveLength(2);

    // Passing gate 2 out of order should NOT advance progressIndex
    let st = mgr.step(0.5, {
      wpiX: def.gates[1].wpiX,
      wpiY: def.gates[1].wpiY,
      headingDeg: 0,
      speedMps: 2.0,
    });
    expect(st.progressIndex).toBe(0);

    // Hit Blue pylon at (5.5, 4.115): should add +2.0s once
    st = mgr.step(0.1, { wpiX: 5.5, wpiY: 4.115, headingDeg: 0, speedMps: 1.5 });
    expect(st.penaltySec).toBeCloseTo(2.0, 5);
    expect(st.penaltyCount).toBe(1);
    expect(st.penaltyFlashSec).toBeGreaterThan(0);

    // Staying on pylon for 0.8s (< 1.2s cooldown) must NOT double-count
    for (let i = 0; i < 8; i++) {
      st = mgr.step(0.1, { wpiX: 5.5, wpiY: 4.115, headingDeg: 0, speedMps: 1.5 });
    }
    expect(st.penaltySec).toBeCloseTo(2.0, 5);
    expect(st.penaltyCount).toBe(1);

    // After 0.5s more (total 1.3s > 1.2s cooldown), a second contact DOES register
    for (let i = 0; i < 5; i++) {
      st = mgr.step(0.1, { wpiX: 5.5, wpiY: 4.115, headingDeg: 0, speedMps: 1.5 });
    }
    expect(st.penaltySec).toBeCloseTo(4.0, 5);
    expect(st.penaltyCount).toBe(2);

    // Drive through all 8 gates in order (each 0.5s apart -> total elapsed ~5.9s + 4.0s penalty = ~9.9s <= 18s -> GOLD)
    for (const gate of def.gates) {
      st = mgr.step(0.25, { wpiX: gate.wpiX, wpiY: gate.wpiY, headingDeg: gate.headingDeg, speedMps: 2.5 });
    }
    expect(st.status).toBe('completed');
    expect(st.progressIndex).toBe(8);
    expect(st.medal).toBe('gold');
    expect(st.totalSec).toBeCloseTo(st.elapsedSec + 4.0, 5);
  });

  it('Scenario 2 (box-dock): checks distance, heading tolerance, speed limit, and 0.75s hold timer across all 4 pads', () => {
    const mgr = new TrainingManager(null);
    const def = mgr.startScenario('box-dock')!;
    expect(def.docks).toHaveLength(4);

    const firstDock = def.docks[0]; // (4.6, 5.8, 90 deg)

    // 1. Right position & heading, but speed too fast (0.6 >= 0.35 m/s) -> must NOT build hold
    let st = mgr.step(0.25, {
      wpiX: firstDock.wpiX,
      wpiY: firstDock.wpiY,
      headingDeg: firstDock.headingDeg,
      speedMps: 0.6,
    });
    expect(st.dockAligned).toBe(false);
    expect(st.dockHoldProgress).toBe(0);

    // 2. Right position & slow speed, but heading off by 20 deg (> 14 deg) -> must NOT build hold
    st = mgr.step(0.25, {
      wpiX: firstDock.wpiX,
      wpiY: firstDock.wpiY,
      headingDeg: firstDock.headingDeg + 20,
      speedMps: 0.05,
    });
    expect(st.dockAligned).toBe(false);
    expect(st.dockHoldProgress).toBe(0);

    // 3. Slow & aligned heading, but distance 0.45 m (> 0.35 m) -> must NOT build hold
    st = mgr.step(0.25, {
      wpiX: firstDock.wpiX + 0.45,
      wpiY: firstDock.wpiY,
      headingDeg: firstDock.headingDeg,
      speedMps: 0.05,
    });
    expect(st.dockAligned).toBe(false);
    expect(st.dockHoldProgress).toBe(0);

    // 4. Valid alignment builds hold progress smoothly and decays if drifting out
    st = mgr.step(0.2, {
      wpiX: firstDock.wpiX + 0.1,
      wpiY: firstDock.wpiY - 0.1,
      headingDeg: firstDock.headingDeg - 8,
      speedMps: 0.1,
    });
    expect(st.dockAligned).toBe(true);
    expect(st.dockHoldProgress).toBeGreaterThan(0.2);

    // Drift out briefly -> hold decays
    const prevHold = st.dockHoldProgress;
    st = mgr.step(0.1, {
      wpiX: firstDock.wpiX + 1.0,
      wpiY: firstDock.wpiY,
      headingDeg: firstDock.headingDeg,
      speedMps: 1.0,
    });
    expect(st.dockHoldProgress).toBeLessThan(prevHold);

    // Complete all 4 sequential docks by holding 0.8s on each
    for (let dIdx = 0; dIdx < def.docks.length; dIdx++) {
      const dock = def.docks[dIdx];
      for (let t = 0; t < 4; t++) {
        st = mgr.step(0.2, {
          wpiX: dock.wpiX,
          wpiY: dock.wpiY,
          headingDeg: dock.headingDeg,
          speedMps: 0.02,
        });
      }
      expect(st.progressIndex).toBe(dIdx + 1);
    }

    expect(st.status).toBe('completed');
    expect(st.medal).toBe('gold');
  });

  it('Scenario 3 (field-rel-spin): requires both all 6 orbital gates AND >= 360 deg cumulative spin across angle wraparound', () => {
    const mgr = new TrainingManager(null);
    const def = mgr.startScenario('field-rel-spin')!;
    expect(def.gates).toHaveLength(6);
    expect(def.requiredSpinDeg).toBe(360);

    // Pass all 6 orbital gates WITHOUT spinning (heading stays 0)
    let st = mgr.getState();
    for (const g of def.gates) {
      st = mgr.step(0.2, { wpiX: g.wpiX, wpiY: g.wpiY, headingDeg: 0, speedMps: 2.0 });
    }
    expect(st.progressIndex).toBe(6);
    expect(st.status).toBe('running'); // Spin requirement not yet met!
    expect(st.activeTarget?.kind).toBe('spin');

    // Now spin smoothly across the -180/+180 wraparound boundary in 45-deg increments (8 * 45 = 360 deg)
    let heading = 0;
    for (let i = 0; i < 8; i++) {
      heading += 45;
      const wrapped = ((heading + 180) % 360) - 180;
      st = mgr.step(0.15, { wpiX: 5.43, wpiY: 4.115, headingDeg: wrapped, speedMps: 0.2 });
    }
    expect(st.cumulativeSpinDeg).toBeGreaterThanOrEqual(360);
    expect(st.status).toBe('completed');
    expect(st.medal).toBe('gold');
  });

  it('Scenario 4 (cycle-rush): scores each of the 3 target Notes inside the Blue Scoring Zone and latches scored state', () => {
    const mgr = new TrainingManager(null);
    const def = mgr.startScenario('cycle-rush')!;
    expect(def.targetPieces).toHaveLength(3);
    expect(def.scoringZone).toBeDefined();

    // Initial positions (outside zone): 0 scored
    let st = mgr.step(
      0.2,
      { wpiX: 2.0, wpiY: 4.115, headingDeg: 0, speedMps: 1.0 },
      def.targetPieces.map((p) => ({ id: p.id, wpiX: p.wpiX, wpiY: p.wpiY })),
    );
    expect(st.scoredPieces).toBe(0);
    expect(st.status).toBe('running');

    // Deliver Note 1 into Blue Scoring Zone [0.25..2.35] x [2.3..5.93]
    st = mgr.step(
      0.2,
      { wpiX: 2.5, wpiY: 4.115, headingDeg: 180, speedMps: 1.2 },
      [
        { id: 'cycle-note-1', wpiX: 1.5, wpiY: 4.115 },
        { id: 'cycle-note-2', wpiX: 6.0, wpiY: 2.3 },
        { id: 'cycle-note-3', wpiX: 6.0, wpiY: 5.9 },
      ],
    );
    expect(st.scoredPieces).toBe(1);
    expect(st.scoredPieceIds).toContain('cycle-note-1');

    // Even if Note 1 bounces slightly back out while Note 2 enters, Note 1 stays latched -> 2/3
    st = mgr.step(
      0.2,
      { wpiX: 2.5, wpiY: 3.0, headingDeg: 180, speedMps: 1.2 },
      [
        { id: 'cycle-note-1', wpiX: 2.6, wpiY: 4.115 },
        { id: 'cycle-note-2', wpiX: 1.2, wpiY: 3.1 },
        { id: 'cycle-note-3', wpiX: 6.0, wpiY: 5.9 },
      ],
    );
    expect(st.scoredPieces).toBe(2);

    // Deliver Note 3 -> completes scenario!
    st = mgr.step(
      0.2,
      { wpiX: 2.0, wpiY: 5.0, headingDeg: 180, speedMps: 1.0 },
      [
        { id: 'cycle-note-1', wpiX: 1.5, wpiY: 4.115 },
        { id: 'cycle-note-2', wpiX: 1.2, wpiY: 3.1 },
        { id: 'cycle-note-3', wpiX: 1.8, wpiY: 5.2 },
      ],
    );
    expect(st.scoredPieces).toBe(3);
    expect(st.status).toBe('completed');
    expect(st.medal).toBe('gold');
  });

  it('Scenario 5 (defense-gauntlet): patrols 2 Red Defenders in opposite phases, penalizes +3.0s with 1.5s cooldown, and completes 6 gates', () => {
    const mgr = new TrainingManager(null);
    const def = mgr.startScenario('defense-gauntlet')!;
    expect(def.defenders).toHaveLength(2);
    expect(def.cones).toHaveLength(4);
    expect(def.gates).toHaveLength(6);

    // Advance 1.3s (quarter period = 5.2/4): defender 1 goes to yMax=6.4, defender 2 goes to yMin=1.8
    let st = mgr.step(0.2, { wpiX: 1.6, wpiY: 4.115, headingDeg: 0, speedMps: 0 });
    for (let i = 0; i < 11; i++) {
      st = mgr.step(0.1, { wpiX: 1.6, wpiY: 4.115, headingDeg: 0, speedMps: 0 });
    }
    const [d1, d2] = st.defenders;
    expect(d1.wpiX).toBeCloseTo(6.4, 3);
    expect(d2.wpiX).toBeCloseTo(10.6, 3);
    expect(d1.wpiY).toBeGreaterThan(6.0);
    expect(d2.wpiY).toBeLessThan(2.2);

    // Collide with Defender 1 -> +3.0s foul penalty
    st = mgr.step(0.1, { wpiX: d1.wpiX, wpiY: d1.wpiY, headingDeg: 0, speedMps: 2.0 });
    expect(st.penaltySec).toBeCloseTo(3.0, 5);
    expect(st.penaltyCount).toBe(1);
    expect(st.lastPenaltyReason).toContain('Defender');

    // Immediate second tick within 1.5s cooldown must NOT double-penalize
    st = mgr.step(0.1, { wpiX: d1.wpiX, wpiY: d1.wpiY, headingDeg: 0, speedMps: 2.0 });
    expect(st.penaltyCount).toBe(1);

    // Collide with cone 1 -> independent cooldown, adds another +3.0s foul
    st = mgr.step(0.1, {
      wpiX: def.cones[0].wpiX,
      wpiY: def.cones[0].wpiY,
      headingDeg: 0,
      speedMps: 2.0,
    });
    expect(st.penaltySec).toBeCloseTo(6.0, 5);
    expect(st.penaltyCount).toBe(2);

    // Complete all 6 gates
    for (const g of def.gates) {
      st = mgr.step(0.2, { wpiX: g.wpiX, wpiY: g.wpiY, headingDeg: g.headingDeg, speedMps: 3.0 });
    }
    expect(st.status).toBe('completed');
    expect(st.progressIndex).toBe(6);
  });

  it('Scenario 6 (blind-pov): requires 4 gates followed by final precision dock (0.38m, ±15°, 0.6s hold)', () => {
    const mgr = new TrainingManager(null);
    const def = mgr.startScenario('blind-pov')!;
    expect(def.gates).toHaveLength(4);
    expect(def.docks).toHaveLength(1);
    expect(def.cones).toHaveLength(4);

    // Sitting on final dock BEFORE clearing gates must NOT complete
    let st = mgr.step(0.25, { wpiX: 13.8, wpiY: 6.4, headingDeg: 0, speedMps: 0.0 });
    expect(st.progressIndex).toBe(0);
    expect(st.dockHoldProgress).toBe(0);

    // Clear all 4 gates
    for (const g of def.gates) {
      st = mgr.step(0.25, { wpiX: g.wpiX, wpiY: g.wpiY, headingDeg: g.headingDeg, speedMps: 2.5 });
    }
    expect(st.progressIndex).toBe(4);
    expect(st.activeTarget?.kind).toBe('dock');

    // Hold on final dock at (13.8, 6.4, 0°) within ±0.38m & ±15° for 0.6s
    for (let i = 0; i < 3; i++) {
      st = mgr.step(0.21, { wpiX: 13.5, wpiY: 6.4, headingDeg: 12, speedMps: 0.1 });
    }
    expect(st.status).toBe('completed');
    expect(st.progressIndex).toBe(5);
    expect(st.medal).toBe('gold');
  });

  it('persists personal bests across manager instances, tracks new PB flag, and handles throwing storage safely', () => {
    const storage = createMemoryStorage();
    const mgr1 = new TrainingManager(storage);
    const def = mgr1.startScenario('figure8')!;

    // Slow run (~25s -> SILVER)
    for (let i = 0; i < 100; i++) {
      mgr1.step(0.24, { wpiX: 2.5, wpiY: 4.115, headingDeg: 0, speedMps: 0 });
    }
    let st = mgr1.getState();
    for (const g of def.gates) {
      st = mgr1.step(0.1, { wpiX: g.wpiX, wpiY: g.wpiY, headingDeg: 0, speedMps: 2.0 });
    }
    expect(st.status).toBe('completed');
    expect(st.medal).toBe('silver');
    expect(st.isNewPersonalBest).toBe(true);
    expect(st.personalBests.figure8?.medal).toBe('silver');

    // Reload from same storage into a fresh TrainingManager
    const mgr2 = new TrainingManager(storage);
    expect(mgr2.getState().personalBests.figure8?.bestTimeSec).toBeCloseTo(st.totalSec, 2);

    // Run a SLOWER time (~35s -> BRONZE): must NOT overwrite PB and isNewPersonalBest === false
    mgr2.startScenario('figure8');
    for (let i = 0; i < 140; i++) {
      mgr2.step(0.24, { wpiX: 2.5, wpiY: 4.115, headingDeg: 0, speedMps: 0 });
    }
    for (const g of def.gates) {
      st = mgr2.step(0.1, { wpiX: g.wpiX, wpiY: g.wpiY, headingDeg: 0, speedMps: 2.0 });
    }
    expect(st.medal).toBe('bronze');
    expect(st.isNewPersonalBest).toBe(false);
    expect(st.personalBests.figure8?.medal).toBe('silver');

    // Run a FASTER time (~1.6s -> GOLD): MUST overwrite PB and set isNewPersonalBest === true
    mgr2.startScenario('figure8');
    for (const g of def.gates) {
      st = mgr2.step(0.2, { wpiX: g.wpiX, wpiY: g.wpiY, headingDeg: 0, speedMps: 3.0 });
    }
    expect(st.medal).toBe('gold');
    expect(st.isNewPersonalBest).toBe(true);
    expect(st.personalBests.figure8?.medal).toBe('gold');

    // Throwing storage must never crash
    const brokenStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const mgr3 = new TrainingManager(brokenStorage);
    mgr3.startScenario('figure8');
    for (const g of def.gates) {
      st = mgr3.step(0.1, { wpiX: g.wpiX, wpiY: g.wpiY, headingDeg: 0, speedMps: 3.0 });
    }
    expect(st.status).toBe('completed');
    expect(st.medal).toBe('gold');
  });

  it('clears saved personal bests in memory and storage cleanly', () => {
    const storage = createMemoryStorage();
    const mgr = new TrainingManager(storage);
    const def = mgr.startScenario('figure8')!;
    for (const g of def.gates) {
      mgr.step(0.1, { wpiX: g.wpiX, wpiY: g.wpiY, headingDeg: 0, speedMps: 3.0 });
    }
    expect(Object.keys(mgr.getState().personalBests)).toContain('figure8');

    mgr.clearPersonalBests();
    expect(mgr.getState().personalBests).toEqual({});
    expect(mgr.getState().isNewPersonalBest).toBe(false);

    // Reloading from storage must remain empty
    const reloaded = new TrainingManager(storage);
    expect(reloaded.getState().personalBests).toEqual({});
  });

  it('evaluates medal boundary thresholds accurately', () => {
    const thresholds = { goldSec: 18, silverSec: 26, bronzeSec: 40 };
    expect(evaluateMedal(18.0, thresholds)).toBe('gold');
    expect(evaluateMedal(18.01, thresholds)).toBe('silver');
    expect(evaluateMedal(26.0, thresholds)).toBe('silver');
    expect(evaluateMedal(26.01, thresholds)).toBe('bronze');
    expect(evaluateMedal(40.0, thresholds)).toBe('bronze');
    expect(evaluateMedal(40.01, thresholds)).toBe('none');
  });

  it('sanitizes stored personal bests: rejects <=0, non-finite, unknown IDs, and prototype-pollution keys', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      'frc_web_sim_training_pbs_v1',
      JSON.stringify({
        figure8: { bestTimeSec: 14.5, medal: 'gold' },
        'box-dock': { bestTimeSec: -5.0, medal: 'gold' },
        'field-rel-spin': { bestTimeSec: 0, medal: 'gold' },
        'cycle-rush': { bestTimeSec: 999999, medal: 'bronze' },
        unknownDrill: { bestTimeSec: 10.0, medal: 'gold' },
        ['__proto__']: { bestTimeSec: 1.0, medal: 'gold' },
        constructor: { bestTimeSec: 1.0, medal: 'gold' },
        prototype: { bestTimeSec: 1.0, medal: 'gold' },
      }),
    );

    const mgr = new TrainingManager(storage);
    const pbs = mgr.getState().personalBests;
    expect(Object.keys(pbs)).toEqual(['figure8']);
    expect(pbs.figure8?.bestTimeSec).toBe(14.5);
    expect(({} as Record<string, unknown>).bestTimeSec).toBeUndefined();
  });
});

describe('PhysicsWorld — Scenario Props Integration (Cycle Rush & Kinematic Defenders)', () => {
  it('spawns Cycle Rush target Notes, pushes them with Rapier3D physics, and physically blocks robot with kinematic Defender', async () => {
    const startThree = wpiToThree(2.0, 4.115, 0);
    const phys = new PhysicsWorld();
    await phys.init(startThree.x, startThree.z, 0);
    phys.setMode('physics', { x: startThree.x, y: 0, z: startThree.z, yawRad: 0 });
    phys.setDefaultPiecesActive(false);

    // Spawn Cycle Rush Note at (4.2, 4.115) and push it forward
    phys.setScenarioProps({
      targetPieces: [{ id: 'cycle-note-1', wpiX: 4.2, wpiY: 4.115, massKg: 5.0 }],
    });

    let wx = 2.0;
    for (let i = 0; i < 95; i++) {
      wx += 0.05;
      const t = wpiToThree(wx, 4.115, 0);
      phys.step(1 / 60, t.x, t.z, 0);
    }
    const noteSnap = phys.getScenarioPieceSnapshots().find((p) => p.id === 'cycle-note-1')!;
    expect(noteSnap).toBeDefined();
    expect(noteSnap.displacementFromSpawn).toBeGreaterThan(1.0);

    // Now test kinematic Defender blocking robot at (6.4, 4.115)
    phys.setScenarioProps({
      defenders: [
        { id: 'def-1', wpiX: 6.4, wpiY: 4.115, headingDeg: 90, halfExtentM: 0.43 },
      ],
    });
    const defStart = wpiToThree(4.8, 4.115, 0);
    phys.teleportRobot(defStart.x, defStart.z, 0);

    let driveX = 4.8;
    let lastPose = { x: defStart.x, y: 0, z: defStart.z, yawRad: 0 };
    for (let i = 0; i < 90; i++) {
      driveX += 0.04; // tries to drive straight through x=6.4 to x=8.4
      phys.updateScenarioDefenders([{ id: 'def-1', wpiX: 6.4, wpiY: 4.115, headingDeg: 90 }]);
      const target = wpiToThree(driveX, 4.115, 0);
      lastPose = phys.step(1 / 60, target.x, target.z, 0);
    }
    const finalWpi = threeToWpi(lastPose.x, 0, lastPose.z);
    // Robot (half 0.43) must be blocked in front of defender at 6.4 (half 0.43) -> finalWpi.x <= 5.65
    expect(finalWpi.x).toBeLessThan(5.75);

    // Clear scenario props and restore default pieces cleanly
    phys.clearScenarioProps();
    phys.setDefaultPiecesActive(true);
    expect(phys.getScenarioPieceSnapshots()).toHaveLength(0);
    expect(phys.getGamePieceSnapshots()).toHaveLength(10);
  });

  it('enforces a 3-second countdown before starting timer, penalties, or gate progress', () => {
    const mgr = new TrainingManager(null);
    const def = mgr.startScenario('figure8', 3.0)!;
    let st = mgr.getState();
    expect(st.status).toBe('countdown');
    expect(st.countdownRemainingSec).toBeCloseTo(3.0, 5);
    expect(st.elapsedSec).toBe(0);

    // Step 2.5s (10 * 0.25s) while standing on a cone and gate: still countdown, zero timer & zero penalty
    for (let i = 0; i < 10; i++) {
      st = mgr.step(0.25, { wpiX: def.gates[0].wpiX, wpiY: def.gates[0].wpiY, headingDeg: 0, speedMps: 0 });
    }
    expect(st.status).toBe('countdown');
    expect(st.countdownRemainingSec).toBeCloseTo(0.5, 4);
    expect(st.elapsedSec).toBe(0);
    expect(st.progressIndex).toBe(0);
    expect(st.penaltyCount).toBe(0);

    // Final 0.5s completes countdown -> transitions to running with GO! flash and 0.00s elapsed
    st = mgr.step(0.25, { wpiX: def.startPose.wpiX, wpiY: def.startPose.wpiY, headingDeg: 0, speedMps: 0 });
    st = mgr.step(0.25, { wpiX: def.startPose.wpiX, wpiY: def.startPose.wpiY, headingDeg: 0, speedMps: 0 });
    expect(st.status).toBe('running');
    expect(st.countdownRemainingSec).toBe(0);
    expect(st.goFlashSec).toBeGreaterThan(0);
    expect(st.elapsedSec).toBe(0);

    // Subsequent step advances elapsed timer and triggers gate 0
    st = mgr.step(0.2, { wpiX: def.gates[0].wpiX, wpiY: def.gates[0].wpiY, headingDeg: 0, speedMps: 2.0 });
    expect(st.elapsedSec).toBeCloseTo(0.2, 5);
    expect(st.progressIndex).toBe(1);
  });
});
