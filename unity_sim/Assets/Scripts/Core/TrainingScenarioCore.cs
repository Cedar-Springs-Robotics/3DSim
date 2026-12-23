using System;
using System.Collections.Generic;

namespace FrcSim.Core
{
    public enum TrainingDifficulty
    {
        Beginner = 0,
        Intermediate = 1,
        Advanced = 2
    }

    public enum TrainingScenarioStatus
    {
        Idle = 0,
        Running = 1,
        Completed = 2
    }

    public enum TrainingMedal
    {
        None = 0,
        Complete = 1,
        Bronze = 2,
        Silver = 3,
        Gold = 4
    }

    public readonly struct WpiPoint2D : IEquatable<WpiPoint2D>
    {
        public double Wx { get; }
        public double Wy { get; }

        public WpiPoint2D(double wx, double wy)
        {
            Wx = wx;
            Wy = wy;
        }

        public double DistanceTo(WpiPoint2D other)
        {
            double dx = Wx - other.Wx;
            double dy = Wy - other.Wy;
            return Math.Sqrt((dx * dx) + (dy * dy));
        }

        public SimVector3 ToUnity(double wz = 0.0)
            => AxisConverterCore.WpiToUnity(Wx, Wy, wz);

        public bool Equals(WpiPoint2D other)
            => Wx.Equals(other.Wx) && Wy.Equals(other.Wy);

        public override bool Equals(object obj)
            => obj is WpiPoint2D other && Equals(other);

        public override int GetHashCode()
        {
            unchecked
            {
                return (Wx.GetHashCode() * 397) ^ Wy.GetHashCode();
            }
        }

        public override string ToString() => $"({Wx:F2}, {Wy:F2})";
    }

    public readonly struct WpiPose2D
    {
        public double Wx { get; }
        public double Wy { get; }
        public double HeadingDeg { get; }

        public WpiPose2D(double wx, double wy, double headingDeg)
        {
            Wx = wx;
            Wy = wy;
            HeadingDeg = headingDeg;
        }

        public WpiPoint2D Position => new WpiPoint2D(Wx, Wy);

        public SimVector3 ToUnityPosition(double wz = 0.0)
            => AxisConverterCore.WpiToUnity(Wx, Wy, wz);

        public float ToUnityYawDegrees()
            => AxisConverterCore.WpiHeadingToUnity(HeadingDeg);
    }

    public sealed class CheckpointGateDef
    {
        public double Wx { get; }
        public double Wy { get; }
        public double RadiusMeters { get; }
        public double HeadingDeg { get; }
        public string Label { get; }

        public CheckpointGateDef(double wx, double wy, double radiusMeters, double headingDeg, string label)
        {
            Wx = wx;
            Wy = wy;
            RadiusMeters = radiusMeters;
            HeadingDeg = headingDeg;
            Label = label ?? string.Empty;
        }

        public WpiPoint2D Position => new WpiPoint2D(Wx, Wy);
    }

    public sealed class DockZoneDef
    {
        public double Wx { get; }
        public double Wy { get; }
        public double TargetHeadingDeg { get; }
        public double PositionToleranceMeters { get; }
        public double HeadingToleranceDeg { get; }
        public double MaxSpeedMetersPerSec { get; }
        public double HoldDurationSec { get; }
        public string Label { get; }

        public DockZoneDef(
            double wx,
            double wy,
            double targetHeadingDeg,
            double positionToleranceMeters,
            double headingToleranceDeg,
            double maxSpeedMetersPerSec,
            double holdDurationSec,
            string label)
        {
            Wx = wx;
            Wy = wy;
            TargetHeadingDeg = targetHeadingDeg;
            PositionToleranceMeters = positionToleranceMeters;
            HeadingToleranceDeg = headingToleranceDeg;
            MaxSpeedMetersPerSec = maxSpeedMetersPerSec;
            HoldDurationSec = holdDurationSec;
            Label = label ?? string.Empty;
        }

        public WpiPoint2D Position => new WpiPoint2D(Wx, Wy);
    }

    public sealed class ObstacleConeDef
    {
        public double Wx { get; }
        public double Wy { get; }
        public double RadiusMeters { get; }

        public ObstacleConeDef(double wx, double wy, double radiusMeters = 0.24)
        {
            Wx = wx;
            Wy = wy;
            RadiusMeters = radiusMeters;
        }

        public WpiPoint2D Position => new WpiPoint2D(Wx, Wy);
    }

    public sealed class PatrollingDefenderDef
    {
        public const double DefaultPeriodSec = 5.2;

        public double Wx { get; }
        public double MinWy { get; }
        public double MaxWy { get; }
        public double SpeedRadPerSec { get; }
        public double PeriodSec => SpeedRadPerSec > 0.0 ? (2.0 * Math.PI) / SpeedRadPerSec : DefaultPeriodSec;
        public double PhaseRad { get; }
        public double CollisionRadiusMeters { get; }

        public PatrollingDefenderDef(
            double wx,
            double minWy,
            double maxWy,
            double speedRadPerSec = (2.0 * Math.PI) / DefaultPeriodSec,
            double phaseRad = 0.0,
            double collisionRadiusMeters = 0.43)
        {
            Wx = wx;
            MinWy = minWy;
            MaxWy = maxWy;
            SpeedRadPerSec = (double.IsNaN(speedRadPerSec) || double.IsInfinity(speedRadPerSec) || speedRadPerSec <= 0.0)
                ? (2.0 * Math.PI) / DefaultPeriodSec
                : speedRadPerSec;
            PhaseRad = (double.IsNaN(phaseRad) || double.IsInfinity(phaseRad)) ? 0.0 : phaseRad;
            CollisionRadiusMeters = collisionRadiusMeters;
        }

        public WpiPoint2D EvaluateWpiPosition(double elapsedSec)
        {
            double centerY = (MinWy + MaxWy) * 0.5;
            double amplitude = (MaxWy - MinWy) * 0.5;
            double wy = centerY + (amplitude * Math.Sin((SpeedRadPerSec * elapsedSec) + PhaseRad));
            return new WpiPoint2D(Wx, wy);
        }

        public double EvaluateWpiVelocityY(double elapsedSec)
        {
            double amplitude = (MaxWy - MinWy) * 0.5;
            return amplitude * SpeedRadPerSec * Math.Cos((SpeedRadPerSec * elapsedSec) + PhaseRad);
        }

        public SimVector3 EvaluateUnityPosition(double elapsedSec, double wz = 0.0)
        {
            WpiPoint2D pos = EvaluateWpiPosition(elapsedSec);
            return AxisConverterCore.WpiToUnity(pos.Wx, pos.Wy, wz);
        }
    }

    public readonly struct ScoringZoneRect
    {
        public double MinWx { get; }
        public double MaxWx { get; }
        public double MinWy { get; }
        public double MaxWy { get; }

        public ScoringZoneRect(double minWx, double maxWx, double minWy, double maxWy)
        {
            MinWx = minWx;
            MaxWx = maxWx;
            MinWy = minWy;
            MaxWy = maxWy;
        }

        public double CenterWx => (MinWx + MaxWx) * 0.5;
        public double CenterWy => (MinWy + MaxWy) * 0.5;
        public double SizeWx => MaxWx - MinWx;
        public double SizeWy => MaxWy - MinWy;

        public bool Contains(double wx, double wy)
            => wx >= MinWx && wx <= MaxWx && wy >= MinWy && wy <= MaxWy;

        public bool Contains(WpiPoint2D point)
            => Contains(point.Wx, point.Wy);
    }

    public readonly struct MedalThresholds
    {
        public double GoldMaxSec { get; }
        public double SilverMaxSec { get; }
        public double BronzeMaxSec { get; }

        public MedalThresholds(double goldMaxSec, double silverMaxSec, double bronzeMaxSec)
        {
            GoldMaxSec = goldMaxSec;
            SilverMaxSec = silverMaxSec;
            BronzeMaxSec = bronzeMaxSec;
        }

        public TrainingMedal Grade(double totalSec)
        {
            if (double.IsNaN(totalSec) || double.IsInfinity(totalSec)) return TrainingMedal.None;
            if (totalSec <= GoldMaxSec) return TrainingMedal.Gold;
            if (totalSec <= SilverMaxSec) return TrainingMedal.Silver;
            if (totalSec <= BronzeMaxSec) return TrainingMedal.Bronze;
            return TrainingMedal.Complete;
        }
    }

    public sealed class TrainingScenarioDef
    {
        public string Id { get; }
        public string Name { get; }
        public TrainingDifficulty Difficulty { get; }
        public string SkillFocus { get; }
        public string Description { get; }
        public WpiPose2D StartPose { get; }
        public int RecommendedCameraIndex { get; }
        public SimInteractionMode RecommendedPhysicsMode { get; }
        public bool? ForceFieldRelative { get; }
        public IReadOnlyList<CheckpointGateDef> Checkpoints { get; }
        public IReadOnlyList<DockZoneDef> DockZones { get; }
        public IReadOnlyList<ObstacleConeDef> Cones { get; }
        public IReadOnlyList<PatrollingDefenderDef> Defenders { get; }
        public IReadOnlyList<WpiPoint2D> TargetPieces { get; }
        public ScoringZoneRect? ScoringZone { get; }
        public double RequiredSpinDeg { get; }
        public double ObstaclePenaltySec { get; }
        public double PenaltyCooldownSec { get; }
        public MedalThresholds Medals { get; }
        public string CoachingTip { get; }

        public bool IsCycleRush => ScoringZone.HasValue && TargetPieces.Count > 0;

        public int TotalObjectives => IsCycleRush
            ? TargetPieces.Count
            : Checkpoints.Count + DockZones.Count;

        public TrainingScenarioDef(
            string id,
            string name,
            TrainingDifficulty difficulty,
            string skillFocus,
            string description,
            WpiPose2D startPose,
            int recommendedCameraIndex,
            SimInteractionMode recommendedPhysicsMode,
            bool? forceFieldRelative,
            IReadOnlyList<CheckpointGateDef> checkpoints,
            IReadOnlyList<DockZoneDef> dockZones,
            IReadOnlyList<ObstacleConeDef> cones,
            IReadOnlyList<PatrollingDefenderDef> defenders,
            IReadOnlyList<WpiPoint2D> targetPieces,
            ScoringZoneRect? scoringZone,
            double requiredSpinDeg,
            double obstaclePenaltySec,
            double penaltyCooldownSec,
            MedalThresholds medals,
            string coachingTip)
        {
            Id = id ?? throw new ArgumentNullException(nameof(id));
            Name = name ?? throw new ArgumentNullException(nameof(name));
            Difficulty = difficulty;
            SkillFocus = skillFocus ?? string.Empty;
            Description = description ?? string.Empty;
            StartPose = startPose;
            RecommendedCameraIndex = recommendedCameraIndex;
            RecommendedPhysicsMode = recommendedPhysicsMode;
            ForceFieldRelative = forceFieldRelative;
            Checkpoints = checkpoints ?? Array.Empty<CheckpointGateDef>();
            DockZones = dockZones ?? Array.Empty<DockZoneDef>();
            Cones = cones ?? Array.Empty<ObstacleConeDef>();
            Defenders = defenders ?? Array.Empty<PatrollingDefenderDef>();
            TargetPieces = targetPieces ?? Array.Empty<WpiPoint2D>();
            ScoringZone = scoringZone;
            RequiredSpinDeg = requiredSpinDeg;
            ObstaclePenaltySec = obstaclePenaltySec;
            PenaltyCooldownSec = penaltyCooldownSec;
            Medals = medals;
            CoachingTip = coachingTip ?? string.Empty;
        }
    }

    public readonly struct RobotTelemetrySample
    {
        public double Wx { get; }
        public double Wy { get; }
        public double HeadingDeg { get; }
        public double SpeedMetersPerSec { get; }

        public RobotTelemetrySample(double wx, double wy, double headingDeg, double speedMetersPerSec)
        {
            Wx = wx;
            Wy = wy;
            HeadingDeg = headingDeg;
            SpeedMetersPerSec = Math.Abs(speedMetersPerSec);
        }

        public static RobotTelemetrySample FromVelocity(double wx, double wy, double headingDeg, double vx, double vy)
            => new RobotTelemetrySample(wx, wy, headingDeg, Math.Sqrt((vx * vx) + (vy * vy)));

        public WpiPoint2D Position => new WpiPoint2D(Wx, Wy);
    }

    public readonly struct DefenderState
    {
        public int Index { get; }
        public double Wx { get; }
        public double Wy { get; }
        public double HeadingDeg { get; }
        public SimVector3 UnityPosition { get; }

        public DefenderState(int index, double wx, double wy, double headingDeg, SimVector3 unityPosition)
        {
            Index = index;
            Wx = wx;
            Wy = wy;
            HeadingDeg = headingDeg;
            UnityPosition = unityPosition;
        }
    }

    public sealed class TrainingSnapshot
    {
        public string ScenarioId { get; }
        public string ScenarioName { get; }
        public TrainingScenarioStatus Status { get; }
        public double ElapsedSec { get; }
        public double PenaltySec { get; }
        public double TotalSec => ElapsedSec + PenaltySec;
        public int PenaltyCount { get; }
        public int ProgressIndex { get; }
        public int ProgressTotal { get; }
        public int CheckpointsPassed { get; }
        public int DocksCompleted { get; }
        public double DockHoldSeconds { get; }
        public double DockHoldProgress { get; }
        public bool InDockTolerance { get; }
        public double CumulativeSpinDeg { get; }
        public double RequiredSpinDeg { get; }
        public int ScoredPieces { get; }
        public int TotalTargetPieces { get; }
        public bool PenaltyTriggeredThisStep { get; }
        public bool ObjectiveCompletedThisStep { get; }
        public bool IsNewPersonalBest { get; }
        public TrainingMedal Medal { get; }
        public double? PersonalBestSec { get; }
        public string CoachingHint { get; }
        public IReadOnlyList<DefenderState> Defenders { get; }
        public IReadOnlyList<bool> ScoredPieceFlags { get; }

        public TrainingSnapshot(
            string scenarioId,
            string scenarioName,
            TrainingScenarioStatus status,
            double elapsedSec,
            double penaltySec,
            int penaltyCount,
            int progressIndex,
            int progressTotal,
            int checkpointsPassed,
            int docksCompleted,
            double dockHoldSeconds,
            double dockHoldProgress,
            bool inDockTolerance,
            double cumulativeSpinDeg,
            double requiredSpinDeg,
            int scoredPieces,
            int totalTargetPieces,
            bool penaltyTriggeredThisStep,
            bool objectiveCompletedThisStep,
            bool isNewPersonalBest,
            TrainingMedal medal,
            double? personalBestSec,
            string coachingHint,
            IReadOnlyList<DefenderState> defenders,
            IReadOnlyList<bool> scoredPieceFlags)
        {
            ScenarioId = scenarioId;
            ScenarioName = scenarioName;
            Status = status;
            ElapsedSec = elapsedSec;
            PenaltySec = penaltySec;
            PenaltyCount = penaltyCount;
            ProgressIndex = progressIndex;
            ProgressTotal = progressTotal;
            CheckpointsPassed = checkpointsPassed;
            DocksCompleted = docksCompleted;
            DockHoldSeconds = dockHoldSeconds;
            DockHoldProgress = dockHoldProgress;
            InDockTolerance = inDockTolerance;
            CumulativeSpinDeg = cumulativeSpinDeg;
            RequiredSpinDeg = requiredSpinDeg;
            ScoredPieces = scoredPieces;
            TotalTargetPieces = totalTargetPieces;
            PenaltyTriggeredThisStep = penaltyTriggeredThisStep;
            ObjectiveCompletedThisStep = objectiveCompletedThisStep;
            IsNewPersonalBest = isNewPersonalBest;
            Medal = medal;
            PersonalBestSec = personalBestSec;
            CoachingHint = coachingHint ?? string.Empty;
            Defenders = defenders ?? Array.Empty<DefenderState>();
            ScoredPieceFlags = scoredPieceFlags ?? Array.Empty<bool>();
        }
    }

    /// <summary>
    /// Built-in catalog of all 6 progressive FRC Swerve Driver Training Scenarios matching web_sim coordinates
    /// in WPILib field meters (16.46 m x 8.23 m).
    /// </summary>
    public static class TrainingScenarioCatalog
    {
        public const string FreePracticeId = "free";
        public const string Figure8Id = "figure8";
        public const string BoxDockId = "box-dock";
        public const string FieldRelSpinId = "field-rel-spin";
        public const string CycleRushId = "cycle-rush";
        public const string DefenseGauntletId = "defense-gauntlet";
        public const string BlindPovId = "blind-pov";

        private static readonly TrainingScenarioDef[] s_all = BuildCatalog();

        public static IReadOnlyList<TrainingScenarioDef> All => s_all;

        public static TrainingScenarioDef GetById(string id)
        {
            if (string.IsNullOrWhiteSpace(id) ||
                string.Equals(id, FreePracticeId, StringComparison.OrdinalIgnoreCase))
            {
                return null;
            }

            for (int i = 0; i < s_all.Length; i++)
            {
                if (string.Equals(s_all[i].Id, id, StringComparison.OrdinalIgnoreCase))
                {
                    return s_all[i];
                }
            }

            return null;
        }

        public static TrainingScenarioDef GetNext(string currentId)
        {
            if (string.IsNullOrWhiteSpace(currentId) ||
                string.Equals(currentId, FreePracticeId, StringComparison.OrdinalIgnoreCase))
            {
                return s_all[0];
            }

            for (int i = 0; i < s_all.Length; i++)
            {
                if (string.Equals(s_all[i].Id, currentId, StringComparison.OrdinalIgnoreCase))
                {
                    return i + 1 < s_all.Length ? s_all[i + 1] : null;
                }
            }

            return s_all[0];
        }

        private static TrainingScenarioDef[] BuildCatalog()
        {
            return new[]
            {
                BuildFigure8(),
                BuildBoxDock(),
                BuildFieldRelSpin(),
                BuildCycleRush(),
                BuildDefenseGauntlet(),
                BuildBlindPov()
            };
        }

        private static TrainingScenarioDef BuildFigure8()
        {
            return new TrainingScenarioDef(
                id: Figure8Id,
                name: "Figure-8 Swerve Slalom",
                difficulty: TrainingDifficulty.Beginner,
                skillFocus: "Swerve Cornering & Flow",
                description: "Weave a clean Figure-8 through 8 sequential gates around two midfield pylons without clipping either cone.",
                startPose: new WpiPose2D(2.5, 4.115, 0.0),
                recommendedCameraIndex: 4, // Key 5: Blue Station 2
                recommendedPhysicsMode: SimInteractionMode.PhysicsInteraction,
                forceFieldRelative: null,
                checkpoints: new[]
                {
                    new CheckpointGateDef(4.2, 5.45, 0.78, 25.0, "Blue Upper Entry"),
                    new CheckpointGateDef(6.8, 5.45, 0.78, -35.0, "Blue Upper Exit"),
                    new CheckpointGateDef(8.23, 4.115, 0.78, -42.0, "Midfield Cross (South)"),
                    new CheckpointGateDef(9.7, 2.75, 0.78, 20.0, "Red Lower Entry"),
                    new CheckpointGateDef(12.6, 4.115, 0.78, 90.0, "Red Far Apex"),
                    new CheckpointGateDef(9.7, 5.45, 0.78, -145.0, "Red Upper Exit"),
                    new CheckpointGateDef(8.23, 4.115, 0.78, -148.0, "Midfield Cross (Return)"),
                    new CheckpointGateDef(4.2, 2.75, 0.78, 145.0, "Blue Lower Finish")
                },
                dockZones: Array.Empty<DockZoneDef>(),
                cones: new[]
                {
                    new ObstacleConeDef(5.5, 4.115, 0.2),
                    new ObstacleConeDef(11.0, 4.115, 0.2)
                },
                defenders: Array.Empty<PatrollingDefenderDef>(),
                targetPieces: Array.Empty<WpiPoint2D>(),
                scoringZone: null,
                requiredSpinDeg: 0.0,
                obstaclePenaltySec: 2.0,
                penaltyCooldownSec: 1.2,
                medals: new MedalThresholds(18.0, 26.0, 40.0),
                coachingTip: "Feather WASD smoothly through turns — clipping a pylon adds +2.0s!"
            );
        }

        private static TrainingScenarioDef BuildBoxDock()
        {
            return new TrainingScenarioDef(
                id: BoxDockId,
                name: "Precision Bumper Docking",
                difficulty: TrainingDifficulty.Beginner,
                skillFocus: "Alignment & Precision Mode",
                description: "Dock squarely on 4 floor pads within 0.35 m and +/-14 deg at <0.35 m/s, holding 0.75 s each.",
                startPose: new WpiPose2D(2.0, 4.115, 0.0),
                recommendedCameraIndex: 4, // Key 5: Blue Station 2
                recommendedPhysicsMode: SimInteractionMode.PhysicsInteraction,
                forceFieldRelative: null,
                checkpoints: Array.Empty<CheckpointGateDef>(),
                dockZones: new[]
                {
                    new DockZoneDef(4.6, 5.8, 90.0, 0.35, 14.0, 0.35, 0.75, "North Station"),
                    new DockZoneDef(8.23, 4.115, 0.0, 0.35, 14.0, 0.35, 0.75, "Midfield Center"),
                    new DockZoneDef(11.8, 2.4, -90.0, 0.35, 14.0, 0.35, 0.75, "South Station"),
                    new DockZoneDef(1.4, 4.115, 180.0, 0.35, 14.0, 0.35, 0.75, "Blue Feeder Wall")
                },
                cones: Array.Empty<ObstacleConeDef>(),
                defenders: Array.Empty<PatrollingDefenderDef>(),
                targetPieces: Array.Empty<WpiPoint2D>(),
                scoringZone: null,
                requiredSpinDeg: 0.0,
                obstaclePenaltySec: 0.0,
                penaltyCooldownSec: 1.2,
                medals: new MedalThresholds(20.0, 30.0, 45.0),
                coachingTip: "Hold Shift for 35% Precision Mode — match the green chevron and stop steady for 0.75s!"
            );
        }

        private static TrainingScenarioDef BuildFieldRelSpin()
        {
            const double centerX = 8.23;
            const double centerY = 4.115;
            const double orbitRadius = 2.8;
            double[] anglesDeg = { 120.0, 60.0, 0.0, -60.0, -120.0, 180.0 };
            var gates = new CheckpointGateDef[anglesDeg.Length];

            for (int i = 0; i < anglesDeg.Length; i++)
            {
                double rad = anglesDeg[i] * (Math.PI / 180.0);
                double gx = Math.Round(centerX + (orbitRadius * Math.Cos(rad)), 3);
                double gy = Math.Round(centerY + (orbitRadius * Math.Sin(rad)), 3);
                double tangentDeg = AxisConverterCore.NormalizeAngleDegrees(anglesDeg[i] - 90.0);
                gates[i] = new CheckpointGateDef(gx, gy, 0.78, tangentDeg, $"Orbit Gate {i + 1}");
            }

            return new TrainingScenarioDef(
                id: FieldRelSpinId,
                name: "Field-Relative Orbit & Pirouette",
                difficulty: TrainingDifficulty.Intermediate,
                skillFocus: "Field-Relative Mastery",
                description: "Orbit the central pylon through 6 checkpoints while continuously spinning at least 360 deg in Field-Relative mode.",
                startPose: new WpiPose2D(5.43, 4.115, 0.0),
                recommendedCameraIndex: 4, // Key 5: Blue Station 2
                recommendedPhysicsMode: SimInteractionMode.PhysicsInteraction,
                forceFieldRelative: true,
                checkpoints: gates,
                dockZones: Array.Empty<DockZoneDef>(),
                cones: new[]
                {
                    new ObstacleConeDef(centerX, centerY, 0.22)
                },
                defenders: Array.Empty<PatrollingDefenderDef>(),
                targetPieces: Array.Empty<WpiPoint2D>(),
                scoringZone: null,
                requiredSpinDeg: 360.0,
                obstaclePenaltySec: 2.0,
                penaltyCooldownSec: 1.2,
                medals: new MedalThresholds(16.0, 24.0, 36.0),
                coachingTip: "Hold Q or E while steering WASD around the circle — Field-Relative keeps translation locked!"
            );
        }

        private static TrainingScenarioDef BuildCycleRush()
        {
            return new TrainingScenarioDef(
                id: CycleRushId,
                name: "Game-Piece Delivery Cycle",
                difficulty: TrainingDifficulty.Intermediate,
                skillFocus: "Match Cycling & Physics",
                description: "Push all 3 orange 5 kg Notes into the glowing Blue Scoring Zone in Physics-Interaction Mode.",
                startPose: new WpiPose2D(2.0, 4.115, 0.0),
                recommendedCameraIndex: 4, // Key 5: Blue Station 2
                recommendedPhysicsMode: SimInteractionMode.PhysicsInteraction,
                forceFieldRelative: null,
                checkpoints: Array.Empty<CheckpointGateDef>(),
                dockZones: Array.Empty<DockZoneDef>(),
                cones: Array.Empty<ObstacleConeDef>(),
                defenders: Array.Empty<PatrollingDefenderDef>(),
                targetPieces: new[]
                {
                    new WpiPoint2D(4.2, 4.115),
                    new WpiPoint2D(6.0, 2.3),
                    new WpiPoint2D(6.0, 5.9)
                },
                scoringZone: new ScoringZoneRect(0.25, 2.35, 2.3, 5.93),
                requiredSpinDeg: 0.0,
                obstaclePenaltySec: 0.0,
                penaltyCooldownSec: 1.2,
                medals: new MedalThresholds(25.0, 38.0, 55.0),
                coachingTip: "Physics Mode is ON: get behind each Note and herd it cleanly into the Blue Scoring Zone."
            );
        }

        private static TrainingScenarioDef BuildDefenseGauntlet()
        {
            const double defenderPeriodSec = 5.2;
            const double defenderOmega = (2.0 * Math.PI) / defenderPeriodSec;

            return new TrainingScenarioDef(
                id: DefenseGauntletId,
                name: "Defense Evasion Gauntlet",
                difficulty: TrainingDifficulty.Advanced,
                skillFocus: "Match Awareness & Evasion",
                description: "Race Blue Wing -> Red Wing -> Blue Wing past 4 cones and 2 patrolling Red-bumper Defender robots without fouls.",
                startPose: new WpiPose2D(1.6, 4.115, 0.0),
                recommendedCameraIndex: 4, // Key 5: Blue Station 2
                recommendedPhysicsMode: SimInteractionMode.PhysicsInteraction,
                forceFieldRelative: null,
                checkpoints: new[]
                {
                    new CheckpointGateDef(4.5, 4.115, 0.8, 0.0, "Blue Wing Entry"),
                    new CheckpointGateDef(8.5, 4.115, 0.8, 0.0, "Midfield Breach"),
                    new CheckpointGateDef(13.2, 5.6, 0.8, -90.0, "Red Wing North"),
                    new CheckpointGateDef(13.2, 2.6, 0.8, 180.0, "Red Wing South"),
                    new CheckpointGateDef(8.5, 4.115, 0.8, 180.0, "Midfield Return"),
                    new CheckpointGateDef(2.2, 4.115, 0.8, 180.0, "Blue Home Finish")
                },
                dockZones: Array.Empty<DockZoneDef>(),
                cones: new[]
                {
                    new ObstacleConeDef(3.9, 5.3, 0.18),
                    new ObstacleConeDef(3.9, 2.9, 0.18),
                    new ObstacleConeDef(8.5, 5.5, 0.18),
                    new ObstacleConeDef(8.5, 2.7, 0.18)
                },
                defenders: new[]
                {
                    new PatrollingDefenderDef(6.4, 1.8, 6.4, speedRadPerSec: defenderOmega, phaseRad: 0.0, collisionRadiusMeters: 0.43),
                    new PatrollingDefenderDef(10.6, 1.8, 6.4, speedRadPerSec: defenderOmega, phaseRad: Math.PI, collisionRadiusMeters: 0.43)
                },
                targetPieces: Array.Empty<WpiPoint2D>(),
                scoringZone: null,
                requiredSpinDeg: 0.0,
                obstaclePenaltySec: 3.0,
                penaltyCooldownSec: 1.5,
                medals: new MedalThresholds(22.0, 32.0, 48.0),
                coachingTip: "Read the Red Defender patrol lanes and shoot the gap — contact costs a +3.0s foul!"
            );
        }

        private static TrainingScenarioDef BuildBlindPov()
        {
            return new TrainingScenarioDef(
                id: BlindPovId,
                name: "Far-Side Driver Station Challenge",
                difficulty: TrainingDifficulty.Advanced,
                skillFocus: "Real Competition POV",
                description: "Drive from the far Red Station 1 perspective across midfield cones through 4 gates and finish with a precision dock.",
                startPose: new WpiPose2D(2.2, 1.8, 0.0),
                recommendedCameraIndex: 0, // Key 1: Red Station 1 (far end!)
                recommendedPhysicsMode: SimInteractionMode.PhysicsInteraction,
                forceFieldRelative: null,
                checkpoints: new[]
                {
                    new CheckpointGateDef(5.2, 3.6, 0.8, 0.0, "Blue Wing Approach"),
                    new CheckpointGateDef(8.23, 1.8, 0.8, 90.0, "Midfield South"),
                    new CheckpointGateDef(8.23, 6.4, 0.8, 0.0, "Midfield North"),
                    new CheckpointGateDef(11.8, 4.115, 0.8, 45.0, "Red Wing Entry")
                },
                dockZones: new[]
                {
                    new DockZoneDef(13.8, 6.4, 0.0, 0.38, 15.0, 0.35, 0.60, "Far Red Corner Dock")
                },
                cones: new[]
                {
                    new ObstacleConeDef(7.2, 2.4, 0.18),
                    new ObstacleConeDef(7.2, 5.8, 0.18),
                    new ObstacleConeDef(9.4, 3.3, 0.18),
                    new ObstacleConeDef(9.4, 5.0, 0.18)
                },
                defenders: Array.Empty<PatrollingDefenderDef>(),
                targetPieces: Array.Empty<WpiPoint2D>(),
                scoringZone: null,
                requiredSpinDeg: 0.0,
                obstaclePenaltySec: 2.0,
                penaltyCooldownSec: 1.2,
                medals: new MedalThresholds(24.0, 35.0, 50.0),
                coachingTip: "Driving from far Red Station 1! Press R anytime for Robot-Mounted POV behind trusses."
            );
        }
    }

    /// <summary>
    /// Pure-C# deterministic state machine evaluating all 6 FRC Driver Training Scenarios.
    /// Zero UnityEngine dependency so xUnit tests exercise the exact production runtime code.
    /// </summary>
    public sealed class TrainingScenarioEngine
    {
        public const double RobotCollisionRadiusMeters = 0.43;

        private readonly Dictionary<string, double> m_personalBests =
            new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, double> m_obstacleCooldowns =
            new Dictionary<string, double>(StringComparer.Ordinal);
        private readonly List<string> m_cooldownKeyBuffer = new List<string>();

        private TrainingScenarioDef m_activeScenario;
        private TrainingScenarioStatus m_status = TrainingScenarioStatus.Idle;
        private double m_elapsedSec;
        private double m_penaltySec;
        private int m_penaltyCount;
        private int m_checkpointsPassed;
        private int m_docksCompleted;
        private double m_dockHoldSeconds;
        private bool m_inDockTolerance;
        private double m_cumulativeSpinDeg;
        private bool m_hasLastHeading;
        private double m_lastHeadingDeg;
        private int m_scoredPieces;
        private bool[] m_scoredPieceFlags = Array.Empty<bool>();
        private TrainingMedal m_medal = TrainingMedal.None;
        private bool m_isNewPersonalBest;
        private DefenderState[] m_defenders = Array.Empty<DefenderState>();

        public TrainingScenarioDef ActiveScenario => m_activeScenario;
        public TrainingScenarioStatus Status => m_status;
        public IReadOnlyDictionary<string, double> PersonalBests => m_personalBests;

        public TrainingScenarioDef StartScenario(string scenarioId)
        {
            if (string.IsNullOrWhiteSpace(scenarioId) ||
                string.Equals(scenarioId, TrainingScenarioCatalog.FreePracticeId, StringComparison.OrdinalIgnoreCase))
            {
                StopScenario();
                return null;
            }

            TrainingScenarioDef def = TrainingScenarioCatalog.GetById(scenarioId);
            if (def == null)
            {
                throw new ArgumentException($"Unknown training scenario ID '{scenarioId}'.", nameof(scenarioId));
            }

            StartScenario(def);
            return def;
        }

        public void StartScenario(TrainingScenarioDef scenario)
        {
            if (scenario == null)
            {
                StopScenario();
                return;
            }

            m_activeScenario = scenario;
            m_status = TrainingScenarioStatus.Running;
            m_elapsedSec = 0.0;
            m_penaltySec = 0.0;
            m_penaltyCount = 0;
            m_obstacleCooldowns.Clear();
            m_checkpointsPassed = 0;
            m_docksCompleted = 0;
            m_dockHoldSeconds = 0.0;
            m_inDockTolerance = false;
            m_cumulativeSpinDeg = 0.0;
            m_hasLastHeading = false;
            m_lastHeadingDeg = scenario.StartPose.HeadingDeg;
            m_scoredPieces = 0;
            m_scoredPieceFlags = new bool[scenario.TargetPieces.Count];
            m_medal = TrainingMedal.None;
            m_isNewPersonalBest = false;
            UpdateDefenders(0.0);
        }

        public TrainingScenarioDef RestartScenario()
        {
            if (m_activeScenario == null)
            {
                return null;
            }

            StartScenario(m_activeScenario);
            return m_activeScenario;
        }

        public void StopScenario()
        {
            m_activeScenario = null;
            m_status = TrainingScenarioStatus.Idle;
            m_elapsedSec = 0.0;
            m_penaltySec = 0.0;
            m_penaltyCount = 0;
            m_obstacleCooldowns.Clear();
            m_checkpointsPassed = 0;
            m_docksCompleted = 0;
            m_dockHoldSeconds = 0.0;
            m_inDockTolerance = false;
            m_cumulativeSpinDeg = 0.0;
            m_hasLastHeading = false;
            m_lastHeadingDeg = 0.0;
            m_scoredPieces = 0;
            m_scoredPieceFlags = Array.Empty<bool>();
            m_medal = TrainingMedal.None;
            m_isNewPersonalBest = false;
            m_defenders = Array.Empty<DefenderState>();
        }

        public TrainingScenarioDef CycleNextScenario()
        {
            TrainingScenarioDef next = TrainingScenarioCatalog.GetNext(m_activeScenario?.Id);
            if (next == null)
            {
                StopScenario();
                return null;
            }

            StartScenario(next);
            return next;
        }

        public double? GetPersonalBest(string scenarioId)
        {
            if (string.IsNullOrWhiteSpace(scenarioId)) return null;
            return m_personalBests.TryGetValue(scenarioId, out double best) ? (double?)best : null;
        }

        public void SetPersonalBest(string scenarioId, double bestTimeSec)
        {
            if (string.IsNullOrWhiteSpace(scenarioId) || bestTimeSec <= 0.0 || double.IsNaN(bestTimeSec) || double.IsInfinity(bestTimeSec))
            {
                return;
            }

            if (!m_personalBests.TryGetValue(scenarioId, out double existing) || bestTimeSec < existing)
            {
                m_personalBests[scenarioId] = bestTimeSec;
            }
        }

        public void LoadPersonalBests(IDictionary<string, double> savedBests)
        {
            if (savedBests == null) return;
            foreach (KeyValuePair<string, double> kvp in savedBests)
            {
                SetPersonalBest(kvp.Key, kvp.Value);
            }
        }

        public TrainingSnapshot GetSnapshot()
            => BuildSnapshot(penaltyTriggeredThisStep: false, objectiveCompletedThisStep: false);

        public TrainingSnapshot Step(
            RobotTelemetrySample robot,
            double dtSeconds,
            IReadOnlyList<WpiPoint2D> gamePiecePositions = null)
        {
            if (m_status != TrainingScenarioStatus.Running || m_activeScenario == null)
            {
                return BuildSnapshot(penaltyTriggeredThisStep: false, objectiveCompletedThisStep: false);
            }

            double dt = (!double.IsNaN(dtSeconds) && !double.IsInfinity(dtSeconds) && dtSeconds > 0.0)
                ? dtSeconds
                : 0.0;
            m_elapsedSec += dt;

            // Tick down per-obstacle penalty cooldowns
            if (m_obstacleCooldowns.Count > 0 && dt > 0.0)
            {
                m_cooldownKeyBuffer.Clear();
                foreach (string key in m_obstacleCooldowns.Keys)
                {
                    m_cooldownKeyBuffer.Add(key);
                }

                for (int i = 0; i < m_cooldownKeyBuffer.Count; i++)
                {
                    string key = m_cooldownKeyBuffer[i];
                    double remaining = m_obstacleCooldowns[key] - dt;
                    if (remaining <= 0.0)
                    {
                        m_obstacleCooldowns.Remove(key);
                    }
                    else
                    {
                        m_obstacleCooldowns[key] = remaining;
                    }
                }
            }

            // 1. Update animated patrolling defenders
            UpdateDefenders(m_elapsedSec);

            // Guard against non-finite robot telemetry samples so NaN/Infinity never poisons state
            bool validRobotSample =
                !double.IsNaN(robot.Wx) && !double.IsInfinity(robot.Wx) &&
                !double.IsNaN(robot.Wy) && !double.IsInfinity(robot.Wy) &&
                !double.IsNaN(robot.HeadingDeg) && !double.IsInfinity(robot.HeadingDeg) &&
                !double.IsNaN(robot.SpeedMetersPerSec) && !double.IsInfinity(robot.SpeedMetersPerSec);

            if (!validRobotSample)
            {
                return BuildSnapshot(penaltyTriggeredThisStep: false, objectiveCompletedThisStep: false);
            }

            // 2. Track cumulative robot yaw rotation (without counting initial spawn jump)
            if (!m_hasLastHeading)
            {
                m_hasLastHeading = true;
                m_lastHeadingDeg = robot.HeadingDeg;
            }
            else
            {
                double yawDelta = AxisConverterCore.NormalizeAngleDegrees(robot.HeadingDeg - m_lastHeadingDeg);
                m_cumulativeSpinDeg += Math.Abs(yawDelta);
                m_lastHeadingDeg = robot.HeadingDeg;
            }

            // 3. Evaluate per-obstacle cone & defender contact penalties with independent cooldowns
            bool penaltyTriggered = false;
            if (m_activeScenario.ObstaclePenaltySec > 0.0)
            {
                penaltyTriggered = EvaluateObstacleCollisions(robot.Position);
            }

            // 4. Evaluate scenario-specific objectives
            bool objectiveCompleted = false;
            bool scenarioCompleted = false;

            if (m_activeScenario.IsCycleRush)
            {
                ScoringZoneRect zone = m_activeScenario.ScoringZone.Value;
                if (gamePiecePositions != null)
                {
                    int count = Math.Min(gamePiecePositions.Count, m_scoredPieceFlags.Length);
                    for (int i = 0; i < count; i++)
                    {
                        WpiPoint2D piecePos = gamePiecePositions[i];
                        if (double.IsNaN(piecePos.Wx) || double.IsInfinity(piecePos.Wx) ||
                            double.IsNaN(piecePos.Wy) || double.IsInfinity(piecePos.Wy))
                        {
                            continue;
                        }
                        if (!m_scoredPieceFlags[i] && zone.Contains(piecePos))
                        {
                            m_scoredPieceFlags[i] = true;
                            m_scoredPieces++;
                            objectiveCompleted = true;
                        }
                    }
                }

                scenarioCompleted = m_scoredPieces >= m_activeScenario.TargetPieces.Count;
            }
            else
            {
                if (m_checkpointsPassed < m_activeScenario.Checkpoints.Count)
                {
                    m_inDockTolerance = false;
                    m_dockHoldSeconds = 0.0;

                    CheckpointGateDef activeGate = m_activeScenario.Checkpoints[m_checkpointsPassed];
                    if (robot.Position.DistanceTo(activeGate.Position) <= activeGate.RadiusMeters)
                    {
                        m_checkpointsPassed++;
                        objectiveCompleted = true;
                    }
                }
                else if (m_docksCompleted < m_activeScenario.DockZones.Count)
                {
                    DockZoneDef activeDock = m_activeScenario.DockZones[m_docksCompleted];
                    double posDist = robot.Position.DistanceTo(activeDock.Position);
                    double headingErr = Math.Abs(AxisConverterCore.NormalizeAngleDegrees(robot.HeadingDeg - activeDock.TargetHeadingDeg));
                    bool inTol =
                        posDist <= activeDock.PositionToleranceMeters &&
                        headingErr <= activeDock.HeadingToleranceDeg &&
                        robot.SpeedMetersPerSec < activeDock.MaxSpeedMetersPerSec;

                    m_inDockTolerance = inTol;
                    if (inTol)
                    {
                        m_dockHoldSeconds += dt;
                        if (m_dockHoldSeconds >= activeDock.HoldDurationSec)
                        {
                            m_docksCompleted++;
                            m_dockHoldSeconds = 0.0;
                            m_inDockTolerance = false;
                            objectiveCompleted = true;
                        }
                    }
                    else
                    {
                        m_dockHoldSeconds = 0.0;
                    }
                }
                else
                {
                    m_inDockTolerance = false;
                    m_dockHoldSeconds = 0.0;
                }

                bool allGatesAndDocksDone =
                    m_checkpointsPassed >= m_activeScenario.Checkpoints.Count &&
                    m_docksCompleted >= m_activeScenario.DockZones.Count;

                bool spinSatisfied =
                    m_activeScenario.RequiredSpinDeg <= 0.0 ||
                    m_cumulativeSpinDeg >= m_activeScenario.RequiredSpinDeg;

                scenarioCompleted = allGatesAndDocksDone && spinSatisfied;
            }

            // 5. Handle completion, medal grading, and personal best recording
            if (scenarioCompleted)
            {
                m_status = TrainingScenarioStatus.Completed;
                double totalTime = m_elapsedSec + m_penaltySec;
                m_medal = m_activeScenario.Medals.Grade(totalTime);

                if (!m_personalBests.TryGetValue(m_activeScenario.Id, out double prevBest) || totalTime < prevBest)
                {
                    m_personalBests[m_activeScenario.Id] = totalTime;
                    m_isNewPersonalBest = true;
                }
            }

            return BuildSnapshot(penaltyTriggered, objectiveCompleted);
        }

        private void UpdateDefenders(double elapsedSec)
        {
            if (m_activeScenario == null || m_activeScenario.Defenders.Count == 0)
            {
                m_defenders = Array.Empty<DefenderState>();
                return;
            }

            int n = m_activeScenario.Defenders.Count;
            if (m_defenders.Length != n)
            {
                m_defenders = new DefenderState[n];
            }

            for (int i = 0; i < n; i++)
            {
                PatrollingDefenderDef def = m_activeScenario.Defenders[i];
                WpiPoint2D pos = def.EvaluateWpiPosition(elapsedSec);
                double vy = def.EvaluateWpiVelocityY(elapsedSec);
                double headingDeg = vy >= 0.0 ? 90.0 : -90.0;
                SimVector3 unityPos = AxisConverterCore.WpiToUnity(pos.Wx, pos.Wy, 0.0);
                m_defenders[i] = new DefenderState(i, pos.Wx, pos.Wy, headingDeg, unityPos);
            }
        }

        private bool EvaluateObstacleCollisions(WpiPoint2D robotPos)
        {
            bool anyTriggered = false;

            for (int i = 0; i < m_activeScenario.Cones.Count; i++)
            {
                ObstacleConeDef cone = m_activeScenario.Cones[i];
                string key = $"cone-{i}";
                if (!m_obstacleCooldowns.ContainsKey(key) &&
                    robotPos.DistanceTo(cone.Position) < (RobotCollisionRadiusMeters + cone.RadiusMeters))
                {
                    m_penaltySec += m_activeScenario.ObstaclePenaltySec;
                    m_penaltyCount++;
                    m_obstacleCooldowns[key] = m_activeScenario.PenaltyCooldownSec;
                    anyTriggered = true;
                }
            }

            for (int i = 0; i < m_defenders.Length; i++)
            {
                PatrollingDefenderDef def = m_activeScenario.Defenders[i];
                string key = $"defender-{i}";
                var defPos = new WpiPoint2D(m_defenders[i].Wx, m_defenders[i].Wy);
                if (!m_obstacleCooldowns.ContainsKey(key) &&
                    robotPos.DistanceTo(defPos) < (RobotCollisionRadiusMeters + def.CollisionRadiusMeters))
                {
                    m_penaltySec += m_activeScenario.ObstaclePenaltySec;
                    m_penaltyCount++;
                    m_obstacleCooldowns[key] = m_activeScenario.PenaltyCooldownSec;
                    anyTriggered = true;
                }
            }

            return anyTriggered;
        }

        private TrainingSnapshot BuildSnapshot(bool penaltyTriggeredThisStep, bool objectiveCompletedThisStep)
        {
            if (m_activeScenario == null)
            {
                return new TrainingSnapshot(
                    scenarioId: TrainingScenarioCatalog.FreePracticeId,
                    scenarioName: "Free Practice",
                    status: TrainingScenarioStatus.Idle,
                    elapsedSec: 0.0,
                    penaltySec: 0.0,
                    penaltyCount: 0,
                    progressIndex: 0,
                    progressTotal: 0,
                    checkpointsPassed: 0,
                    docksCompleted: 0,
                    dockHoldSeconds: 0.0,
                    dockHoldProgress: 0.0,
                    inDockTolerance: false,
                    cumulativeSpinDeg: 0.0,
                    requiredSpinDeg: 0.0,
                    scoredPieces: 0,
                    totalTargetPieces: 0,
                    penaltyTriggeredThisStep: false,
                    objectiveCompletedThisStep: false,
                    isNewPersonalBest: false,
                    medal: TrainingMedal.None,
                    personalBestSec: null,
                    coachingHint: "Press [T] to launch a Driver Training Drill.",
                    defenders: Array.Empty<DefenderState>(),
                    scoredPieceFlags: Array.Empty<bool>()
                );
            }

            int progressIndex = m_activeScenario.IsCycleRush
                ? m_scoredPieces
                : m_checkpointsPassed + m_docksCompleted;

            double dockHoldProgress = 0.0;
            if (m_checkpointsPassed >= m_activeScenario.Checkpoints.Count &&
                m_docksCompleted < m_activeScenario.DockZones.Count)
            {
                double req = m_activeScenario.DockZones[m_docksCompleted].HoldDurationSec;
                if (req > 0.0)
                {
                    dockHoldProgress = Math.Min(1.0, Math.Max(0.0, m_dockHoldSeconds / req));
                }
            }

            var defendersCopy = new DefenderState[m_defenders.Length];
            Array.Copy(m_defenders, defendersCopy, m_defenders.Length);

            var flagsCopy = new bool[m_scoredPieceFlags.Length];
            Array.Copy(m_scoredPieceFlags, flagsCopy, m_scoredPieceFlags.Length);

            return new TrainingSnapshot(
                scenarioId: m_activeScenario.Id,
                scenarioName: m_activeScenario.Name,
                status: m_status,
                elapsedSec: m_elapsedSec,
                penaltySec: m_penaltySec,
                penaltyCount: m_penaltyCount,
                progressIndex: progressIndex,
                progressTotal: m_activeScenario.TotalObjectives,
                checkpointsPassed: m_checkpointsPassed,
                docksCompleted: m_docksCompleted,
                dockHoldSeconds: m_dockHoldSeconds,
                dockHoldProgress: dockHoldProgress,
                inDockTolerance: m_inDockTolerance,
                cumulativeSpinDeg: m_cumulativeSpinDeg,
                requiredSpinDeg: m_activeScenario.RequiredSpinDeg,
                scoredPieces: m_scoredPieces,
                totalTargetPieces: m_activeScenario.TargetPieces.Count,
                penaltyTriggeredThisStep: penaltyTriggeredThisStep,
                objectiveCompletedThisStep: objectiveCompletedThisStep,
                isNewPersonalBest: m_isNewPersonalBest,
                medal: m_medal,
                personalBestSec: GetPersonalBest(m_activeScenario.Id),
                coachingHint: BuildCoachingHint(penaltyTriggeredThisStep, dockHoldProgress),
                defenders: defendersCopy,
                scoredPieceFlags: flagsCopy
            );
        }

        private string BuildCoachingHint(bool penaltyTriggered, double dockHoldProgress)
        {
            if (m_status == TrainingScenarioStatus.Completed)
            {
                string pbTag = m_isNewPersonalBest ? " NEW PB!" : "";
                return $"DRILL COMPLETE [{m_medal.ToString().ToUpperInvariant()}]{pbTag} — Total {(m_elapsedSec + m_penaltySec):F2}s (Enter=Retry, T=Next)";
            }

            if (penaltyTriggered)
            {
                return $"PENALTY +{m_activeScenario.ObstaclePenaltySec:F1}s! Keep clear of obstacles and defenders.";
            }

            if (m_activeScenario.IsCycleRush)
            {
                return $"Scored {m_scoredPieces}/{m_activeScenario.TargetPieces.Count} Notes — {m_activeScenario.CoachingTip}";
            }

            if (m_checkpointsPassed < m_activeScenario.Checkpoints.Count)
            {
                CheckpointGateDef gate = m_activeScenario.Checkpoints[m_checkpointsPassed];
                return $"Next: {gate.Label}";
            }

            if (m_docksCompleted < m_activeScenario.DockZones.Count)
            {
                DockZoneDef dock = m_activeScenario.DockZones[m_docksCompleted];
                if (m_inDockTolerance)
                {
                    return $"LOCKING {dock.Label}: Hold steady ({(dockHoldProgress * 100.0):F0}%)";
                }
                return $"Align on {dock.Label} (<= {dock.PositionToleranceMeters:F2}m, +/-{dock.HeadingToleranceDeg:F0} deg, < {dock.MaxSpeedMetersPerSec:F2} m/s)";
            }

            if (m_activeScenario.RequiredSpinDeg > 0.0 && m_cumulativeSpinDeg < m_activeScenario.RequiredSpinDeg)
            {
                return $"All gates cleared! Keep spinning: {m_cumulativeSpinDeg:F0} / {m_activeScenario.RequiredSpinDeg:F0} deg";
            }

            return m_activeScenario.CoachingTip;
        }
    }
}
