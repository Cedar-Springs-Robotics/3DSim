using System;
using System.Collections.Generic;

namespace FrcSim.Core
{
    public enum DriveMode
    {
        SwerveField = 0,
        SwerveRobot = 1,
        Arcade = 2,
        Tank = 3
    }

    public enum SpeedProfile
    {
        Rookie = 0,
        Standard = 1,
        Turbo = 2
    }

    public enum MatchPhase
    {
        Standby = 0,
        Auton = 1,
        Teleop = 2,
        Finished = 3
    }

    public static class DriveModeUtil
    {
        public const string SwerveFieldId = "swerve-field";
        public const string SwerveRobotId = "swerve-robot";
        public const string ArcadeId = "arcade";
        public const string TankId = "tank";

        public static readonly DriveMode[] AllModes =
        {
            DriveMode.SwerveField,
            DriveMode.SwerveRobot,
            DriveMode.Arcade,
            DriveMode.Tank
        };

        public static string ToNtString(DriveMode mode)
        {
            switch (mode)
            {
                case DriveMode.SwerveField: return SwerveFieldId;
                case DriveMode.SwerveRobot: return SwerveRobotId;
                case DriveMode.Arcade: return ArcadeId;
                case DriveMode.Tank: return TankId;
                default: return SwerveFieldId;
            }
        }

        public static DriveMode ParseNtString(string value, DriveMode fallback = DriveMode.SwerveField)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return fallback;
            }

            string normalized = value.Trim().Replace('_', '-');
            if (string.Equals(normalized, SwerveFieldId, StringComparison.OrdinalIgnoreCase))
                return DriveMode.SwerveField;
            if (string.Equals(normalized, SwerveRobotId, StringComparison.OrdinalIgnoreCase))
                return DriveMode.SwerveRobot;
            if (string.Equals(normalized, ArcadeId, StringComparison.OrdinalIgnoreCase))
                return DriveMode.Arcade;
            if (string.Equals(normalized, TankId, StringComparison.OrdinalIgnoreCase))
                return DriveMode.Tank;

            return fallback;
        }

        /// <summary>
        /// Normalizes 2D swerve translational input (forward, strafe) so diagonal W+A/W+D inputs
        /// never exceed unit magnitude (<= 1.0). Guards against NaN/Infinity.
        /// </summary>
        public static (double forward, double strafe) NormalizeSwerveTranslation(double forward, double strafe)
        {
            double fwd = (double.IsNaN(forward) || double.IsInfinity(forward)) ? 0.0 : forward;
            double str = (double.IsNaN(strafe) || double.IsInfinity(strafe)) ? 0.0 : strafe;
            double mag = Math.Sqrt((fwd * fwd) + (str * str));
            if (mag > 1.0)
            {
                fwd /= mag;
                str /= mag;
            }
            return (fwd, str);
        }

        public static DriveMode CycleNext(DriveMode current)
        {
            switch (current)
            {
                case DriveMode.SwerveField: return DriveMode.SwerveRobot;
                case DriveMode.SwerveRobot: return DriveMode.Arcade;
                case DriveMode.Arcade: return DriveMode.Tank;
                case DriveMode.Tank: return DriveMode.SwerveField;
                default: return DriveMode.SwerveField;
            }
        }

        public static string GetDisplayName(DriveMode mode)
        {
            switch (mode)
            {
                case DriveMode.SwerveField: return "Swerve (Field-Rel)";
                case DriveMode.SwerveRobot: return "Swerve (Robot-Rel)";
                case DriveMode.Arcade: return "Arcade (Swerve Base)";
                case DriveMode.Tank: return "Tank (Swerve Base)";
                default: return "Swerve (Field-Rel)";
            }
        }

        public static string GetControlsLegend(DriveMode mode)
        {
            switch (mode)
            {
                case DriveMode.Tank:
                    return "W/S Left Track | Up/Down or I/K Right Track";
                case DriveMode.Arcade:
                    return "W/S Throttle | A/D or Left/Right Turn";
                case DriveMode.SwerveRobot:
                    return "WASD Robot-Rel Strafe | Q/E Rotate";
                case DriveMode.SwerveField:
                default:
                    return "WASD Field-Rel Strafe | Q/E Rotate";
            }
        }
    }

    public readonly struct SpeedProfileSpec
    {
        public SpeedProfile Profile { get; }
        public string NtId { get; }
        public string DisplayName { get; }
        public double MaxLinearSpeedMps { get; }
        public double MaxAngularSpeedRadPerSec { get; }

        public SpeedProfileSpec(
            SpeedProfile profile,
            string ntId,
            string displayName,
            double maxLinearSpeedMps,
            double maxAngularSpeedRadPerSec)
        {
            Profile = profile;
            NtId = ntId;
            DisplayName = displayName;
            MaxLinearSpeedMps = maxLinearSpeedMps;
            MaxAngularSpeedRadPerSec = maxAngularSpeedRadPerSec;
        }
    }

    public static class SpeedProfileUtil
    {
        public const string RookieId = "rookie";
        public const string StandardId = "standard";
        public const string TurboId = "turbo";

        public static readonly SpeedProfileSpec RookieSpec =
            new SpeedProfileSpec(SpeedProfile.Rookie, RookieId, "Rookie (2.5 m/s)", 2.5, 3.0);

        public static readonly SpeedProfileSpec StandardSpec =
            new SpeedProfileSpec(SpeedProfile.Standard, StandardId, "Standard (4.8 m/s)", 4.8, 5.5);

        public static readonly SpeedProfileSpec TurboSpec =
            new SpeedProfileSpec(SpeedProfile.Turbo, TurboId, "Turbo (5.5 m/s)", 5.5, 6.8);

        public static readonly SpeedProfile[] AllProfiles =
        {
            SpeedProfile.Rookie,
            SpeedProfile.Standard,
            SpeedProfile.Turbo
        };

        public static string ToNtString(SpeedProfile profile)
        {
            switch (profile)
            {
                case SpeedProfile.Rookie: return RookieId;
                case SpeedProfile.Standard: return StandardId;
                case SpeedProfile.Turbo: return TurboId;
                default: return StandardId;
            }
        }

        public static SpeedProfile ParseNtString(string value, SpeedProfile fallback = SpeedProfile.Standard)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return fallback;
            }

            string trimmed = value.Trim();
            if (string.Equals(trimmed, RookieId, StringComparison.OrdinalIgnoreCase))
                return SpeedProfile.Rookie;
            if (string.Equals(trimmed, StandardId, StringComparison.OrdinalIgnoreCase))
                return SpeedProfile.Standard;
            if (string.Equals(trimmed, TurboId, StringComparison.OrdinalIgnoreCase))
                return SpeedProfile.Turbo;

            return fallback;
        }

        public static SpeedProfileSpec GetSpec(SpeedProfile profile)
        {
            switch (profile)
            {
                case SpeedProfile.Rookie: return RookieSpec;
                case SpeedProfile.Turbo: return TurboSpec;
                case SpeedProfile.Standard:
                default: return StandardSpec;
            }
        }

        public static double GetMaxLinearSpeedMps(SpeedProfile profile) => GetSpec(profile).MaxLinearSpeedMps;

        public static double GetMaxAngularSpeedRadPerSec(SpeedProfile profile) => GetSpec(profile).MaxAngularSpeedRadPerSec;

        public static SpeedProfile CycleNext(SpeedProfile current)
        {
            switch (current)
            {
                case SpeedProfile.Rookie: return SpeedProfile.Standard;
                case SpeedProfile.Standard: return SpeedProfile.Turbo;
                case SpeedProfile.Turbo: return SpeedProfile.Rookie;
                default: return SpeedProfile.Standard;
            }
        }
    }

    public readonly struct DifferentialSwerveResult
    {
        public double LeftSpeedMps { get; }
        public double RightSpeedMps { get; }
        public double FlAngleDeg { get; }
        public double FrAngleDeg { get; }
        public double BlAngleDeg { get; }
        public double BrAngleDeg { get; }
        public double FlSpeedMps { get; }
        public double FrSpeedMps { get; }
        public double BlSpeedMps { get; }
        public double BrSpeedMps { get; }
        public double VxMps { get; }
        public double VyMps { get; }
        public double OmegaRadPerSec { get; }
        public double OmegaDegPerSec => OmegaRadPerSec * (180.0 / Math.PI);

        public DifferentialSwerveResult(
            double leftSpeedMps,
            double rightSpeedMps,
            double vxMps,
            double omegaRadPerSec)
        {
            LeftSpeedMps = leftSpeedMps;
            RightSpeedMps = rightSpeedMps;
            FlAngleDeg = 0.0;
            FrAngleDeg = 0.0;
            BlAngleDeg = 0.0;
            BrAngleDeg = 0.0;
            FlSpeedMps = leftSpeedMps;
            FrSpeedMps = rightSpeedMps;
            BlSpeedMps = leftSpeedMps;
            BrSpeedMps = rightSpeedMps;
            VxMps = vxMps;
            VyMps = 0.0;
            OmegaRadPerSec = omegaRadPerSec;
        }

        public double GetModuleAngleDeg(int index)
        {
            switch (index)
            {
                case 0: return FlAngleDeg;
                case 1: return FrAngleDeg;
                case 2: return BlAngleDeg;
                case 3: return BrAngleDeg;
                default: throw new ArgumentOutOfRangeException(nameof(index), "Module index must be 0..3.");
            }
        }

        public double GetModuleSpeedMps(int index)
        {
            switch (index)
            {
                case 0: return FlSpeedMps;
                case 1: return FrSpeedMps;
                case 2: return BlSpeedMps;
                case 3: return BrSpeedMps;
                default: throw new ArgumentOutOfRangeException(nameof(index), "Module index must be 0..3.");
            }
        }
    }

    /// <summary>
    /// Differential kinematics for Arcade and Tank drive modes running on the 4-module MAXSwerve base.
    /// Locks all 4 swerve module steer targets to 0 degrees and computes FL=BL=leftMps, FR=BR=rightMps
    /// and resulting robot-frame chassis velocities (vx = (vL+vR)/2, vy = 0, omega = (vR-vL)/trackWidth).
    /// </summary>
    public static class ArcadeAndTankKinematics
    {
        public const double DefaultTrackWidthMeters = 0.70;

        /// <summary>
        /// Computes Arcade drive differential wheel speeds with optional squared input shaping.
        /// Positive throttle drives forward (+X); positive turn rotates CCW (+omega, right faster than left).
        /// </summary>
        public static DifferentialSwerveResult ComputeArcade(
            double throttle,
            double turn,
            double maxSpeedMps,
            double trackWidthMeters = DefaultTrackWidthMeters,
            bool squareInputs = true)
        {
            ValidateParameters(maxSpeedMps, trackWidthMeters);

            double t = Clamp(throttle, -1.0, 1.0);
            double r = Clamp(turn, -1.0, 1.0);

            if (squareInputs)
            {
                t = ApplySignedSquare(t);
                r = ApplySignedSquare(r);
            }

            double leftNorm = t - r;
            double rightNorm = t + r;

            double maxMag = Math.Max(Math.Abs(leftNorm), Math.Abs(rightNorm));
            if (maxMag > 1.0)
            {
                leftNorm /= maxMag;
                rightNorm /= maxMag;
            }

            double leftMps = Clamp(leftNorm * maxSpeedMps, -maxSpeedMps, maxSpeedMps);
            double rightMps = Clamp(rightNorm * maxSpeedMps, -maxSpeedMps, maxSpeedMps);
            return BuildResult(leftMps, rightMps, trackWidthMeters);
        }

        /// <summary>
        /// Computes Tank drive differential wheel speeds from independent left and right track commands in [-1..1].
        /// </summary>
        public static DifferentialSwerveResult ComputeTank(
            double leftTrack,
            double rightTrack,
            double maxSpeedMps,
            double trackWidthMeters = DefaultTrackWidthMeters,
            bool squareInputs = false)
        {
            ValidateParameters(maxSpeedMps, trackWidthMeters);

            double leftNorm = Clamp(leftTrack, -1.0, 1.0);
            double rightNorm = Clamp(rightTrack, -1.0, 1.0);

            if (squareInputs)
            {
                leftNorm = ApplySignedSquare(leftNorm);
                rightNorm = ApplySignedSquare(rightNorm);
            }

            double leftMps = Clamp(leftNorm * maxSpeedMps, -maxSpeedMps, maxSpeedMps);
            double rightMps = Clamp(rightNorm * maxSpeedMps, -maxSpeedMps, maxSpeedMps);
            return BuildResult(leftMps, rightMps, trackWidthMeters);
        }

        /// <summary>
        /// Integrates a 2D WPILib pose forward by dtSeconds using differential chassis velocity (vx, omega).
        /// </summary>
        public static WpiPose2D IntegratePose(WpiPose2D currentPose, DifferentialSwerveResult kin, double dtSeconds)
        {
            if (double.IsNaN(dtSeconds) || double.IsInfinity(dtSeconds) || dtSeconds <= 0.0)
            {
                return currentPose;
            }

            double headingRad = currentPose.HeadingDeg * (Math.PI / 180.0);
            double dTheta = kin.OmegaRadPerSec * dtSeconds;
            double midHeading = headingRad + (dTheta * 0.5);

            double nextWx = currentPose.Wx + (kin.VxMps * Math.Cos(midHeading) * dtSeconds);
            double nextWy = currentPose.Wy + (kin.VxMps * Math.Sin(midHeading) * dtSeconds);
            double nextHeadingDeg = AxisConverterCore.NormalizeAngleDegrees(
                currentPose.HeadingDeg + (dTheta * (180.0 / Math.PI)));

            return new WpiPose2D(nextWx, nextWy, nextHeadingDeg);
        }

        private static DifferentialSwerveResult BuildResult(double leftMps, double rightMps, double trackWidthMeters)
        {
            double vx = (leftMps + rightMps) * 0.5;
            double omega = (rightMps - leftMps) / trackWidthMeters;
            return new DifferentialSwerveResult(leftMps, rightMps, vx, omega);
        }

        private static void ValidateParameters(double maxSpeedMps, double trackWidthMeters)
        {
            if (double.IsNaN(maxSpeedMps) || double.IsInfinity(maxSpeedMps) || maxSpeedMps < 0.0)
                throw new ArgumentOutOfRangeException(nameof(maxSpeedMps), "Max speed must be finite and non-negative.");
            if (double.IsNaN(trackWidthMeters) || double.IsInfinity(trackWidthMeters) || trackWidthMeters <= 0.0)
                throw new ArgumentOutOfRangeException(nameof(trackWidthMeters), "Track width must be finite and positive.");
        }

        private static double ApplySignedSquare(double value)
            => value >= 0.0 ? (value * value) : -(value * value);

        private static double Clamp(double value, double min, double max)
        {
            if (double.IsNaN(value))
            {
                return (0.0 >= min && 0.0 <= max) ? 0.0 : min;
            }
            if (value < min) return min;
            if (value > max) return max;
            return value;
        }
    }

    public static class MatchPhaseUtil
    {
        public const string StandbyId = "STANDBY";
        public const string AutonId = "AUTON";
        public const string TeleopId = "TELEOP";
        public const string FinishedId = "FINISHED";

        public static string ToNtString(MatchPhase phase)
        {
            switch (phase)
            {
                case MatchPhase.Standby: return StandbyId;
                case MatchPhase.Auton: return AutonId;
                case MatchPhase.Teleop: return TeleopId;
                case MatchPhase.Finished: return FinishedId;
                default: return StandbyId;
            }
        }

        public static MatchPhase ParseNtString(string value, MatchPhase fallback = MatchPhase.Standby)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return fallback;
            }

            string trimmed = value.Trim();
            if (string.Equals(trimmed, StandbyId, StringComparison.OrdinalIgnoreCase))
                return MatchPhase.Standby;
            if (string.Equals(trimmed, AutonId, StringComparison.OrdinalIgnoreCase))
                return MatchPhase.Auton;
            if (string.Equals(trimmed, TeleopId, StringComparison.OrdinalIgnoreCase))
                return MatchPhase.Teleop;
            if (string.Equals(trimmed, FinishedId, StringComparison.OrdinalIgnoreCase))
                return MatchPhase.Finished;

            return fallback;
        }
    }

    public static class MatchCommands
    {
        public const string StartAuton = "start-auton";
        public const string StartMatch = "start-match";
        public const string StartTeleop = "start-teleop";
        public const string Standby = "standby";
        public const string Reset = "reset";
    }

    public static class ScoringCommands
    {
        public const string Intake = "intake";
        public const string ShootSpeaker = "shoot-speaker";
        public const string ScoreAmp = "score-amp";
        public const string Preload = "preload";
    }

    /// <summary>
    /// Locked WPILib field geometry and scoring constants shared across wpi_robot, web_sim, and unity_sim.
    /// </summary>
    public static class ScoringFieldGeometry
    {
        public const double BlueAutoLineWx = 3.3;

        public const double SpeakerMaxRangeMeters = 4.2;
        public const double AmpMaxRangeMeters = 2.0;
        public const double IntakeMaxRangeMeters = 1.2;

        public const int AutoSpeakerPoints = 5;
        public const int TeleopSpeakerPoints = 2;
        public const int AutoAmpPoints = 2;
        public const int TeleopAmpPoints = 1;
        public const int AutoLeavePoints = 2;

        public const double AutonDurationSec = 15.0;
        public const double TeleopDurationSec = 120.0;

        public static readonly WpiPoint2D BlueSpeakerTarget = new WpiPoint2D(0.3, 4.115);
        public static readonly WpiPoint2D RedSpeakerTarget = new WpiPoint2D(16.16, 4.115);

        public static readonly WpiPoint2D BlueAmpTarget = new WpiPoint2D(2.4, 8.23);
        public static readonly WpiPoint2D RedAmpTarget = new WpiPoint2D(14.06, 8.23);

        public static WpiPoint2D GetNearestSpeakerTarget(double wx, double wy)
        {
            var pos = new WpiPoint2D(wx, wy);
            return pos.DistanceTo(BlueSpeakerTarget) <= pos.DistanceTo(RedSpeakerTarget)
                ? BlueSpeakerTarget
                : RedSpeakerTarget;
        }

        public static double DistanceToNearestSpeaker(double wx, double wy)
        {
            var pos = new WpiPoint2D(wx, wy);
            return Math.Min(pos.DistanceTo(BlueSpeakerTarget), pos.DistanceTo(RedSpeakerTarget));
        }

        public static bool IsWithinSpeakerRange(double wx, double wy)
            => DistanceToNearestSpeaker(wx, wy) <= SpeakerMaxRangeMeters;

        public static WpiPoint2D GetNearestAmpTarget(double wx, double wy)
        {
            var pos = new WpiPoint2D(wx, wy);
            return pos.DistanceTo(BlueAmpTarget) <= pos.DistanceTo(RedAmpTarget)
                ? BlueAmpTarget
                : RedAmpTarget;
        }

        public static double DistanceToNearestAmp(double wx, double wy)
        {
            var pos = new WpiPoint2D(wx, wy);
            return Math.Min(pos.DistanceTo(BlueAmpTarget), pos.DistanceTo(RedAmpTarget));
        }

        public static bool IsWithinAmpRange(double wx, double wy)
            => DistanceToNearestAmp(wx, wy) <= AmpMaxRangeMeters;

        /// <summary>
        /// Evaluates the Spacebar smart action:
        /// - If not carrying a Note -> "intake"
        /// - If carrying and within 2.0 m of an Amp -> "score-amp"
        /// - Otherwise -> "shoot-speaker"
        /// </summary>
        public static string ChooseSmartScoringCommand(bool hasGamePiece, double wx, double wy)
        {
            if (!hasGamePiece)
            {
                return ScoringCommands.Intake;
            }
            return IsWithinAmpRange(wx, wy)
                ? ScoringCommands.ScoreAmp
                : ScoringCommands.ShootSpeaker;
        }

        /// <summary>
        /// Classifies an NT4 scoring lastEvent string into the corresponding scoring visual command
        /// ONLY when it represents an actual point-scoring event (e.g. "+5 AUTO SPEAKER!", "+1 TELEOP AMP!"),
        /// ignoring informational/error strings like "OUT OF SPEAKER RANGE" or "AMP-SIDE AUTO".
        /// </summary>
        public static bool TryClassifyScoringVisualEvent(string lastEvent, out string scoringCommand)
        {
            scoringCommand = null;
            if (string.IsNullOrWhiteSpace(lastEvent)) return false;

            string upper = lastEvent.Trim().ToUpperInvariant();
            if (!upper.StartsWith("+", StringComparison.Ordinal))
            {
                return false;
            }

            if (upper.Contains("SPEAKER"))
            {
                scoringCommand = ScoringCommands.ShootSpeaker;
                return true;
            }
            if (upper.Contains("AMP"))
            {
                scoringCommand = ScoringCommands.ScoreAmp;
                return true;
            }
            return false;
        }
    }

    public enum AutonStepAction
    {
        Drive = 0,
        Intake = 1,
        ShootSpeaker = 2,
        ScoreAmp = 3
    }

    public sealed class AutonStepDef
    {
        public string Label { get; }
        public WpiPose2D TargetPose { get; }
        public AutonStepAction Action { get; }

        public AutonStepDef(string label, WpiPose2D targetPose, AutonStepAction action)
        {
            Label = label ?? string.Empty;
            TargetPose = targetPose;
            Action = action;
        }
    }

    public sealed class AutonRoutineDef
    {
        public string Id { get; }
        public string Name { get; }
        public string Description { get; }
        public WpiPose2D StartPose { get; }
        public bool PreloadGamePiece { get; }
        public int ExpectedPoints { get; }
        public double EstimatedDurationSec { get; }
        public IReadOnlyList<AutonStepDef> Steps { get; }

        public AutonRoutineDef(
            string id,
            string name,
            string description,
            WpiPose2D startPose,
            bool preloadGamePiece,
            int expectedPoints,
            double estimatedDurationSec,
            IReadOnlyList<AutonStepDef> steps)
        {
            Id = id ?? throw new ArgumentNullException(nameof(id));
            Name = name ?? throw new ArgumentNullException(nameof(name));
            Description = description ?? string.Empty;
            StartPose = startPose;
            PreloadGamePiece = preloadGamePiece;
            ExpectedPoints = expectedPoints;
            EstimatedDurationSec = estimatedDurationSec;
            Steps = steps ?? Array.Empty<AutonStepDef>();
        }
    }

    /// <summary>
    /// Built-in catalog of all 4 WPILib Autonomous Routines matching exact IDs, start poses,
    /// waypoints, and expected point totals across wpi_robot, web_sim, and unity_sim.
    /// </summary>
    public static class AutonCatalog
    {
        public const string MobilityId = "mobility";
        public const string OnePieceScoreId = "one-piece-score";
        public const string TwoPieceCenterId = "two-piece-center";
        public const string AmpSideAutoId = "amp-side-auto";

        private static readonly AutonRoutineDef[] s_all = BuildCatalog();

        public static IReadOnlyList<AutonRoutineDef> All => s_all;

        public static AutonRoutineDef GetById(string id)
        {
            if (string.IsNullOrWhiteSpace(id)) return null;
            string trimmed = id.Trim();
            for (int i = 0; i < s_all.Length; i++)
            {
                if (string.Equals(s_all[i].Id, trimmed, StringComparison.OrdinalIgnoreCase))
                {
                    return s_all[i];
                }
            }
            return null;
        }

        public static AutonRoutineDef GetByIdOrDefault(string id)
            => GetById(id) ?? s_all[2]; // Default: two-piece-center

        public static AutonRoutineDef GetNext(string currentId)
        {
            if (string.IsNullOrWhiteSpace(currentId))
            {
                return s_all[0];
            }

            string trimmed = currentId.Trim();
            for (int i = 0; i < s_all.Length; i++)
            {
                if (string.Equals(s_all[i].Id, trimmed, StringComparison.OrdinalIgnoreCase))
                {
                    return s_all[(i + 1) % s_all.Length];
                }
            }

            return s_all[0];
        }

        private static AutonRoutineDef[] BuildCatalog()
        {
            return new[]
            {
                new AutonRoutineDef(
                    id: MobilityId,
                    name: "Leave Starting Zone (Mobility)",
                    description: "Drives straight across the Blue Auto Line to earn the +2 pt Leave Bonus.",
                    startPose: new WpiPose2D(2.0, 4.115, 0.0),
                    preloadGamePiece: false,
                    expectedPoints: 2,
                    estimatedDurationSec: 4.0,
                    steps: new[]
                    {
                        new AutonStepDef("Cross Blue Auto Line", new WpiPose2D(4.6, 4.115, 0.0), AutonStepAction.Drive)
                    }),

                new AutonRoutineDef(
                    id: OnePieceScoreId,
                    name: "1-Piece Preload Score & Leave",
                    description: "Aligns to Blue Speaker, scores preloaded Note (+5), then exits across Auto Line (+2).",
                    startPose: new WpiPose2D(1.55, 4.115, 180.0),
                    preloadGamePiece: true,
                    expectedPoints: 7,
                    estimatedDurationSec: 7.0,
                    steps: new[]
                    {
                        new AutonStepDef("Align & Shoot Preload (Speaker)", new WpiPose2D(1.35, 4.115, 180.0), AutonStepAction.ShootSpeaker),
                        new AutonStepDef("Exit Across Auto Line", new WpiPose2D(4.6, 4.115, 0.0), AutonStepAction.Drive)
                    }),

                new AutonRoutineDef(
                    id: TwoPieceCenterId,
                    name: "2-Piece Center Auto",
                    description: "Scores preloaded Note (+5), intakes Center Wing Note, returns to score 2nd Speaker Note (+5), and exits (+2).",
                    startPose: new WpiPose2D(1.55, 4.115, 180.0),
                    preloadGamePiece: true,
                    expectedPoints: 12,
                    estimatedDurationSec: 13.0,
                    steps: new[]
                    {
                        new AutonStepDef("Shoot Preload (Speaker)", new WpiPose2D(1.35, 4.115, 180.0), AutonStepAction.ShootSpeaker),
                        new AutonStepDef("Intake Center Wing Note", new WpiPose2D(3.65, 4.115, 0.0), AutonStepAction.Intake),
                        new AutonStepDef("Return & Shoot 2nd Note (Speaker)", new WpiPose2D(1.8, 4.115, 180.0), AutonStepAction.ShootSpeaker),
                        new AutonStepDef("Exit Across Auto Line", new WpiPose2D(4.8, 4.115, 0.0), AutonStepAction.Drive)
                    }),

                new AutonRoutineDef(
                    id: AmpSideAutoId,
                    name: "Amp-Side 2-Piece & Mobility",
                    description: "Scores preload into Blue Amp (+2), intakes North Wing Note, scores Speaker (+5), and crosses Auto Line (+2).",
                    startPose: new WpiPose2D(1.6, 6.2, 90.0),
                    preloadGamePiece: true,
                    expectedPoints: 9,
                    estimatedDurationSec: 14.0,
                    steps: new[]
                    {
                        new AutonStepDef("Score Preload in Blue Amp", new WpiPose2D(2.4, 7.45, 90.0), AutonStepAction.ScoreAmp),
                        new AutonStepDef("Intake North Wing Note", new WpiPose2D(3.65, 5.9, 0.0), AutonStepAction.Intake),
                        new AutonStepDef("Align & Shoot Speaker", new WpiPose2D(2.1, 4.8, 165.0), AutonStepAction.ShootSpeaker),
                        new AutonStepDef("Exit Across Auto Line", new WpiPose2D(4.6, 5.5, 0.0), AutonStepAction.Drive)
                    })
            };
        }
    }

    /// <summary>
    /// Snapshot of drive configuration, match phase/clock, auton status, and scoring telemetry.
    /// Populated either from live 50 Hz NT4 topics or the offline MatchScoringEvaluator.
    /// </summary>
    public sealed class MatchScoringState
    {
        public DriveMode DriveMode { get; set; } = DriveMode.SwerveField;
        public SpeedProfile SpeedProfile { get; set; } = SpeedProfile.Standard;
        public MatchPhase Phase { get; set; } = MatchPhase.Standby;
        public double TimeRemainingSec { get; set; }
        public string AutonSelected { get; set; } = AutonCatalog.TwoPieceCenterId;
        public string AutonStep { get; set; } = string.Empty;
        public bool HasGamePiece { get; set; }
        public int TotalScore { get; set; }
        public int AutoScore { get; set; }
        public int TeleopScore { get; set; }
        public int SpeakerCount { get; set; }
        public int AmpCount { get; set; }
        public bool LeaveBonusAwarded { get; set; }
        public string LastEvent { get; set; } = string.Empty;
        public long LastEventSeq { get; set; }

        public MatchScoringState Clone()
        {
            return new MatchScoringState
            {
                DriveMode = DriveMode,
                SpeedProfile = SpeedProfile,
                Phase = Phase,
                TimeRemainingSec = TimeRemainingSec,
                AutonSelected = AutonSelected,
                AutonStep = AutonStep,
                HasGamePiece = HasGamePiece,
                TotalScore = TotalScore,
                AutoScore = AutoScore,
                TeleopScore = TeleopScore,
                SpeakerCount = SpeakerCount,
                AmpCount = AmpCount,
                LeaveBonusAwarded = LeaveBonusAwarded,
                LastEvent = LastEvent,
                LastEventSeq = LastEventSeq
            };
        }
    }

    /// <summary>
    /// Thread-safe strictly monotonic sequence counter for NT4 commandSeq topics.
    /// </summary>
    public sealed class MonotonicSequenceCounter
    {
        private readonly object _lock = new object();
        private long _lastSeq;

        public MonotonicSequenceCounter(long initialSeed = 0)
        {
            _lastSeq = initialSeed > 0 ? initialSeed : DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }

        public double Current => _lastSeq;

        public double Next()
        {
            lock (_lock)
            {
                long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                _lastSeq = nowMs > _lastSeq ? nowMs : _lastSeq + 1;
                return _lastSeq;
            }
        }
    }

    /// <summary>
    /// Pure-C# local offline Match & Scoring Evaluator mirroring wpi_robot's MatchScoringEngine.
    /// Evaluates Auto/Teleop Speaker, Auto/Teleop Amp, Auto Leave Bonus, and Match Phase transitions
    /// with zero UnityEngine dependency.
    /// </summary>
    public sealed class MatchScoringEvaluator
    {
        private readonly MatchScoringState m_state = new MatchScoringState();
        private bool m_transitionToTeleopAfterAuton;

        public MatchScoringState GetState() => m_state.Clone();

        public void SetDriveMode(DriveMode mode)
        {
            m_state.DriveMode = mode;
        }

        public void SetSpeedProfile(SpeedProfile profile)
        {
            m_state.SpeedProfile = profile;
        }

        public void SelectAuton(string autonId)
        {
            AutonRoutineDef routine = AutonCatalog.GetByIdOrDefault(autonId);
            m_state.AutonSelected = routine.Id;
        }

        public void SetAutonStep(string stepText)
        {
            m_state.AutonStep = stepText ?? string.Empty;
        }

        public void ResetToStandby()
        {
            m_transitionToTeleopAfterAuton = false;
            m_state.Phase = MatchPhase.Standby;
            m_state.TimeRemainingSec = 0.0;
            m_state.AutonStep = string.Empty;
            m_state.HasGamePiece = false;
            m_state.AutoScore = 0;
            m_state.TeleopScore = 0;
            m_state.TotalScore = 0;
            m_state.SpeakerCount = 0;
            m_state.AmpCount = 0;
            m_state.LeaveBonusAwarded = false;
            m_state.LastEvent = "MATCH RESET";
            m_state.LastEventSeq++;
        }

        public void StartAuton(bool fullMatch = false)
        {
            AutonRoutineDef routine = AutonCatalog.GetByIdOrDefault(m_state.AutonSelected);
            m_transitionToTeleopAfterAuton = fullMatch;
            m_state.Phase = MatchPhase.Auton;
            m_state.TimeRemainingSec = ScoringFieldGeometry.AutonDurationSec;
            m_state.AutonSelected = routine.Id;
            m_state.AutonStep = routine.Steps.Count > 0 ? routine.Steps[0].Label : "Running Auton";
            m_state.HasGamePiece = routine.PreloadGamePiece;
            m_state.AutoScore = 0;
            m_state.TeleopScore = 0;
            m_state.TotalScore = 0;
            m_state.SpeakerCount = 0;
            m_state.AmpCount = 0;
            m_state.LeaveBonusAwarded = false;
            m_state.LastEvent = fullMatch ? "MATCH STARTED (AUTON)" : "AUTON STARTED";
            m_state.LastEventSeq++;
        }

        public void StartTeleop(double durationSec = ScoringFieldGeometry.TeleopDurationSec)
        {
            m_transitionToTeleopAfterAuton = false;
            m_state.Phase = MatchPhase.Teleop;
            m_state.TimeRemainingSec = Math.Max(0.0, durationSec);
            m_state.AutonStep = "Manual Teleop";
            m_state.LastEvent = "TELEOP STARTED";
            m_state.LastEventSeq++;
        }

        public void ExecuteMatchCommand(string command)
        {
            if (string.IsNullOrWhiteSpace(command)) return;
            string cmd = command.Trim();

            if (string.Equals(cmd, MatchCommands.StartAuton, StringComparison.OrdinalIgnoreCase))
            {
                StartAuton(fullMatch: false);
            }
            else if (string.Equals(cmd, MatchCommands.StartMatch, StringComparison.OrdinalIgnoreCase))
            {
                StartAuton(fullMatch: true);
            }
            else if (string.Equals(cmd, MatchCommands.StartTeleop, StringComparison.OrdinalIgnoreCase))
            {
                StartTeleop();
            }
            else if (string.Equals(cmd, MatchCommands.Standby, StringComparison.OrdinalIgnoreCase) ||
                     string.Equals(cmd, MatchCommands.Reset, StringComparison.OrdinalIgnoreCase))
            {
                ResetToStandby();
            }
        }

        /// <summary>
        /// Steps the match timer and evaluates Auto Leave Bonus when crossing wx >= 3.3 m during AUTON.
        /// </summary>
        public MatchScoringState Step(double dtSeconds, double robotWx, double robotWy)
        {
            if (dtSeconds < 0.0) dtSeconds = 0.0;

            if (m_state.Phase == MatchPhase.Auton)
            {
                EvaluateLeaveBonus(robotWx);

                m_state.TimeRemainingSec = Math.Max(0.0, m_state.TimeRemainingSec - dtSeconds);
                if (m_state.TimeRemainingSec <= 1e-9)
                {
                    if (m_transitionToTeleopAfterAuton)
                    {
                        m_transitionToTeleopAfterAuton = false;
                        m_state.Phase = MatchPhase.Teleop;
                        m_state.TimeRemainingSec = ScoringFieldGeometry.TeleopDurationSec;
                        m_state.AutonStep = "Teleop";
                        m_state.LastEvent = "TELEOP STARTED";
                        m_state.LastEventSeq++;
                    }
                    else
                    {
                        m_state.Phase = MatchPhase.Finished;
                        m_state.TimeRemainingSec = 0.0;
                        m_state.AutonStep = "Auton Complete";
                        m_state.LastEvent = "AUTON COMPLETE";
                        m_state.LastEventSeq++;
                    }
                }
            }
            else if (m_state.Phase == MatchPhase.Teleop)
            {
                m_state.TimeRemainingSec = Math.Max(0.0, m_state.TimeRemainingSec - dtSeconds);
                if (m_state.TimeRemainingSec <= 1e-9)
                {
                    m_state.Phase = MatchPhase.Finished;
                    m_state.TimeRemainingSec = 0.0;
                    m_state.AutonStep = "Match Complete";
                    m_state.LastEvent = "MATCH FINISHED";
                    m_state.LastEventSeq++;
                }
            }

            return GetState();
        }

        public bool EvaluateLeaveBonus(double robotWx)
        {
            if (m_state.Phase == MatchPhase.Auton &&
                !m_state.LeaveBonusAwarded &&
                robotWx >= ScoringFieldGeometry.BlueAutoLineWx)
            {
                m_state.LeaveBonusAwarded = true;
                m_state.AutoScore += ScoringFieldGeometry.AutoLeavePoints;
                m_state.TotalScore = m_state.AutoScore + m_state.TeleopScore;
                m_state.LastEvent = "+2 LEAVE BONUS!";
                m_state.LastEventSeq++;
                return true;
            }
            return false;
        }

        public bool TryIntake()
        {
            if (m_state.Phase == MatchPhase.Finished) return false;
            m_state.HasGamePiece = true;
            m_state.LastEvent = "NOTE INTAKED";
            m_state.LastEventSeq++;
            return true;
        }

        public void Preload()
        {
            m_state.HasGamePiece = true;
            m_state.LastEvent = "NOTE PRELOADED";
            m_state.LastEventSeq++;
        }

        /// <summary>
        /// Attempts to score a carried Note into the nearest Speaker (<= 4.2 m).
        /// Awards +5 in AUTON or +2 in TELEOP/STANDBY. Returns points awarded (0 if failed).
        /// </summary>
        public int TryShootSpeaker(double robotWx, double robotWy)
        {
            if (!m_state.HasGamePiece || m_state.Phase == MatchPhase.Finished)
            {
                return 0;
            }

            if (!ScoringFieldGeometry.IsWithinSpeakerRange(robotWx, robotWy))
            {
                return 0;
            }

            m_state.HasGamePiece = false;
            m_state.SpeakerCount++;

            int points;
            if (m_state.Phase == MatchPhase.Auton)
            {
                points = ScoringFieldGeometry.AutoSpeakerPoints;
                m_state.AutoScore += points;
                m_state.LastEvent = "+5 AUTO SPEAKER!";
            }
            else
            {
                points = ScoringFieldGeometry.TeleopSpeakerPoints;
                m_state.TeleopScore += points;
                m_state.LastEvent = "+2 TELEOP SPEAKER!";
            }

            m_state.TotalScore = m_state.AutoScore + m_state.TeleopScore;
            m_state.LastEventSeq++;
            return points;
        }

        /// <summary>
        /// Attempts to score a carried Note into the nearest Amp (<= 2.0 m).
        /// Awards +2 in AUTON or +1 in TELEOP/STANDBY. Returns points awarded (0 if failed).
        /// </summary>
        public int TryScoreAmp(double robotWx, double robotWy)
        {
            if (!m_state.HasGamePiece || m_state.Phase == MatchPhase.Finished)
            {
                return 0;
            }

            if (!ScoringFieldGeometry.IsWithinAmpRange(robotWx, robotWy))
            {
                return 0;
            }

            m_state.HasGamePiece = false;
            m_state.AmpCount++;

            int points;
            if (m_state.Phase == MatchPhase.Auton)
            {
                points = ScoringFieldGeometry.AutoAmpPoints;
                m_state.AutoScore += points;
                m_state.LastEvent = "+2 AUTO AMP!";
            }
            else
            {
                points = ScoringFieldGeometry.TeleopAmpPoints;
                m_state.TeleopScore += points;
                m_state.LastEvent = "+1 TELEOP AMP!";
            }

            m_state.TotalScore = m_state.AutoScore + m_state.TeleopScore;
            m_state.LastEventSeq++;
            return points;
        }

        public int ExecuteScoringCommand(string command, double robotWx, double robotWy)
        {
            if (string.IsNullOrWhiteSpace(command)) return 0;
            string cmd = command.Trim();

            if (string.Equals(cmd, ScoringCommands.Intake, StringComparison.OrdinalIgnoreCase))
            {
                TryIntake();
                return 0;
            }
            if (string.Equals(cmd, ScoringCommands.Preload, StringComparison.OrdinalIgnoreCase))
            {
                Preload();
                return 0;
            }
            if (string.Equals(cmd, ScoringCommands.ShootSpeaker, StringComparison.OrdinalIgnoreCase))
            {
                return TryShootSpeaker(robotWx, robotWy);
            }
            if (string.Equals(cmd, ScoringCommands.ScoreAmp, StringComparison.OrdinalIgnoreCase))
            {
                return TryScoreAmp(robotWx, robotWy);
            }

            return 0;
        }

        /// <summary>
        /// Evaluates an entire AutonRoutineDef deterministically step-by-step for offline simulation and unit verification.
        /// </summary>
        public MatchScoringState EvaluateAutonRoutine(string autonId)
        {
            SelectAuton(autonId);
            StartAuton(fullMatch: false);

            AutonRoutineDef routine = AutonCatalog.GetByIdOrDefault(autonId);
            for (int i = 0; i < routine.Steps.Count; i++)
            {
                AutonStepDef step = routine.Steps[i];
                SetAutonStep(step.Label);
                Step(1.0, step.TargetPose.Wx, step.TargetPose.Wy);

                switch (step.Action)
                {
                    case AutonStepAction.Intake:
                        TryIntake();
                        break;
                    case AutonStepAction.ShootSpeaker:
                        TryShootSpeaker(step.TargetPose.Wx, step.TargetPose.Wy);
                        break;
                    case AutonStepAction.ScoreAmp:
                        TryScoreAmp(step.TargetPose.Wx, step.TargetPose.Wy);
                        break;
                    case AutonStepAction.Drive:
                    default:
                        break;
                }
            }

            return GetState();
        }
    }
}
