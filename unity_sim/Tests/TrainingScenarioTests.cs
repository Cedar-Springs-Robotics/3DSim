using System;
using System.Collections.Generic;
using FrcSim.Core;
using Xunit;

namespace FrcSim.Tests
{
    public class TrainingScenarioTests
    {
        [Fact]
        public void Catalog_ContainsAllSixProgressiveScenariosWithinFieldBounds()
        {
            IReadOnlyList<TrainingScenarioDef> all = TrainingScenarioCatalog.All;
            Assert.Equal(6, all.Count);

            string[] expectedIds =
            {
                "figure8",
                "box-dock",
                "field-rel-spin",
                "cycle-rush",
                "defense-gauntlet",
                "blind-pov"
            };

            for (int i = 0; i < expectedIds.Length; i++)
            {
                Assert.Equal(expectedIds[i], all[i].Id);
                Assert.Same(all[i], TrainingScenarioCatalog.GetById(expectedIds[i]));
                Assert.Same(all[i], TrainingScenarioCatalog.GetById(expectedIds[i].ToUpperInvariant()));

                // Start pose inside 16.46 x 8.23 m WPILib field
                AssertInsideField(all[i].StartPose.Position);

                foreach (CheckpointGateDef gate in all[i].Checkpoints)
                {
                    AssertInsideField(gate.Position);
                    Assert.True(gate.RadiusMeters > 0.0);
                }

                foreach (DockZoneDef dock in all[i].DockZones)
                {
                    AssertInsideField(dock.Position);
                    Assert.True(dock.PositionToleranceMeters > 0.0);
                    Assert.True(dock.HoldDurationSec > 0.0);
                }

                foreach (ObstacleConeDef cone in all[i].Cones)
                {
                    AssertInsideField(cone.Position);
                }

                foreach (PatrollingDefenderDef defender in all[i].Defenders)
                {
                    AssertInsideField(new WpiPoint2D(defender.Wx, defender.MinWy));
                    AssertInsideField(new WpiPoint2D(defender.Wx, defender.MaxWy));
                }

                foreach (WpiPoint2D piece in all[i].TargetPieces)
                {
                    AssertInsideField(piece);
                }

                if (all[i].ScoringZone.HasValue)
                {
                    ScoringZoneRect z = all[i].ScoringZone.Value;
                    AssertInsideField(new WpiPoint2D(z.MinWx, z.MinWy));
                    AssertInsideField(new WpiPoint2D(z.MaxWx, z.MaxWy));
                }
            }

            // Recommended modes and POVs match specification (all 6 scenarios default to PhysicsInteraction)
            Assert.Equal(SimInteractionMode.PhysicsInteraction, TrainingScenarioCatalog.GetById("figure8").RecommendedPhysicsMode);
            Assert.Equal(SimInteractionMode.PhysicsInteraction, TrainingScenarioCatalog.GetById("box-dock").RecommendedPhysicsMode);
            Assert.Equal(SimInteractionMode.PhysicsInteraction, TrainingScenarioCatalog.GetById("field-rel-spin").RecommendedPhysicsMode);
            Assert.Equal(true, TrainingScenarioCatalog.GetById("field-rel-spin").ForceFieldRelative);
            Assert.Equal(SimInteractionMode.PhysicsInteraction, TrainingScenarioCatalog.GetById("cycle-rush").RecommendedPhysicsMode);
            Assert.Equal(SimInteractionMode.PhysicsInteraction, TrainingScenarioCatalog.GetById("defense-gauntlet").RecommendedPhysicsMode);
            Assert.Equal(SimInteractionMode.PhysicsInteraction, TrainingScenarioCatalog.GetById("blind-pov").RecommendedPhysicsMode);
            Assert.Equal(0, TrainingScenarioCatalog.GetById("blind-pov").RecommendedCameraIndex); // Red Station 1 (Key 1)
            Assert.Equal(4, TrainingScenarioCatalog.GetById("figure8").RecommendedCameraIndex); // Blue Station 2 (Key 5)
            Assert.Null(TrainingScenarioCatalog.GetById("free"));
            Assert.Null(TrainingScenarioCatalog.GetById("nonexistent"));
        }

        [Fact]
        public void Figure8_SequentialGatesAndConePenaltyCooldown_WorkAccurately()
        {
            var engine = new TrainingScenarioEngine();
            TrainingScenarioDef def = engine.StartScenario("figure8");

            Assert.Equal(2.5, def.StartPose.Wx, 3);
            Assert.Equal(4.115, def.StartPose.Wy, 3);
            Assert.Equal(2, def.Cones.Count);
            Assert.Equal(8, def.Checkpoints.Count);
            Assert.Equal(2.0, def.ObstaclePenaltySec, 3);

            // Visiting Gate 2 before Gate 1 should NOT advance progress
            CheckpointGateDef gate2 = def.Checkpoints[1];
            TrainingSnapshot snap = engine.Step(new RobotTelemetrySample(gate2.Wx, gate2.Wy, 0.0, 1.5), 0.5);
            Assert.Equal(0, snap.CheckpointsPassed);
            Assert.Equal(0, snap.PenaltyCount);

            // Brush Pylon 1 at (5.5, 4.115) -> +2.0s penalty
            snap = engine.Step(new RobotTelemetrySample(5.5, 4.115, 0.0, 1.0), 0.5);
            Assert.True(snap.PenaltyTriggeredThisStep);
            Assert.Equal(1, snap.PenaltyCount);
            Assert.Equal(2.0, snap.PenaltySec, 3);

            // Staying inside cone during 1.2s cooldown must NOT double-count
            snap = engine.Step(new RobotTelemetrySample(5.5, 4.115, 0.0, 1.0), 0.5);
            Assert.False(snap.PenaltyTriggeredThisStep);
            Assert.Equal(1, snap.PenaltyCount);
            Assert.Equal(2.0, snap.PenaltySec, 3);

            // After cooldown (> 1.2s total since hit), touching Pylon 2 at (11.0, 4.115) triggers a second penalty
            snap = engine.Step(new RobotTelemetrySample(11.0, 4.115, 0.0, 1.0), 0.8);
            Assert.True(snap.PenaltyTriggeredThisStep);
            Assert.Equal(2, snap.PenaltyCount);
            Assert.Equal(4.0, snap.PenaltySec, 3);

            // Drive sequentially through all 8 Figure-8 gates (1.0s each -> elapsed = 2.3 + 8.0 = 10.3s, total = 14.3s <= 18s Gold!)
            for (int i = 0; i < def.Checkpoints.Count; i++)
            {
                CheckpointGateDef gate = def.Checkpoints[i];
                snap = engine.Step(new RobotTelemetrySample(gate.Wx, gate.Wy, gate.HeadingDeg, 2.0), 1.0);
                Assert.True(snap.ObjectiveCompletedThisStep);
                Assert.Equal(i + 1, snap.CheckpointsPassed);
            }

            Assert.Equal(TrainingScenarioStatus.Completed, snap.Status);
            Assert.Equal(10.3, snap.ElapsedSec, 3);
            Assert.Equal(4.0, snap.PenaltySec, 3);
            Assert.Equal(14.3, snap.TotalSec, 3);
            Assert.Equal(TrainingMedal.Gold, snap.Medal);
            Assert.True(snap.IsNewPersonalBest);
        }

        [Fact]
        public void BoxDock_EnforcesPositionHeadingSpeedTolerancesAndHoldTimer()
        {
            var engine = new TrainingScenarioEngine();
            TrainingScenarioDef def = engine.StartScenario("box-dock");

            Assert.Equal(2.0, def.StartPose.Wx, 3);
            Assert.Equal(4.115, def.StartPose.Wy, 3);
            Assert.Equal(4, def.DockZones.Count);

            DockZoneDef dock1 = def.DockZones[0];
            Assert.Equal(4.6, dock1.Wx, 3);
            Assert.Equal(5.8, dock1.Wy, 3);
            Assert.Equal(90.0, dock1.TargetHeadingDeg, 3);
            Assert.Equal(0.35, dock1.PositionToleranceMeters, 3);
            Assert.Equal(14.0, dock1.HeadingToleranceDeg, 3);
            Assert.Equal(0.35, dock1.MaxSpeedMetersPerSec, 3);
            Assert.Equal(0.75, dock1.HoldDurationSec, 3);

            // 1. Out of position tolerance (0.40 m away) -> hold stays 0
            TrainingSnapshot snap = engine.Step(new RobotTelemetrySample(dock1.Wx + 0.40, dock1.Wy, 90.0, 0.0), 0.5);
            Assert.False(snap.InDockTolerance);
            Assert.Equal(0.0, snap.DockHoldProgress, 4);

            // 2. Out of heading tolerance (18 deg off) -> hold stays 0
            snap = engine.Step(new RobotTelemetrySample(dock1.Wx, dock1.Wy, 108.0, 0.0), 0.5);
            Assert.False(snap.InDockTolerance);
            Assert.Equal(0.0, snap.DockHoldProgress, 4);

            // 3. Moving too fast (>= 0.35 m/s) -> hold stays 0
            snap = engine.Step(new RobotTelemetrySample(dock1.Wx, dock1.Wy, 90.0, 0.40), 0.5);
            Assert.False(snap.InDockTolerance);
            Assert.Equal(0.0, snap.DockHoldProgress, 4);

            // 4. Inside tolerance for 0.45 s -> partial hold (60%)
            snap = engine.Step(new RobotTelemetrySample(dock1.Wx + 0.20, dock1.Wy - 0.10, 90.0 + 10.0, 0.15), 0.45);
            Assert.True(snap.InDockTolerance);
            Assert.Equal(0.60, snap.DockHoldProgress, 3);
            Assert.Equal(0, snap.DocksCompleted);

            // 5. Drift out -> hold resets to 0
            snap = engine.Step(new RobotTelemetrySample(dock1.Wx + 0.50, dock1.Wy, 90.0, 0.10), 0.10);
            Assert.False(snap.InDockTolerance);
            Assert.Equal(0.0, snap.DockHoldProgress, 4);

            // 6. Complete all 4 docks cleanly (including angle wrap around +/-180 deg at Dock 4!)
            double[] testHeadings = { 90.0 - 12.0, 5.0, -90.0 + 10.0, -172.0 }; // -172 deg is 8 deg away from 180 deg!
            for (int i = 0; i < def.DockZones.Count; i++)
            {
                DockZoneDef dock = def.DockZones[i];
                snap = engine.Step(new RobotTelemetrySample(dock.Wx, dock.Wy, testHeadings[i], 0.10), 0.40);
                Assert.True(snap.InDockTolerance);
                Assert.Equal(i, snap.DocksCompleted);

                snap = engine.Step(new RobotTelemetrySample(dock.Wx, dock.Wy, testHeadings[i], 0.05), 0.35);
                Assert.True(snap.ObjectiveCompletedThisStep);
                Assert.Equal(i + 1, snap.DocksCompleted);
            }

            Assert.Equal(TrainingScenarioStatus.Completed, snap.Status);
            Assert.Equal(TrainingMedal.Gold, snap.Medal);
        }

        [Fact]
        public void FieldRelSpin_RequiresAllSixOrbitGatesAndFull360DegreeCumulativeSpin()
        {
            var engine = new TrainingScenarioEngine();
            TrainingScenarioDef def = engine.StartScenario("field-rel-spin");

            Assert.Equal(5.43, def.StartPose.Wx, 3);
            Assert.Equal(4.115, def.StartPose.Wy, 3);
            Assert.Equal(6, def.Checkpoints.Count);
            Assert.Equal(360.0, def.RequiredSpinDeg, 3);
            Assert.Single(def.Cones);
            Assert.Equal(8.23, def.Cones[0].Wx, 3);
            Assert.Equal(4.115, def.Cones[0].Wy, 3);

            // Every orbital gate lies on the 2.8 m circle around (8.23, 4.115)
            var center = new WpiPoint2D(8.23, 4.115);
            foreach (CheckpointGateDef gate in def.Checkpoints)
            {
                Assert.Equal(2.8, gate.Position.DistanceTo(center), 3);
            }

            // Pass all 6 orbital gates while only rotating 180 deg total -> should NOT complete yet!
            TrainingSnapshot snap = null;
            for (int i = 0; i < def.Checkpoints.Count; i++)
            {
                CheckpointGateDef gate = def.Checkpoints[i];
                double heading = i * 36.0; // 0, 36, 72, 108, 144, 180 -> 180 deg cumulative spin
                snap = engine.Step(new RobotTelemetrySample(gate.Wx, gate.Wy, heading, 2.5), 1.5);
            }

            Assert.Equal(6, snap.CheckpointsPassed);
            Assert.Equal(180.0, snap.CumulativeSpinDeg, 2);
            Assert.Equal(TrainingScenarioStatus.Running, snap.Status);
            Assert.Contains("Keep spinning", snap.CoachingHint);

            // Rotate another 180 deg across the +/-180 deg wrap boundary (180 -> -120 -> -60 -> 0)
            snap = engine.Step(new RobotTelemetrySample(5.43, 4.115, -120.0, 0.5), 0.5); // +60 deg -> 240
            Assert.Equal(240.0, snap.CumulativeSpinDeg, 2);
            Assert.Equal(TrainingScenarioStatus.Running, snap.Status);

            snap = engine.Step(new RobotTelemetrySample(5.43, 4.115, -60.0, 0.5), 0.5);  // +60 deg -> 300
            Assert.Equal(300.0, snap.CumulativeSpinDeg, 2);
            Assert.Equal(TrainingScenarioStatus.Running, snap.Status);

            snap = engine.Step(new RobotTelemetrySample(5.43, 4.115, 0.0, 0.5), 0.5);    // +60 deg -> 360
            Assert.Equal(360.0, snap.CumulativeSpinDeg, 2);
            Assert.Equal(TrainingScenarioStatus.Completed, snap.Status);
            Assert.Equal(TrainingMedal.Gold, snap.Medal); // 10.5s <= 16s Gold
        }

        [Fact]
        public void CycleRush_DetectsThreeNotesDeliveredToBlueScoringZone()
        {
            var engine = new TrainingScenarioEngine();
            TrainingScenarioDef def = engine.StartScenario("cycle-rush");

            Assert.Equal(SimInteractionMode.PhysicsInteraction, def.RecommendedPhysicsMode);
            Assert.Equal(3, def.TargetPieces.Count);
            Assert.True(def.ScoringZone.HasValue);

            ScoringZoneRect zone = def.ScoringZone.Value;
            Assert.Equal(0.25, zone.MinWx, 3);
            Assert.Equal(2.35, zone.MaxWx, 3);
            Assert.Equal(2.3, zone.MinWy, 3);
            Assert.Equal(5.93, zone.MaxWy, 3);

            var robot = new RobotTelemetrySample(2.0, 4.115, 0.0, 1.0);
            var pieces = new List<WpiPoint2D>
            {
                new WpiPoint2D(4.2, 4.115),
                new WpiPoint2D(6.0, 2.3),
                new WpiPoint2D(6.0, 5.9)
            };

            // Initially 0 scored
            TrainingSnapshot snap = engine.Step(robot, 2.0, pieces);
            Assert.Equal(0, snap.ScoredPieces);
            Assert.Equal(TrainingScenarioStatus.Running, snap.Status);

            // Push Note 0 inside Blue Scoring Zone
            pieces[0] = new WpiPoint2D(1.5, 4.115);
            snap = engine.Step(robot, 5.0, pieces);
            Assert.True(snap.ObjectiveCompletedThisStep);
            Assert.Equal(1, snap.ScoredPieces);
            Assert.True(snap.ScoredPieceFlags[0]);

            // Even if Note 0 rolls back outside, it remains scored and Note 1 scores cleanly
            pieces[0] = new WpiPoint2D(3.0, 4.115);
            pieces[1] = new WpiPoint2D(0.5, 2.5);
            snap = engine.Step(robot, 8.0, pieces);
            Assert.Equal(2, snap.ScoredPieces);
            Assert.Equal(TrainingScenarioStatus.Running, snap.Status);

            // Push Note 2 into zone at 28.0s total -> Silver (<= 38s, > 25s)
            pieces[2] = new WpiPoint2D(2.30, 5.90);
            snap = engine.Step(robot, 13.0, pieces);
            Assert.Equal(3, snap.ScoredPieces);
            Assert.Equal(TrainingScenarioStatus.Completed, snap.Status);
            Assert.Equal(28.0, snap.TotalSec, 3);
            Assert.Equal(TrainingMedal.Silver, snap.Medal);
        }

        [Fact]
        public void DefenseGauntlet_AnimatesPatrollingDefendersInOppositePhaseAndAppliesFoulPenalty()
        {
            var engine = new TrainingScenarioEngine();
            TrainingScenarioDef def = engine.StartScenario("defense-gauntlet");

            Assert.Equal(SimInteractionMode.PhysicsInteraction, def.RecommendedPhysicsMode);
            Assert.Equal(4, def.Cones.Count);
            Assert.Equal(2, def.Defenders.Count);
            Assert.Equal(6, def.Checkpoints.Count);
            Assert.Equal(3.0, def.ObstaclePenaltySec, 3);
            Assert.Equal(1.5, def.PenaltyCooldownSec, 3);

            // Sample defender patrol motion over multiple seconds
            for (int step = 0; step < 30; step++)
            {
                TrainingSnapshot s = engine.Step(new RobotTelemetrySample(1.6, 4.115, 0.0, 0.0), 0.2);
                Assert.Equal(2, s.Defenders.Count);

                DefenderState d0 = s.Defenders[0];
                DefenderState d1 = s.Defenders[1];

                Assert.Equal(6.4, d0.Wx, 3);
                Assert.Equal(10.6, d1.Wx, 3);
                Assert.InRange(d0.Wy, 1.799, 6.401);
                Assert.InRange(d1.Wy, 1.799, 6.401);

                // Opposite phase symmetry around center y = 4.1 -> d0.Wy + d1.Wy == 8.2
                Assert.Equal(8.2, d0.Wy + d1.Wy, 3);

                // Verify locked WPILib -> Unity conversion on defender positions
                SimVector3 expectedUnity = AxisConverterCore.WpiToUnity(d0.Wx, d0.Wy, 0.0);
                Assert.Equal(expectedUnity, d0.UnityPosition);
            }

            // Collide directly with Defender 0's current live position -> +3.0s foul penalty
            TrainingSnapshot beforeHit = engine.GetSnapshot();
            DefenderState liveD0 = beforeHit.Defenders[0];
            TrainingSnapshot hitSnap = engine.Step(new RobotTelemetrySample(liveD0.Wx, liveD0.Wy, 0.0, 2.0), 0.1);
            Assert.True(hitSnap.PenaltyTriggeredThisStep);
            Assert.Equal(1, hitSnap.PenaltyCount);
            Assert.Equal(3.0, hitSnap.PenaltySec, 3);

            // Within 1.5s cooldown -> no second penalty
            TrainingSnapshot cooldownSnap = engine.Step(new RobotTelemetrySample(liveD0.Wx, liveD0.Wy, 0.0, 2.0), 0.5);
            Assert.False(cooldownSnap.PenaltyTriggeredThisStep);
            Assert.Equal(1, cooldownSnap.PenaltyCount);

            // Clear all 6 gates to finish
            TrainingSnapshot finish = null;
            foreach (CheckpointGateDef gate in def.Checkpoints)
            {
                finish = engine.Step(new RobotTelemetrySample(gate.Wx, gate.Wy, gate.HeadingDeg, 2.5), 1.5);
            }

            Assert.Equal(TrainingScenarioStatus.Completed, finish.Status);
            Assert.Equal(6, finish.CheckpointsPassed);
            Assert.Equal(3.0, finish.PenaltySec, 3);
        }

        [Fact]
        public void BlindPov_RequiresFourGatesBeforeFinalPrecisionDock()
        {
            var engine = new TrainingScenarioEngine();
            TrainingScenarioDef def = engine.StartScenario("blind-pov");

            Assert.Equal(2.2, def.StartPose.Wx, 3);
            Assert.Equal(1.8, def.StartPose.Wy, 3);
            Assert.Equal(0, def.RecommendedCameraIndex); // Red Station 1
            Assert.Equal(4, def.Cones.Count);
            Assert.Equal(4, def.Checkpoints.Count);
            Assert.Single(def.DockZones);

            DockZoneDef finalDock = def.DockZones[0];
            Assert.Equal(13.8, finalDock.Wx, 3);
            Assert.Equal(6.4, finalDock.Wy, 3);
            Assert.Equal(0.0, finalDock.TargetHeadingDeg, 3);
            Assert.Equal(0.38, finalDock.PositionToleranceMeters, 3);
            Assert.Equal(15.0, finalDock.HeadingToleranceDeg, 3);
            Assert.Equal(0.60, finalDock.HoldDurationSec, 3);

            // Sitting on final dock BEFORE clearing gates 1..4 should NOT lock or complete
            TrainingSnapshot earlyDock = engine.Step(new RobotTelemetrySample(13.8, 6.4, 0.0, 0.0), 1.0);
            Assert.False(earlyDock.InDockTolerance);
            Assert.Equal(0, earlyDock.DocksCompleted);
            Assert.Equal(TrainingScenarioStatus.Running, earlyDock.Status);

            // Clear all 4 gates
            TrainingSnapshot snap = null;
            foreach (CheckpointGateDef gate in def.Checkpoints)
            {
                snap = engine.Step(new RobotTelemetrySample(gate.Wx, gate.Wy, gate.HeadingDeg, 2.0), 3.0);
            }
            Assert.Equal(4, snap.CheckpointsPassed);
            Assert.Equal(TrainingScenarioStatus.Running, snap.Status);

            // Hold inside final dock tolerance (0.30m away, 12 deg heading error, 0.1 m/s) for 0.60s
            snap = engine.Step(new RobotTelemetrySample(13.8 + 0.30, 6.4, 12.0, 0.10), 0.30);
            Assert.True(snap.InDockTolerance);
            Assert.Equal(0.50, snap.DockHoldProgress, 3);

            snap = engine.Step(new RobotTelemetrySample(13.8 + 0.25, 6.4, -10.0, 0.05), 0.30);
            Assert.Equal(TrainingScenarioStatus.Completed, snap.Status);
            Assert.Equal(1, snap.DocksCompleted);
            Assert.Equal(5, snap.ProgressIndex);
            Assert.Equal(5, snap.ProgressTotal);
            Assert.Equal(TrainingMedal.Gold, snap.Medal); // 13.6s <= 24s Gold
        }

        [Theory]
        [InlineData("figure8", 18.0, TrainingMedal.Gold)]
        [InlineData("figure8", 26.0, TrainingMedal.Silver)]
        [InlineData("figure8", 40.0, TrainingMedal.Bronze)]
        [InlineData("figure8", 40.1, TrainingMedal.Complete)]
        [InlineData("box-dock", 20.0, TrainingMedal.Gold)]
        [InlineData("box-dock", 30.0, TrainingMedal.Silver)]
        [InlineData("box-dock", 45.0, TrainingMedal.Bronze)]
        [InlineData("box-dock", 50.0, TrainingMedal.Complete)]
        [InlineData("field-rel-spin", 16.0, TrainingMedal.Gold)]
        [InlineData("field-rel-spin", 24.0, TrainingMedal.Silver)]
        [InlineData("field-rel-spin", 36.0, TrainingMedal.Bronze)]
        [InlineData("field-rel-spin", 39.0, TrainingMedal.Complete)]
        [InlineData("cycle-rush", 25.0, TrainingMedal.Gold)]
        [InlineData("cycle-rush", 38.0, TrainingMedal.Silver)]
        [InlineData("cycle-rush", 55.0, TrainingMedal.Bronze)]
        [InlineData("cycle-rush", 60.0, TrainingMedal.Complete)]
        [InlineData("defense-gauntlet", 22.0, TrainingMedal.Gold)]
        [InlineData("defense-gauntlet", 32.0, TrainingMedal.Silver)]
        [InlineData("defense-gauntlet", 48.0, TrainingMedal.Bronze)]
        [InlineData("defense-gauntlet", 55.0, TrainingMedal.Complete)]
        [InlineData("blind-pov", 24.0, TrainingMedal.Gold)]
        [InlineData("blind-pov", 35.0, TrainingMedal.Silver)]
        [InlineData("blind-pov", 50.0, TrainingMedal.Bronze)]
        [InlineData("blind-pov", 65.0, TrainingMedal.Complete)]
        public void MedalThresholds_GradeAllSixScenariosAccurately(string scenarioId, double totalSec, TrainingMedal expected)
        {
            TrainingScenarioDef def = TrainingScenarioCatalog.GetById(scenarioId);
            Assert.NotNull(def);
            Assert.Equal(expected, def.Medals.Grade(totalSec));
        }

        [Fact]
        public void PersonalBestTracking_LifecycleCycleAndPersistence_WorkCleanly()
        {
            var engine = new TrainingScenarioEngine();

            // Pre-load saved PB
            engine.LoadPersonalBests(new Dictionary<string, double>
            {
                { "figure8", 22.5 }
            });
            Assert.Equal(22.5, engine.GetPersonalBest("figure8"));

            // Slower run (24.0s) must NOT overwrite PB
            TrainingScenarioDef fig8 = engine.StartScenario("figure8");
            TrainingSnapshot snap = null;
            foreach (CheckpointGateDef gate in fig8.Checkpoints)
            {
                snap = engine.Step(new RobotTelemetrySample(gate.Wx, gate.Wy, 0.0, 1.0), 3.0);
            }
            Assert.Equal(TrainingScenarioStatus.Completed, snap.Status);
            Assert.Equal(24.0, snap.TotalSec, 3);
            Assert.Equal(TrainingMedal.Silver, snap.Medal);
            Assert.False(snap.IsNewPersonalBest);
            Assert.Equal(22.5, engine.GetPersonalBest("figure8"));

            // Restart preserves PB and faster run (12.0s) sets new PB!
            engine.RestartScenario();
            Assert.Equal(TrainingScenarioStatus.Running, engine.Status);
            foreach (CheckpointGateDef gate in fig8.Checkpoints)
            {
                snap = engine.Step(new RobotTelemetrySample(gate.Wx, gate.Wy, 0.0, 2.0), 1.5);
            }
            Assert.Equal(TrainingScenarioStatus.Completed, snap.Status);
            Assert.Equal(12.0, snap.TotalSec, 3);
            Assert.Equal(TrainingMedal.Gold, snap.Medal);
            Assert.True(snap.IsNewPersonalBest);
            Assert.Equal(12.0, engine.GetPersonalBest("figure8"));

            // Stop returns to Free Practice
            engine.StopScenario();
            Assert.Equal(TrainingScenarioStatus.Idle, engine.Status);
            Assert.Null(engine.ActiveScenario);
            Assert.Equal("free", engine.GetSnapshot().ScenarioId);

            // CycleNextScenario walks all 6 drills then returns to Free Practice (null)
            for (int i = 0; i < 6; i++)
            {
                TrainingScenarioDef next = engine.CycleNextScenario();
                Assert.NotNull(next);
                Assert.Equal(TrainingScenarioCatalog.All[i].Id, next.Id);
            }
            Assert.Null(engine.CycleNextScenario());
            Assert.Equal(TrainingScenarioStatus.Idle, engine.Status);

            // Invalid scenario ID throws ArgumentException
            Assert.Throws<ArgumentException>(() => engine.StartScenario("invalid-drill-id"));
        }

        [Fact]
        public void WebSimParity_ExactCoordinatesRadiiDefenderPeriodAndBlindPovOrder_MatchMillimeterForMillimeter()
        {
            // 1. figure8: 8 gates radius 0.78, 2 cones radius 0.2
            TrainingScenarioDef fig8 = TrainingScenarioCatalog.GetById("figure8");
            Assert.Equal(8, fig8.Checkpoints.Count);
            Assert.Equal((4.2, 5.45, 0.78), (fig8.Checkpoints[0].Wx, fig8.Checkpoints[0].Wy, fig8.Checkpoints[0].RadiusMeters));
            Assert.Equal((6.8, 5.45, 0.78), (fig8.Checkpoints[1].Wx, fig8.Checkpoints[1].Wy, fig8.Checkpoints[1].RadiusMeters));
            Assert.Equal((8.23, 4.115, 0.78), (fig8.Checkpoints[2].Wx, fig8.Checkpoints[2].Wy, fig8.Checkpoints[2].RadiusMeters));
            Assert.Equal((9.7, 2.75, 0.78), (fig8.Checkpoints[3].Wx, fig8.Checkpoints[3].Wy, fig8.Checkpoints[3].RadiusMeters));
            Assert.Equal((12.6, 4.115, 0.78), (fig8.Checkpoints[4].Wx, fig8.Checkpoints[4].Wy, fig8.Checkpoints[4].RadiusMeters));
            Assert.Equal((9.7, 5.45, 0.78), (fig8.Checkpoints[5].Wx, fig8.Checkpoints[5].Wy, fig8.Checkpoints[5].RadiusMeters));
            Assert.Equal((8.23, 4.115, 0.78), (fig8.Checkpoints[6].Wx, fig8.Checkpoints[6].Wy, fig8.Checkpoints[6].RadiusMeters));
            Assert.Equal((4.2, 2.75, 0.78), (fig8.Checkpoints[7].Wx, fig8.Checkpoints[7].Wy, fig8.Checkpoints[7].RadiusMeters));
            Assert.All(fig8.Cones, c => Assert.Equal(0.2, c.RadiusMeters, 4));

            // 2. field-rel-spin: 6 orbital gates radius 0.78, 1 center cone radius 0.22
            TrainingScenarioDef orbit = TrainingScenarioCatalog.GetById("field-rel-spin");
            Assert.All(orbit.Checkpoints, g => Assert.Equal(0.78, g.RadiusMeters, 4));
            Assert.Equal(0.22, orbit.Cones[0].RadiusMeters, 4);

            // 3. defense-gauntlet: 6 gates radius 0.8, 4 cones radius 0.18, 2 defenders period 5.2s & radius 0.43
            TrainingScenarioDef defG = TrainingScenarioCatalog.GetById("defense-gauntlet");
            Assert.Equal((4.5, 4.115, 0.8), (defG.Checkpoints[0].Wx, defG.Checkpoints[0].Wy, defG.Checkpoints[0].RadiusMeters));
            Assert.Equal((8.5, 4.115, 0.8), (defG.Checkpoints[1].Wx, defG.Checkpoints[1].Wy, defG.Checkpoints[1].RadiusMeters));
            Assert.Equal((13.2, 5.6, 0.8), (defG.Checkpoints[2].Wx, defG.Checkpoints[2].Wy, defG.Checkpoints[2].RadiusMeters));
            Assert.Equal((13.2, 2.6, 0.8), (defG.Checkpoints[3].Wx, defG.Checkpoints[3].Wy, defG.Checkpoints[3].RadiusMeters));
            Assert.Equal((8.5, 4.115, 0.8), (defG.Checkpoints[4].Wx, defG.Checkpoints[4].Wy, defG.Checkpoints[4].RadiusMeters));
            Assert.Equal((2.2, 4.115, 0.8), (defG.Checkpoints[5].Wx, defG.Checkpoints[5].Wy, defG.Checkpoints[5].RadiusMeters));

            Assert.Equal((3.9, 5.3, 0.18), (defG.Cones[0].Wx, defG.Cones[0].Wy, defG.Cones[0].RadiusMeters));
            Assert.Equal((3.9, 2.9, 0.18), (defG.Cones[1].Wx, defG.Cones[1].Wy, defG.Cones[1].RadiusMeters));
            Assert.Equal((8.5, 5.5, 0.18), (defG.Cones[2].Wx, defG.Cones[2].Wy, defG.Cones[2].RadiusMeters));
            Assert.Equal((8.5, 2.7, 0.18), (defG.Cones[3].Wx, defG.Cones[3].Wy, defG.Cones[3].RadiusMeters));

            Assert.All(defG.Defenders, d =>
            {
                Assert.Equal(5.2, d.PeriodSec, 6);
                Assert.Equal(0.43, d.CollisionRadiusMeters, 4);
            });

            // 4. blind-pov: 4 gates radius 0.8 in exact South (8.23, 1.8) -> North (8.23, 6.4) order & 4 cones radius 0.18
            TrainingScenarioDef blind = TrainingScenarioCatalog.GetById("blind-pov");
            Assert.Equal((5.2, 3.6, 0.8), (blind.Checkpoints[0].Wx, blind.Checkpoints[0].Wy, blind.Checkpoints[0].RadiusMeters));
            Assert.Equal((8.23, 1.8, 0.8), (blind.Checkpoints[1].Wx, blind.Checkpoints[1].Wy, blind.Checkpoints[1].RadiusMeters));
            Assert.Equal((8.23, 6.4, 0.8), (blind.Checkpoints[2].Wx, blind.Checkpoints[2].Wy, blind.Checkpoints[2].RadiusMeters));
            Assert.Equal((11.8, 4.115, 0.8), (blind.Checkpoints[3].Wx, blind.Checkpoints[3].Wy, blind.Checkpoints[3].RadiusMeters));

            Assert.Equal((7.2, 2.4, 0.18), (blind.Cones[0].Wx, blind.Cones[0].Wy, blind.Cones[0].RadiusMeters));
            Assert.Equal((7.2, 5.8, 0.18), (blind.Cones[1].Wx, blind.Cones[1].Wy, blind.Cones[1].RadiusMeters));
            Assert.Equal((9.4, 3.3, 0.18), (blind.Cones[2].Wx, blind.Cones[2].Wy, blind.Cones[2].RadiusMeters));
            Assert.Equal((9.4, 5.0, 0.18), (blind.Cones[3].Wx, blind.Cones[3].Wy, blind.Cones[3].RadiusMeters));
        }

        [Fact]
        public void PerObstacleCooldowns_ApplyIndependentlyAcrossDifferentObstacles()
        {
            var engine = new TrainingScenarioEngine();
            engine.StartScenario("defense-gauntlet");

            // Hit Cone 0 at (3.9, 5.3)
            TrainingSnapshot s1 = engine.Step(new RobotTelemetrySample(3.9, 5.3, 0.0, 1.0), 0.1);
            Assert.True(s1.PenaltyTriggeredThisStep);
            Assert.Equal(1, s1.PenaltyCount);

            // Immediately (0.1s later, well inside Cone 0's 1.5s cooldown) hit Cone 1 at (3.9, 2.9) -> MUST trigger independently!
            TrainingSnapshot s2 = engine.Step(new RobotTelemetrySample(3.9, 2.9, 0.0, 1.0), 0.1);
            Assert.True(s2.PenaltyTriggeredThisStep);
            Assert.Equal(2, s2.PenaltyCount);
            Assert.Equal(6.0, s2.PenaltySec, 3);

            // Re-hitting Cone 0 immediately is still on Cone 0's cooldown -> no 3rd penalty
            TrainingSnapshot s3 = engine.Step(new RobotTelemetrySample(3.9, 5.3, 0.0, 1.0), 0.1);
            Assert.False(s3.PenaltyTriggeredThisStep);
            Assert.Equal(2, s3.PenaltyCount);
        }

        [Fact]
        public void Step_ResistsNaNAndInfinityTelemetryWithoutPoisoningState()
        {
            var engine = new TrainingScenarioEngine();
            TrainingScenarioDef orbit = engine.StartScenario("field-rel-spin");

            // Feed non-finite dt and non-finite robot pose/heading/speed
            TrainingSnapshot bad1 = engine.Step(new RobotTelemetrySample(double.NaN, 4.115, 0.0, 1.0), double.NaN);
            TrainingSnapshot bad2 = engine.Step(new RobotTelemetrySample(5.43, double.PositiveInfinity, double.NaN, double.NegativeInfinity), double.PositiveInfinity);

            Assert.Equal(0.0, bad2.ElapsedSec, 6);
            Assert.Equal(0.0, bad2.CumulativeSpinDeg, 6);
            Assert.Equal(0, bad2.PenaltyCount);
            Assert.Equal(TrainingScenarioStatus.Running, bad2.Status);

            // Subsequent valid steps still evaluate normally without NaN poisoning
            TrainingSnapshot good = engine.Step(new RobotTelemetrySample(orbit.Checkpoints[0].Wx, orbit.Checkpoints[0].Wy, 45.0, 1.0), 0.5);
            Assert.Equal(0.5, good.ElapsedSec, 6);
            Assert.Equal(1, good.CheckpointsPassed);
            Assert.False(double.IsNaN(good.CumulativeSpinDeg));

            // Cycle rush ignores NaN piece positions
            engine.StartScenario("cycle-rush");
            TrainingSnapshot crBad = engine.Step(
                new RobotTelemetrySample(2.0, 4.115, 0.0, 0.0),
                0.5,
                new[] { new WpiPoint2D(double.NaN, 4.115), new WpiPoint2D(1.0, double.PositiveInfinity), new WpiPoint2D(1.5, 4.115) });
            Assert.Equal(1, crBad.ScoredPieces);
            Assert.True(crBad.ScoredPieceFlags[2]);

            // Medal grading resists NaN
            Assert.Equal(TrainingMedal.None, orbit.Medals.Grade(double.NaN));
            Assert.Equal(TrainingMedal.None, orbit.Medals.Grade(double.PositiveInfinity));
        }

        private static void AssertInsideField(WpiPoint2D pt)
        {
            Assert.InRange(pt.Wx, 0.0, AxisConverterCore.FieldLengthMeters);
            Assert.InRange(pt.Wy, 0.0, AxisConverterCore.FieldWidthMeters);
        }
    }
}
