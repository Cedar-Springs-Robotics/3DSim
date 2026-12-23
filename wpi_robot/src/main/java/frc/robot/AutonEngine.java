package frc.robot;

import edu.wpi.first.math.MathUtil;
import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.math.kinematics.ChassisSpeeds;
import edu.wpi.first.math.util.Units;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * WPILib 50 Hz Autonomous Routine Engine with 4 built-in FRC routines driven by a smooth
 * holonomic waypoint pose controller generating real field-relative ChassisSpeeds for MAXSwerve.
 *
 * <p>Built-in routines:
 * <ul>
 *   <li>{@code "mobility"} — Leave Starting Zone (~4 s, 2 pts)</li>
 *   <li>{@code "one-piece-score"} — 1-Piece Preload Score &amp; Leave (~7 s, 7 pts)</li>
 *   <li>{@code "two-piece-center"} — 2-Piece Center Auto (~13 s, 12 pts)</li>
 *   <li>{@code "amp-side-auto"} — Amp-Side 2-Piece &amp; Mobility (~14 s, 9 pts)</li>
 * </ul>
 */
public class AutonEngine {
    public static final String kRoutineMobility = "mobility";
    public static final String kRoutineOnePieceScore = "one-piece-score";
    public static final String kRoutineTwoPieceCenter = "two-piece-center";
    public static final String kRoutineAmpSideAuto = "amp-side-auto";

    private static final double kLinearKp = 2.6;
    private static final double kAngularKp = 4.5;
    private static final double kMaxAutonOmegaRadPerSec = 4.5;
    private static final double kDefaultPosToleranceMeters = 0.08;
    private static final double kDefaultHeadingToleranceDeg = 5.0;
    private static final double kStepTimeoutSeconds = 8.0;

    public enum StepKind {
        DRIVE_TO,
        SHOOT_SPEAKER,
        SCORE_AMP,
        INTAKE
    }

    public static final class AutonStep {
        public final StepKind kind;
        public final String label;
        public final Pose2d targetPose;
        public final double maxSpeedMps;
        public final double durationSeconds;

        private AutonStep(
            StepKind kind,
            String label,
            Pose2d targetPose,
            double maxSpeedMps,
            double durationSeconds
        ) {
            this.kind = kind;
            this.label = label;
            this.targetPose = targetPose;
            this.maxSpeedMps = maxSpeedMps;
            this.durationSeconds = durationSeconds;
        }

        public static AutonStep driveTo(String label, double x, double y, double headingDeg, double maxSpeedMps) {
            return new AutonStep(
                StepKind.DRIVE_TO,
                label,
                new Pose2d(x, y, Rotation2d.fromDegrees(headingDeg)),
                maxSpeedMps,
                0.0
            );
        }

        public static AutonStep action(StepKind kind, String label, double durationSeconds) {
            return new AutonStep(kind, label, null, 0.0, durationSeconds);
        }
    }

    public static final class AutonRoutine {
        public final String id;
        public final String displayName;
        public final Pose2d startPose;
        public final boolean preloadNote;
        public final List<AutonStep> steps;

        public AutonRoutine(
            String id,
            String displayName,
            Pose2d startPose,
            boolean preloadNote,
            List<AutonStep> steps
        ) {
            this.id = id;
            this.displayName = displayName;
            this.startPose = startPose;
            this.preloadNote = preloadNote;
            this.steps = Collections.unmodifiableList(steps);
        }
    }

    private static final Map<String, AutonRoutine> kRoutines = buildRoutines();

    private String m_selectedAuton = kRoutineTwoPieceCenter;
    private AutonRoutine m_activeAuton = null;
    private int m_stepIndex = 0;
    private double m_stepElapsedSeconds = 0.0;
    private boolean m_actionTriggeredInStep = false;
    private boolean m_completed = false;
    private boolean m_aborted = false;
    private String m_currentStepLabel = "Standby";

    private static Map<String, AutonRoutine> buildRoutines() {
        Map<String, AutonRoutine> map = new LinkedHashMap<>();

        // 1. Leave Starting Zone (Mobility) — ~4 s, 2 pts
        map.put(
            kRoutineMobility,
            new AutonRoutine(
                kRoutineMobility,
                "Leave Starting Zone",
                new Pose2d(2.0, 4.115, Rotation2d.fromDegrees(0.0)),
                false,
                List.of(
                    AutonStep.driveTo("Drive across Auto Line", 4.6, 4.115, 0.0, 2.0)
                )
            )
        );

        // 2. 1-Piece Preload Score & Leave — ~7 s, 7 pts (5 Auto Speaker + 2 Leave)
        map.put(
            kRoutineOnePieceScore,
            new AutonRoutine(
                kRoutineOnePieceScore,
                "1-Piece Preload Score & Leave",
                new Pose2d(1.55, 4.115, Rotation2d.fromDegrees(180.0)),
                true,
                List.of(
                    AutonStep.driveTo("Align to Blue Speaker", 1.35, 4.115, 180.0, 1.8),
                    AutonStep.action(StepKind.SHOOT_SPEAKER, "Shoot Preload Note", 0.50),
                    AutonStep.driveTo("Leave Starting Zone", 4.6, 4.115, 0.0, 2.4)
                )
            )
        );

        // 3. 2-Piece Center Auto — ~10-12 s, 12 pts (5 + 5 Auto Speaker + 2 Leave)
        map.put(
            kRoutineTwoPieceCenter,
            new AutonRoutine(
                kRoutineTwoPieceCenter,
                "2-Piece Center Auto",
                new Pose2d(1.55, 4.115, Rotation2d.fromDegrees(180.0)),
                true,
                List.of(
                    AutonStep.action(StepKind.SHOOT_SPEAKER, "Shoot Preload Note", 0.45),
                    AutonStep.driveTo("Drive to Center Note", 3.65, 4.115, 0.0, 2.6),
                    AutonStep.action(StepKind.INTAKE, "Intake Center Note", 0.45),
                    AutonStep.driveTo("Return to Speaker", 1.8, 4.115, 180.0, 2.6),
                    AutonStep.action(StepKind.SHOOT_SPEAKER, "Shoot 2nd Note", 0.45),
                    AutonStep.driveTo("Exit Auto Zone", 4.8, 4.115, 0.0, 2.8)
                )
            )
        );

        // 4. Amp-Side 2-Piece & Mobility — ~11-13 s, 9 pts (2 Auto Amp + 5 Auto Speaker + 2 Leave)
        map.put(
            kRoutineAmpSideAuto,
            new AutonRoutine(
                kRoutineAmpSideAuto,
                "Amp-Side 2-Piece & Mobility",
                new Pose2d(1.6, 6.2, Rotation2d.fromDegrees(90.0)),
                true,
                List.of(
                    AutonStep.driveTo("Drive to Blue Amp", 2.4, 7.45, 90.0, 2.5),
                    AutonStep.action(StepKind.SCORE_AMP, "Score Preload in Amp", 0.45),
                    AutonStep.driveTo("Drive to North Wing Note", 3.65, 5.9, 0.0, 2.6),
                    AutonStep.action(StepKind.INTAKE, "Intake North Note", 0.45),
                    AutonStep.driveTo("Align to Speaker", 2.1, 4.8, 165.0, 2.6),
                    AutonStep.action(StepKind.SHOOT_SPEAKER, "Shoot 2nd Note", 0.45),
                    AutonStep.driveTo("Exit Auto Zone", 4.6, 5.5, 0.0, 2.8)
                )
            )
        );

        return Collections.unmodifiableMap(map);
    }

    public static Set<String> getRoutineIds() {
        return kRoutines.keySet();
    }

    public static AutonRoutine getRoutine(String id) {
        if (id == null) {
            return null;
        }
        return kRoutines.get(id.trim().toLowerCase());
    }

    public String getSelectedRoutineId() {
        return m_selectedAuton;
    }

    /**
     * Returns the actively running (or just completed) routine ID so changing {@code /sim/auton/selected}
     * mid-run does not corrupt the displayed active routine label; falls back to the selected routine
     * when idle.
     */
    public String getActiveRoutineId() {
        return m_activeAuton != null ? m_activeAuton.id : m_selectedAuton;
    }

    /**
     * Updates the selected autonomous routine if the given ID matches a known routine.
     * Does not mutate an already running {@code m_activeAuton}.
     */
    public boolean selectRoutine(String routineId) {
        if (routineId == null || routineId.isBlank()) {
            return false;
        }
        String normalized = routineId.trim().toLowerCase();
        if (kRoutines.containsKey(normalized)) {
            m_selectedAuton = normalized;
            return true;
        }
        return false;
    }

    /**
     * Starts the currently selected autonomous routine, resetting the robot pose to the routine's
     * starting pose and configuring preloaded Note state and start X on the MatchScoringEngine.
     */
    public void startSelected(SwerveSim swerveSim, MatchScoringEngine matchEngine) {
        AutonRoutine routine = kRoutines.get(m_selectedAuton);
        if (routine == null) {
            routine = kRoutines.get(kRoutineMobility);
        }
        m_activeAuton = routine;
        m_stepIndex = 0;
        m_stepElapsedSeconds = 0.0;
        m_actionTriggeredInStep = false;
        m_completed = false;
        m_aborted = false;

        if (swerveSim != null) {
            swerveSim.resetPose(routine.startPose);
        }
        if (matchEngine != null) {
            matchEngine.setAutonStartX(routine.startPose.getX());
            matchEngine.setHasGamePiece(routine.preloadNote);
        }
        m_currentStepLabel = routine.steps.isEmpty() ? "Complete" : routine.steps.get(0).label;
    }

    /**
     * Marks the autonomous period finished (e.g. when a standalone 15 s AUTON expires into FINISHED),
     * preserving {@code "Complete"} (or an abort label) and the active routine ID rather than
     * overwriting with {@code "Standby"}.
     */
    public void finish() {
        m_completed = true;
        if (!m_aborted) {
            m_currentStepLabel = "Complete";
        }
    }

    /**
     * Stops any active autonomous execution and returns step text to Standby.
     */
    public void stop() {
        m_activeAuton = null;
        m_stepIndex = 0;
        m_stepElapsedSeconds = 0.0;
        m_actionTriggeredInStep = false;
        m_completed = false;
        m_aborted = false;
        m_currentStepLabel = "Standby";
    }

    public boolean isRunning() {
        return m_activeAuton != null && !m_completed;
    }

    public boolean isCompleted() {
        return m_completed;
    }

    public boolean isAborted() {
        return m_aborted;
    }

    public String getCurrentStepLabel() {
        return m_currentStepLabel;
    }

    /**
     * Computes one 50 Hz autonomous control step.
     *
     * @param currentPose current field-relative robot pose
     * @param matchEngine match scoring engine for intake/shoot/amp triggers
     * @param dt timestep in seconds
     * @return field-relative ChassisSpeeds (vx, vy, omega) to command the swerve drivetrain
     */
    public ChassisSpeeds step(Pose2d currentPose, MatchScoringEngine matchEngine, double dt) {
        if (m_activeAuton == null || m_completed) {
            return new ChassisSpeeds(0.0, 0.0, 0.0);
        }
        if (!Double.isFinite(dt) || dt <= 0.0) {
            return new ChassisSpeeds(0.0, 0.0, 0.0);
        }
        if (currentPose == null
                || !Double.isFinite(currentPose.getX())
                || !Double.isFinite(currentPose.getY())
                || currentPose.getRotation() == null
                || !Double.isFinite(currentPose.getRotation().getRadians())) {
            return new ChassisSpeeds(0.0, 0.0, 0.0);
        }

        if (m_stepIndex >= m_activeAuton.steps.size()) {
            m_completed = true;
            m_currentStepLabel = "Complete";
            return new ChassisSpeeds(0.0, 0.0, 0.0);
        }

        AutonStep currentStep = m_activeAuton.steps.get(m_stepIndex);
        m_currentStepLabel = currentStep.label;
        m_stepElapsedSeconds += dt;

        if (currentStep.kind == StepKind.DRIVE_TO) {
            Pose2d target = currentStep.targetPose;
            double dx = target.getX() - currentPose.getX();
            double dy = target.getY() - currentPose.getY();
            double dist = Math.hypot(dx, dy);
            double dTheta = MathUtil.angleModulus(
                target.getRotation().getRadians() - currentPose.getRotation().getRadians()
            );

            boolean posArrived = dist <= kDefaultPosToleranceMeters;
            boolean headingArrived = Math.abs(dTheta) <= Units.degreesToRadians(kDefaultHeadingToleranceDeg);
            boolean timedOut = m_stepElapsedSeconds >= kStepTimeoutSeconds;

            if (posArrived && headingArrived) {
                advanceStep();
                return new ChassisSpeeds(0.0, 0.0, 0.0);
            }
            if (timedOut) {
                m_aborted = true;
                m_completed = true;
                m_currentStepLabel = "Aborted: " + currentStep.label + " (timeout)";
                return new ChassisSpeeds(0.0, 0.0, 0.0);
            }

            double linearSpeed = Math.min(currentStep.maxSpeedMps, kLinearKp * dist);
            if (!posArrived && linearSpeed < 0.25) {
                linearSpeed = 0.25;
            }
            double vx = dist > 1e-4 ? (dx / dist) * linearSpeed : 0.0;
            double vy = dist > 1e-4 ? (dy / dist) * linearSpeed : 0.0;
            double omega = MathUtil.clamp(kAngularKp * dTheta, -kMaxAutonOmegaRadPerSec, kMaxAutonOmegaRadPerSec);
            return new ChassisSpeeds(vx, vy, omega);
        }

        // Action step (SHOOT_SPEAKER, SCORE_AMP, INTAKE): pause briefly, trigger once mid-pause, then advance
        double triggerTime = Math.min(0.15, currentStep.durationSeconds * 0.4);
        if (!m_actionTriggeredInStep && m_stepElapsedSeconds >= triggerTime) {
            m_actionTriggeredInStep = true;
            if (matchEngine != null) {
                switch (currentStep.kind) {
                    case SHOOT_SPEAKER:
                        matchEngine.tryShootSpeaker(currentPose);
                        break;
                    case SCORE_AMP:
                        matchEngine.tryScoreAmp(currentPose);
                        break;
                    case INTAKE:
                        matchEngine.triggerIntake();
                        break;
                    default:
                        break;
                }
            }
        }

        if (m_stepElapsedSeconds >= currentStep.durationSeconds) {
            advanceStep();
        }
        return new ChassisSpeeds(0.0, 0.0, 0.0);
    }

    private void advanceStep() {
        m_stepIndex++;
        m_stepElapsedSeconds = 0.0;
        m_actionTriggeredInStep = false;
        if (m_activeAuton == null || m_stepIndex >= m_activeAuton.steps.size()) {
            m_completed = true;
            m_currentStepLabel = "Complete";
        } else {
            m_currentStepLabel = m_activeAuton.steps.get(m_stepIndex).label;
        }
    }
}
