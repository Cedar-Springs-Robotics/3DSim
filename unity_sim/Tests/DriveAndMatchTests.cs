using System;
using System.Threading.Tasks;
using FrcSim.Core;
using Xunit;

namespace FrcSim.Tests
{
    public class DriveAndMatchTests
    {
        [Theory]
        [InlineData(DriveMode.SwerveField, "swerve-field")]
        [InlineData(DriveMode.SwerveRobot, "swerve-robot")]
        [InlineData(DriveMode.Arcade, "arcade")]
        [InlineData(DriveMode.Tank, "tank")]
        public void DriveMode_Nt4StringRoundTrip_MatchesExactContract(DriveMode mode, string expectedNt)
        {
            string serialized = DriveModeUtil.ToNtString(mode);
            Assert.Equal(expectedNt, serialized);
            Assert.Equal(mode, DriveModeUtil.ParseNtString(serialized));
            Assert.Equal(mode, DriveModeUtil.ParseNtString("  " + serialized.ToUpperInvariant() + "  "));
            Assert.False(string.IsNullOrWhiteSpace(DriveModeUtil.GetDisplayName(mode)));
            Assert.False(string.IsNullOrWhiteSpace(DriveModeUtil.GetControlsLegend(mode)));
        }

        [Fact]
        public void DriveMode_ParseFallbackUnderscoreNormalizationAndCycleOrder_WorkCleanly()
        {
            Assert.Equal(DriveMode.SwerveRobot, DriveModeUtil.ParseNtString(null));
            Assert.Equal(DriveMode.SwerveRobot, new MatchScoringState().DriveMode);
            Assert.Equal(DriveMode.SwerveField, DriveModeUtil.ParseNtString("swerve_field"));
            Assert.Equal(DriveMode.SwerveRobot, DriveModeUtil.ParseNtString("SWERVE_ROBOT"));
            Assert.Equal(DriveMode.Tank, DriveModeUtil.ParseNtString("unknown-mode", DriveMode.Tank));

            var (diagFwd, diagStrafe) = DriveModeUtil.NormalizeSwerveTranslation(1.0, 1.0);
            Assert.True(Math.Sqrt(diagFwd * diagFwd + diagStrafe * diagStrafe) <= 1.0 + 1e-9);
            Assert.Equal(1.0 / Math.Sqrt(2.0), diagFwd, 6);
            Assert.Equal(1.0 / Math.Sqrt(2.0), diagStrafe, 6);

            var (nanFwd, nanStrafe) = DriveModeUtil.NormalizeSwerveTranslation(double.NaN, double.PositiveInfinity);
            Assert.Equal(0.0, nanFwd, 6);
            Assert.Equal(0.0, nanStrafe, 6);

            DriveMode cur = DriveMode.SwerveField;
            cur = DriveModeUtil.CycleNext(cur);
            Assert.Equal(DriveMode.SwerveRobot, cur);
            cur = DriveModeUtil.CycleNext(cur);
            Assert.Equal(DriveMode.Arcade, cur);
            cur = DriveModeUtil.CycleNext(cur);
            Assert.Equal(DriveMode.Tank, cur);
            cur = DriveModeUtil.CycleNext(cur);
            Assert.Equal(DriveMode.SwerveField, cur);
        }

        [Fact]
        public void ArcadeAndTankKinematics_NaNAndInfinityInputs_AreSafelyGuarded()
        {
            DifferentialSwerveResult arcadeNan = ArcadeAndTankKinematics.ComputeArcade(double.NaN, double.PositiveInfinity, 4.8);
            Assert.False(double.IsNaN(arcadeNan.LeftSpeedMps));
            Assert.False(double.IsNaN(arcadeNan.RightSpeedMps));
            Assert.Equal(-4.8, arcadeNan.LeftSpeedMps, 6);
            Assert.Equal(4.8, arcadeNan.RightSpeedMps, 6);

            DifferentialSwerveResult tankNan = ArcadeAndTankKinematics.ComputeTank(double.NaN, double.NegativeInfinity, 4.8);
            Assert.Equal(0.0, tankNan.LeftSpeedMps, 6);
            Assert.Equal(-4.8, tankNan.RightSpeedMps, 6);

            Assert.Throws<ArgumentOutOfRangeException>(() => ArcadeAndTankKinematics.ComputeArcade(0.5, 0.0, double.NaN));
            Assert.Throws<ArgumentOutOfRangeException>(() => ArcadeAndTankKinematics.ComputeTank(0.5, 0.5, 4.8, double.PositiveInfinity));
        }

        [Fact]
        public void ScoringVisualEventClassifier_OnlyMatchesActualScoringEvents()
        {
            Assert.True(ScoringFieldGeometry.TryClassifyScoringVisualEvent("+5 AUTO SPEAKER!", out string cmd1));
            Assert.Equal(ScoringCommands.ShootSpeaker, cmd1);

            Assert.True(ScoringFieldGeometry.TryClassifyScoringVisualEvent("+2 TELEOP SPEAKER!", out string cmd2));
            Assert.Equal(ScoringCommands.ShootSpeaker, cmd2);

            Assert.True(ScoringFieldGeometry.TryClassifyScoringVisualEvent("+2 AUTO AMP!", out string cmd3));
            Assert.Equal(ScoringCommands.ScoreAmp, cmd3);

            Assert.True(ScoringFieldGeometry.TryClassifyScoringVisualEvent("+1 TELEOP AMP!", out string cmd4));
            Assert.Equal(ScoringCommands.ScoreAmp, cmd4);

            // Must NOT trigger shot visuals on non-scoring status/error messages
            Assert.False(ScoringFieldGeometry.TryClassifyScoringVisualEvent("OUT OF SPEAKER RANGE", out _));
            Assert.False(ScoringFieldGeometry.TryClassifyScoringVisualEvent("AMP-SIDE AUTO", out _));
            Assert.False(ScoringFieldGeometry.TryClassifyScoringVisualEvent("+2 LEAVE BONUS!", out _));
            Assert.False(ScoringFieldGeometry.TryClassifyScoringVisualEvent("NOTE INTAKED", out _));
            Assert.False(ScoringFieldGeometry.TryClassifyScoringVisualEvent("", out _));
        }

        [Theory]
        [InlineData(SpeedProfile.Rookie, "rookie", 2.5, 3.0)]
        [InlineData(SpeedProfile.Standard, "standard", 4.8, 5.5)]
        [InlineData(SpeedProfile.Turbo, "turbo", 5.5, 6.8)]
        public void SpeedProfile_Nt4StringRoundTripAndSpeeds_MatchContract(
            SpeedProfile profile,
            string expectedNt,
            double expectedLinearMps,
            double expectedAngularRadPerSec)
        {
            string serialized = SpeedProfileUtil.ToNtString(profile);
            Assert.Equal(expectedNt, serialized);
            Assert.Equal(profile, SpeedProfileUtil.ParseNtString(serialized));
            Assert.Equal(profile, SpeedProfileUtil.ParseNtString(serialized.ToUpperInvariant()));
            Assert.Equal(expectedLinearMps, SpeedProfileUtil.GetMaxLinearSpeedMps(profile), 6);
            Assert.Equal(expectedAngularRadPerSec, SpeedProfileUtil.GetMaxAngularSpeedRadPerSec(profile), 6);
        }

        [Fact]
        public void SpeedProfile_CycleOrder_WrapsAround()
        {
            SpeedProfile p = SpeedProfile.Rookie;
            p = SpeedProfileUtil.CycleNext(p);
            Assert.Equal(SpeedProfile.Standard, p);
            p = SpeedProfileUtil.CycleNext(p);
            Assert.Equal(SpeedProfile.Turbo, p);
            p = SpeedProfileUtil.CycleNext(p);
            Assert.Equal(SpeedProfile.Rookie, p);
            Assert.Equal(SpeedProfile.Standard, SpeedProfileUtil.ParseNtString("invalid"));
        }

        [Theory]
        [InlineData(MatchPhase.Standby, "STANDBY")]
        [InlineData(MatchPhase.Auton, "AUTON")]
        [InlineData(MatchPhase.Teleop, "TELEOP")]
        [InlineData(MatchPhase.Finished, "FINISHED")]
        public void MatchPhase_Nt4StringRoundTrip_MatchesContract(MatchPhase phase, string expectedNt)
        {
            Assert.Equal(expectedNt, MatchPhaseUtil.ToNtString(phase));
            Assert.Equal(phase, MatchPhaseUtil.ParseNtString(expectedNt));
            Assert.Equal(phase, MatchPhaseUtil.ParseNtString(expectedNt.ToLowerInvariant()));
        }

        [Fact]
        public void ArcadeKinematics_LocksAllFourModulesToZeroDegreesAndComputesDifferentialVelocity()
        {
            double maxSpeed = SpeedProfileUtil.GetMaxLinearSpeedMps(SpeedProfile.Standard); // 4.8 m/s

            // Pure forward
            DifferentialSwerveResult fwd = ArcadeAndTankKinematics.ComputeArcade(1.0, 0.0, maxSpeed);
            AssertAllSteerAnglesZero(fwd);
            Assert.Equal(maxSpeed, fwd.LeftSpeedMps, 6);
            Assert.Equal(maxSpeed, fwd.RightSpeedMps, 6);
            Assert.Equal(maxSpeed, fwd.FlSpeedMps, 6);
            Assert.Equal(maxSpeed, fwd.BlSpeedMps, 6);
            Assert.Equal(maxSpeed, fwd.FrSpeedMps, 6);
            Assert.Equal(maxSpeed, fwd.BrSpeedMps, 6);
            Assert.Equal(maxSpeed, fwd.VxMps, 6);
            Assert.Equal(0.0, fwd.VyMps, 6);
            Assert.Equal(0.0, fwd.OmegaRadPerSec, 6);

            // Pure CCW turn in place (turn = +1.0 -> right forward, left reverse)
            DifferentialSwerveResult spin = ArcadeAndTankKinematics.ComputeArcade(0.0, 1.0, maxSpeed);
            AssertAllSteerAnglesZero(spin);
            Assert.Equal(-maxSpeed, spin.LeftSpeedMps, 6);
            Assert.Equal(maxSpeed, spin.RightSpeedMps, 6);
            Assert.Equal(0.0, spin.VxMps, 6);
            Assert.Equal((2.0 * maxSpeed) / ArcadeAndTankKinematics.DefaultTrackWidthMeters, spin.OmegaRadPerSec, 6);

            // Combined throttle + turn with squared input shaping (0.5 -> 0.25)
            DifferentialSwerveResult curve = ArcadeAndTankKinematics.ComputeArcade(0.5, 0.5, maxSpeed, squareInputs: true);
            AssertAllSteerAnglesZero(curve);
            Assert.Equal(0.0, curve.LeftSpeedMps, 6);
            Assert.Equal(0.5 * maxSpeed, curve.RightSpeedMps, 6);
            Assert.Equal(0.25 * maxSpeed, curve.VxMps, 6);
            Assert.True(curve.OmegaRadPerSec > 0.0);

            // Saturation clamping: throttle=1, turn=1 -> normalized so max wheel speed never exceeds maxSpeed
            DifferentialSwerveResult sat = ArcadeAndTankKinematics.ComputeArcade(1.0, 1.0, maxSpeed, squareInputs: false);
            AssertAllSteerAnglesZero(sat);
            Assert.True(Math.Abs(sat.LeftSpeedMps) <= maxSpeed + 1e-9);
            Assert.True(Math.Abs(sat.RightSpeedMps) <= maxSpeed + 1e-9);
            Assert.Equal(0.0, sat.LeftSpeedMps, 6);
            Assert.Equal(maxSpeed, sat.RightSpeedMps, 6);
        }

        [Fact]
        public void TankKinematics_DifferentialSpinInPlace_LocksSteerToZeroAndSpinsRobot()
        {
            double maxSpeed = SpeedProfileUtil.GetMaxLinearSpeedMps(SpeedProfile.Turbo); // 5.5 m/s

            // QA check: leftTrack = +0.8, rightTrack = -0.8
            DifferentialSwerveResult spinCw = ArcadeAndTankKinematics.ComputeTank(0.8, -0.8, maxSpeed);
            AssertAllSteerAnglesZero(spinCw);
            Assert.Equal(0.8 * maxSpeed, spinCw.FlSpeedMps, 6);
            Assert.Equal(0.8 * maxSpeed, spinCw.BlSpeedMps, 6);
            Assert.Equal(-0.8 * maxSpeed, spinCw.FrSpeedMps, 6);
            Assert.Equal(-0.8 * maxSpeed, spinCw.BrSpeedMps, 6);
            Assert.Equal(0.0, spinCw.VxMps, 6);
            Assert.Equal(0.0, spinCw.VyMps, 6);
            Assert.Equal((-1.6 * maxSpeed) / 0.70, spinCw.OmegaRadPerSec, 6);
            Assert.True(spinCw.OmegaRadPerSec < 0.0);

            // Pose integration spins heading in place without translating
            var start = new WpiPose2D(4.0, 4.115, 0.0);
            WpiPose2D after = ArcadeAndTankKinematics.IntegratePose(start, spinCw, 0.1);
            Assert.Equal(start.Wx, after.Wx, 6);
            Assert.Equal(start.Wy, after.Wy, 6);
            Assert.True(after.HeadingDeg < 0.0);

            // Rookie profile caps top speed to 2.5 m/s
            double rookieMax = SpeedProfileUtil.GetMaxLinearSpeedMps(SpeedProfile.Rookie);
            DifferentialSwerveResult rookieFwd = ArcadeAndTankKinematics.ComputeTank(1.0, 1.0, rookieMax);
            AssertAllSteerAnglesZero(rookieFwd);
            Assert.Equal(2.5, rookieFwd.VxMps, 6);
        }

        [Fact]
        public void AutonCatalog_ContainsAllFourRoutinesWithValidFieldGeometryAndExpectedScores()
        {
            Assert.Equal(4, AutonCatalog.All.Count);

            var expected = new[]
            {
                (AutonCatalog.MobilityId, 2, false),
                (AutonCatalog.OnePieceScoreId, 7, true),
                (AutonCatalog.TwoPieceCenterId, 12, true),
                (AutonCatalog.AmpSideAutoId, 9, true)
            };

            foreach (var (id, points, preload) in expected)
            {
                AutonRoutineDef def = AutonCatalog.GetById(id);
                Assert.NotNull(def);
                Assert.Equal(id, def.Id);
                Assert.Equal(points, def.ExpectedPoints);
                Assert.Equal(preload, def.PreloadGamePiece);
                Assert.NotEmpty(def.Steps);
                AssertInField(def.StartPose.Wx, def.StartPose.Wy);

                foreach (AutonStepDef step in def.Steps)
                {
                    AssertInField(step.TargetPose.Wx, step.TargetPose.Wy);
                    Assert.False(string.IsNullOrWhiteSpace(step.Label));
                }
            }

            // Cycle through all 4 routines and wrap
            Assert.Equal(AutonCatalog.OnePieceScoreId, AutonCatalog.GetNext(AutonCatalog.MobilityId).Id);
            Assert.Equal(AutonCatalog.TwoPieceCenterId, AutonCatalog.GetNext(AutonCatalog.OnePieceScoreId).Id);
            Assert.Equal(AutonCatalog.AmpSideAutoId, AutonCatalog.GetNext(AutonCatalog.TwoPieceCenterId).Id);
            Assert.Equal(AutonCatalog.MobilityId, AutonCatalog.GetNext(AutonCatalog.AmpSideAutoId).Id);
        }

        [Theory]
        [InlineData(AutonCatalog.MobilityId, 2, 0, 0, true)]
        [InlineData(AutonCatalog.OnePieceScoreId, 7, 1, 0, true)]
        [InlineData(AutonCatalog.TwoPieceCenterId, 12, 2, 0, true)]
        [InlineData(AutonCatalog.AmpSideAutoId, 9, 1, 1, true)]
        public void MatchScoringEvaluator_AllFourAutonRoutines_EarnExactExpectedScores(
            string autonId,
            int expectedTotal,
            int expectedSpeakers,
            int expectedAmps,
            bool expectedLeave)
        {
            var eval = new MatchScoringEvaluator();
            MatchScoringState state = eval.EvaluateAutonRoutine(autonId);

            Assert.Equal(MatchPhase.Auton, state.Phase);
            Assert.Equal(expectedTotal, state.TotalScore);
            Assert.Equal(expectedTotal, state.AutoScore);
            Assert.Equal(0, state.TeleopScore);
            Assert.Equal(expectedSpeakers, state.SpeakerCount);
            Assert.Equal(expectedAmps, state.AmpCount);
            Assert.Equal(expectedLeave, state.LeaveBonusAwarded);
        }

        [Fact]
        public void MatchScoringEvaluator_AutoVsTeleopScoringRulesAndRangeChecks_WorkAccurately()
        {
            var eval = new MatchScoringEvaluator();
            eval.SelectAuton(AutonCatalog.MobilityId);
            eval.StartAuton(fullMatch: true);

            // No piece yet -> shoot fails
            Assert.Equal(0, eval.TryShootSpeaker(1.5, 4.115));

            // Intake & Auto Speaker (+5)
            Assert.True(eval.TryIntake());
            // Out of speaker range (> 4.2 m from Blue/Red speakers) -> fails without consuming piece
            Assert.Equal(0, eval.TryShootSpeaker(8.23, 4.115));
            Assert.True(eval.GetState().HasGamePiece);
            // In range of Blue Speaker -> +5 Auto Speaker
            Assert.Equal(5, eval.TryShootSpeaker(1.5, 4.115));
            Assert.False(eval.GetState().HasGamePiece);

            // Intake & Auto Amp (+2)
            Assert.True(eval.TryIntake());
            // Out of amp range (> 2.0 m) -> fails without consuming piece
            Assert.Equal(0, eval.TryScoreAmp(2.4, 4.115));
            Assert.True(eval.GetState().HasGamePiece);
            // In range of Blue Amp -> +2 Auto Amp
            Assert.Equal(2, eval.TryScoreAmp(2.4, 7.45));
            Assert.False(eval.GetState().HasGamePiece);

            // Auto Leave Bonus (+2) awarded only once when wx >= 3.3
            eval.Step(1.0, 2.5, 4.115);
            Assert.False(eval.GetState().LeaveBonusAwarded);
            eval.Step(1.0, 3.4, 4.115);
            Assert.True(eval.GetState().LeaveBonusAwarded);
            eval.Step(1.0, 4.5, 4.115);
            Assert.Equal(9, eval.GetState().AutoScore); // 5 + 2 + 2

            // Advance remaining 12s -> automatic transition to TELEOP (120s)
            MatchScoringState teleopStart = eval.Step(12.0, 4.5, 4.115);
            Assert.Equal(MatchPhase.Teleop, teleopStart.Phase);
            Assert.Equal(ScoringFieldGeometry.TeleopDurationSec, teleopStart.TimeRemainingSec, 4);

            // Teleop Speaker (+2) & Teleop Amp (+1)
            eval.TryIntake();
            Assert.Equal(2, eval.TryShootSpeaker(1.8, 4.115));
            eval.TryIntake();
            Assert.Equal(1, eval.TryScoreAmp(2.4, 7.5));

            MatchScoringState midTeleop = eval.GetState();
            Assert.Equal(9, midTeleop.AutoScore);
            Assert.Equal(3, midTeleop.TeleopScore);
            Assert.Equal(12, midTeleop.TotalScore);
            Assert.Equal(2, midTeleop.SpeakerCount);
            Assert.Equal(2, midTeleop.AmpCount);

            // Finish match -> scoring blocked in FINISHED phase
            MatchScoringState finished = eval.Step(120.0, 2.0, 4.115);
            Assert.Equal(MatchPhase.Finished, finished.Phase);
            Assert.Equal(0.0, finished.TimeRemainingSec, 6);
            Assert.False(eval.TryIntake());

            // Reset returns to STANDBY with zeroed score
            eval.ExecuteMatchCommand(MatchCommands.Reset);
            MatchScoringState reset = eval.GetState();
            Assert.Equal(MatchPhase.Standby, reset.Phase);
            Assert.Equal(0, reset.TotalScore);
            Assert.False(reset.HasGamePiece);
            Assert.False(reset.LeaveBonusAwarded);
        }

        [Fact]
        public void SmartScoringCommand_And_MonotonicSequenceCounter_BehaveCorrectly()
        {
            // Empty -> intake
            Assert.Equal(ScoringCommands.Intake, ScoringFieldGeometry.ChooseSmartScoringCommand(false, 2.4, 7.5));
            // Carrying near Blue Amp (<= 2.0 m) -> score-amp
            Assert.Equal(ScoringCommands.ScoreAmp, ScoringFieldGeometry.ChooseSmartScoringCommand(true, 2.4, 7.5));
            // Carrying near Red Amp (<= 2.0 m) -> score-amp
            Assert.Equal(ScoringCommands.ScoreAmp, ScoringFieldGeometry.ChooseSmartScoringCommand(true, 14.06, 7.5));
            // Carrying near Speaker / midfield -> shoot-speaker
            Assert.Equal(ScoringCommands.ShootSpeaker, ScoringFieldGeometry.ChooseSmartScoringCommand(true, 1.8, 4.115));

            // Monotonic sequence counter strictly increases even under tight bursts
            var counter = new MonotonicSequenceCounter(1000);
            double prev = counter.Current;
            for (int i = 0; i < 20; i++)
            {
                double next = counter.Next();
                Assert.True(next > prev, $"Expected strictly monotonic seq > {prev}, got {next}");
                prev = next;
            }
        }

        [Fact]
        public void Nt4TopicConstants_MatchLockedMultiDriveAutonAndScoringContract()
        {
            Assert.Equal("/sim/robot/driveMode", Nt4Topics.RobotDriveMode);
            Assert.Equal("/sim/robot/speedProfile", Nt4Topics.RobotSpeedProfile);
            Assert.Equal("/sim/match/phase", Nt4Topics.MatchPhase);
            Assert.Equal("/sim/match/timeRemaining", Nt4Topics.MatchTimeRemaining);
            Assert.Equal("/sim/match/autonSelected", Nt4Topics.MatchAutonSelected);
            Assert.Equal("/sim/match/autonStep", Nt4Topics.MatchAutonStep);
            Assert.Equal("/sim/scoring/hasGamePiece", Nt4Topics.ScoringHasGamePiece);
            Assert.Equal("/sim/scoring/totalScore", Nt4Topics.ScoringTotalScore);
            Assert.Equal("/sim/scoring/autoScore", Nt4Topics.ScoringAutoScore);
            Assert.Equal("/sim/scoring/teleopScore", Nt4Topics.ScoringTeleopScore);
            Assert.Equal("/sim/scoring/speakerCount", Nt4Topics.ScoringSpeakerCount);
            Assert.Equal("/sim/scoring/ampCount", Nt4Topics.ScoringAmpCount);
            Assert.Equal("/sim/scoring/leaveBonus", Nt4Topics.ScoringLeaveBonus);
            Assert.Equal("/sim/scoring/lastEvent", Nt4Topics.ScoringLastEvent);
            Assert.Equal("/sim/scoring/lastEventSeq", Nt4Topics.ScoringLastEventSeq);

            Assert.Equal("/sim/control/driveMode", Nt4Topics.ControlDriveMode);
            Assert.Equal("/sim/control/speedProfile", Nt4Topics.ControlSpeedProfile);
            Assert.Equal("/sim/input/leftTrack", Nt4Topics.InputLeftTrack);
            Assert.Equal("/sim/input/rightTrack", Nt4Topics.InputRightTrack);
            Assert.Equal("/sim/input/throttle", Nt4Topics.InputThrottle);
            Assert.Equal("/sim/input/turn", Nt4Topics.InputTurn);
            Assert.Equal("/sim/auton/selected", Nt4Topics.AutonSelected);
            Assert.Equal("/sim/match/command", Nt4Topics.MatchCommand);
            Assert.Equal("/sim/match/commandSeq", Nt4Topics.MatchCommandSeq);
            Assert.Equal("/sim/scoring/command", Nt4Topics.ScoringCommand);
            Assert.Equal("/sim/scoring/commandSeq", Nt4Topics.ScoringCommandSeq);
        }

        [Fact]
        public async Task Nt4WebSocketClient_RoundTripsAllMultiDriveAutonAndScoringTopics()
        {
            using (var server = new TestNt4WebSocketServer(async (conn, ct) =>
            {
                await Task.Delay(25, ct).ConfigureAwait(false);

                string announceJson = "[" +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/driveMode\",\"id\":101,\"type\":\"string\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/speedProfile\",\"id\":102,\"type\":\"string\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/match/phase\",\"id\":103,\"type\":\"string\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/match/timeRemaining\",\"id\":104,\"type\":\"double\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/match/autonSelected\",\"id\":105,\"type\":\"string\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/match/autonStep\",\"id\":106,\"type\":\"string\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/scoring/hasGamePiece\",\"id\":107,\"type\":\"boolean\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/scoring/totalScore\",\"id\":108,\"type\":\"double\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/scoring/autoScore\",\"id\":109,\"type\":\"double\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/scoring/teleopScore\",\"id\":110,\"type\":\"double\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/scoring/speakerCount\",\"id\":111,\"type\":\"double\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/scoring/ampCount\",\"id\":112,\"type\":\"double\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/scoring/leaveBonus\",\"id\":113,\"type\":\"boolean\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/scoring/lastEvent\",\"id\":114,\"type\":\"string\",\"properties\":{}}}," +
                    "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/scoring/lastEventSeq\",\"id\":115,\"type\":\"double\",\"properties\":{}}}" +
                    "]";

                await conn.SendTextAsync(announceJson, ct).ConfigureAwait(false);

                using (var batch = new System.IO.MemoryStream(512))
                {
                    void Add(int id, Nt4TypeCode tc, object val)
                    {
                        byte[] f = Nt4Protocol.EncodeValueFrame(id, 100000L, tc, val);
                        batch.Write(f, 0, f.Length);
                    }

                    Add(101, Nt4TypeCode.String, "tank");
                    Add(102, Nt4TypeCode.String, "turbo");
                    Add(103, Nt4TypeCode.String, "AUTON");
                    Add(104, Nt4TypeCode.Double, 8.5);
                    Add(105, Nt4TypeCode.String, "two-piece-center");
                    Add(106, Nt4TypeCode.String, "Exit Across Auto Line");
                    Add(107, Nt4TypeCode.Boolean, true);
                    Add(108, Nt4TypeCode.Double, 12.0);
                    Add(109, Nt4TypeCode.Double, 12.0);
                    Add(110, Nt4TypeCode.Double, 0.0);
                    Add(111, Nt4TypeCode.Double, 2.0);
                    Add(112, Nt4TypeCode.Double, 0.0);
                    Add(113, Nt4TypeCode.Boolean, true);
                    Add(114, Nt4TypeCode.String, "+5 AUTO SPEAKER!");
                    Add(115, Nt4TypeCode.Double, 4.0);

                    await conn.SendBinaryAsync(batch.ToArray(), ct).ConfigureAwait(false);
                }

                await Task.Delay(System.Threading.Timeout.Infinite, ct).ConfigureAwait(false);
            }))
            {
                server.Start();

                using (var client = new Nt4WebSocketClient(server.BuildUri("frc-unity-drive-match-test"), new[] { Nt4Topics.SimPrefix }, periodicSeconds: 0.02))
                {
                    client.Start();

                    bool receivedTelemetry = await TestNt4WebSocketServer.WaitUntilAsync(
                        () => client.IsConnected &&
                              client.GetString(Nt4Topics.RobotDriveMode) == "tank" &&
                              client.GetString(Nt4Topics.MatchPhase) == "AUTON" &&
                              client.GetDouble(Nt4Topics.ScoringTotalScore) >= 12.0,
                        4000);

                    Assert.True(receivedTelemetry, $"Did not receive match/scoring NT4 telemetry. LastError={client.LastError}");
                    Assert.Equal("tank", client.GetString(Nt4Topics.RobotDriveMode));
                    Assert.Equal("turbo", client.GetString(Nt4Topics.RobotSpeedProfile));
                    Assert.Equal("AUTON", client.GetString(Nt4Topics.MatchPhase));
                    Assert.Equal(8.5, client.GetDouble(Nt4Topics.MatchTimeRemaining), 2);
                    Assert.Equal("two-piece-center", client.GetString(Nt4Topics.MatchAutonSelected));
                    Assert.Equal("Exit Across Auto Line", client.GetString(Nt4Topics.MatchAutonStep));
                    Assert.True(client.GetBool(Nt4Topics.ScoringHasGamePiece));
                    Assert.Equal(12.0, client.GetDouble(Nt4Topics.ScoringTotalScore), 2);
                    Assert.Equal(12.0, client.GetDouble(Nt4Topics.ScoringAutoScore), 2);
                    Assert.Equal(0.0, client.GetDouble(Nt4Topics.ScoringTeleopScore), 2);
                    Assert.Equal(2.0, client.GetDouble(Nt4Topics.ScoringSpeakerCount), 2);
                    Assert.Equal(0.0, client.GetDouble(Nt4Topics.ScoringAmpCount), 2);
                    Assert.True(client.GetBool(Nt4Topics.ScoringLeaveBonus));
                    Assert.Equal("+5 AUTO SPEAKER!", client.GetString(Nt4Topics.ScoringLastEvent));
                    Assert.Equal(4.0, client.GetDouble(Nt4Topics.ScoringLastEventSeq), 2);

                    var matchSeq = new MonotonicSequenceCounter(5000);
                    var scoreSeq = new MonotonicSequenceCounter(6000);
                    double mSeq1 = matchSeq.Next();
                    double sSeq1 = scoreSeq.Next();

                    await client.PublishStringAsync(Nt4Topics.ControlDriveMode, DriveModeUtil.ToNtString(DriveMode.Arcade));
                    await client.PublishStringAsync(Nt4Topics.ControlSpeedProfile, SpeedProfileUtil.ToNtString(SpeedProfile.Rookie));
                    await client.PublishDoubleAsync(Nt4Topics.InputLeftTrack, 0.8);
                    await client.PublishDoubleAsync(Nt4Topics.InputRightTrack, -0.8);
                    await client.PublishDoubleAsync(Nt4Topics.InputThrottle, 0.65);
                    await client.PublishDoubleAsync(Nt4Topics.InputTurn, -0.35);
                    await client.PublishStringAsync(Nt4Topics.AutonSelected, AutonCatalog.AmpSideAutoId);
                    await client.PublishBatchAsync(new[]
                    {
                        Nt4PublishItem.String(Nt4Topics.MatchCommand, MatchCommands.StartMatch),
                        Nt4PublishItem.Double(Nt4Topics.MatchCommandSeq, mSeq1)
                    });
                    await client.PublishBatchAsync(new[]
                    {
                        Nt4PublishItem.String(Nt4Topics.ScoringCommand, ScoringCommands.ShootSpeaker),
                        Nt4PublishItem.Double(Nt4Topics.ScoringCommandSeq, sSeq1)
                    });

                    bool serverReceivedAll = await TestNt4WebSocketServer.WaitUntilAsync(
                        () => server.ClientPublishedValues.ContainsKey(Nt4Topics.ControlDriveMode) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.ControlSpeedProfile) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.InputLeftTrack) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.InputRightTrack) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.InputThrottle) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.InputTurn) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.AutonSelected) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.MatchCommand) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.MatchCommandSeq) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.ScoringCommand) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.ScoringCommandSeq),
                        3000);

                    Assert.True(serverReceivedAll, "Mock NT4 server did not receive all multi-drive/auton/scoring commands.");
                    Assert.Equal("arcade", server.ClientPublishedValues[Nt4Topics.ControlDriveMode].AsString());
                    Assert.Equal("rookie", server.ClientPublishedValues[Nt4Topics.ControlSpeedProfile].AsString());
                    Assert.Equal(0.8, server.ClientPublishedValues[Nt4Topics.InputLeftTrack].AsDouble(), 4);
                    Assert.Equal(-0.8, server.ClientPublishedValues[Nt4Topics.InputRightTrack].AsDouble(), 4);
                    Assert.Equal(0.65, server.ClientPublishedValues[Nt4Topics.InputThrottle].AsDouble(), 4);
                    Assert.Equal(-0.35, server.ClientPublishedValues[Nt4Topics.InputTurn].AsDouble(), 4);
                    Assert.Equal("amp-side-auto", server.ClientPublishedValues[Nt4Topics.AutonSelected].AsString());
                    Assert.Equal("start-match", server.ClientPublishedValues[Nt4Topics.MatchCommand].AsString());
                    Assert.Equal(mSeq1, server.ClientPublishedValues[Nt4Topics.MatchCommandSeq].AsDouble(), 1);
                    Assert.Equal("shoot-speaker", server.ClientPublishedValues[Nt4Topics.ScoringCommand].AsString());
                    Assert.Equal(sSeq1, server.ClientPublishedValues[Nt4Topics.ScoringCommandSeq].AsDouble(), 1);

                    await client.StopAsync();
                }
            }
        }

        private static void AssertAllSteerAnglesZero(DifferentialSwerveResult res)
        {
            Assert.Equal(0.0, res.FlAngleDeg, 6);
            Assert.Equal(0.0, res.FrAngleDeg, 6);
            Assert.Equal(0.0, res.BlAngleDeg, 6);
            Assert.Equal(0.0, res.BrAngleDeg, 6);
            for (int i = 0; i < 4; i++)
            {
                Assert.Equal(0.0, res.GetModuleAngleDeg(i), 6);
            }
        }

        private static void AssertInField(double wx, double wy)
        {
            Assert.InRange(wx, 0.0, AxisConverterCore.FieldLengthMeters);
            Assert.InRange(wy, 0.0, AxisConverterCore.FieldWidthMeters);
        }
    }
}
