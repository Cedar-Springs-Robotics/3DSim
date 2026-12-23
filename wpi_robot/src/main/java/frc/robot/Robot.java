package frc.robot;

import edu.wpi.first.math.MathUtil;
import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.math.kinematics.ChassisSpeeds;
import edu.wpi.first.wpilibj.DriverStation;
import edu.wpi.first.wpilibj.RobotBase;
import edu.wpi.first.wpilibj.TimedRobot;
import edu.wpi.first.wpilibj.XboxController;
import edu.wpi.first.wpilibj.simulation.DriverStationSim;

/**
 * WPILib TimedRobot running a 50 Hz REV MAXSwerve simulation with Multi-Drive modes
 * (Swerve Field, Swerve Robot, Arcade, Tank), Speed Profiles (Rookie, Standard, Turbo),
 * 4 WPILib Autonomous routines, and a live FRC Match &amp; Scoring Engine over NT4.
 *
 * <p>Runs natively on macOS (Apple Silicon &amp; Intel), Windows, and Linux with zero NI Driver Station
 * required. Automatically enables teleop in simulation unless {@code SIM_AUTO_ENABLE=false}.
 */
public class Robot extends TimedRobot {
    private final XboxController m_controller = new XboxController(Constants.Driver.kControllerPort);
    private final SwerveSim m_swerveSim = new SwerveSim(
        Constants.Swerve.kDriveKinematics,
        Constants.Field.kDefaultStartPose
    );
    private final MatchScoringEngine m_matchEngine = new MatchScoringEngine();
    private final AutonEngine m_autonEngine = new AutonEngine();
    private final NetworkTablesPublisher m_nt;
    private final boolean m_autoEnableSim;

    private double m_simTimeSeconds = 0.0;
    private boolean m_fieldRelative = true;
    private DriveMode m_driveMode = DriveMode.SWERVE_FIELD;
    private SpeedProfile m_speedProfile = SpeedProfile.STANDARD;
    private String m_mode = Constants.Simulation.kModeVisual;

    private String m_lastControlDriveModeRaw = null;
    private Boolean m_lastInputFieldRelative = null;
    private double m_lastResetCounter = 0.0;
    private double m_lastMatchCommandSeq = 0.0;
    private double m_lastScoringCommandSeq = 0.0;

    public Robot() {
        this(new NetworkTablesPublisher());
    }

    /**
     * Package-private constructor for unit/integration testing with an isolated NT4 instance.
     */
    Robot(NetworkTablesPublisher ntPublisher) {
        super(Constants.Simulation.kUpdatePeriodSeconds);
        m_nt = ntPublisher;
        m_swerveSim.setSpeedProfile(m_speedProfile);
        String autoEnableEnv = System.getenv("SIM_AUTO_ENABLE");
        m_autoEnableSim = (autoEnableEnv == null || autoEnableEnv.isBlank()
            || "true".equalsIgnoreCase(autoEnableEnv.trim()));
    }

    @Override
    public void robotInit() {
        if (m_nt.isClientMode()) {
            System.out.printf(
                "[wpi_robot] Connected as NT4 client to %s:%d (50 Hz)%n",
                m_nt.getServerHost(),
                m_nt.getNt4Port()
            );
        } else {
            String displayHost = m_nt.getBindAddress().isEmpty() ? "0.0.0.0" : m_nt.getBindAddress();
            System.out.printf(
                "[wpi_robot] NT4 server listening on %s (NT4 WS port=%d, NT3 TCP port=%d) — ws://127.0.0.1:%d/nt/<client>%n",
                displayHost,
                m_nt.getNt4Port(),
                m_nt.getNt3Port(),
                m_nt.getNt4Port()
            );
        }
        System.out.printf(
            "[wpi_robot] Initial pose: (x=%.2f m, y=%.3f m, heading=%.1f deg), driveMode=%s, speedProfile=%s, autoEnableSim=%s%n",
            m_swerveSim.getPose().getX(),
            m_swerveSim.getPose().getY(),
            m_swerveSim.getPose().getRotation().getDegrees(),
            m_driveMode.getWireName(),
            m_speedProfile.getWireName(),
            m_autoEnableSim
        );

        if (RobotBase.isSimulation()) {
            DriverStation.silenceJoystickConnectionWarning(true);
            if (m_autoEnableSim) {
                enableSimulatedTeleop();
            }
        }
    }

    @Override
    public void simulationInit() {
        if (m_autoEnableSim) {
            enableSimulatedTeleop();
        }
    }

    @Override
    public void simulationPeriodic() {
        if (m_autoEnableSim) {
            enableSimulatedTeleop();
        }
    }

    @Override
    public void robotPeriodic() {
        // 1. Sync mode, driveMode, speedProfile, auton selection, match & scoring commands
        m_mode = m_nt.readMode(m_mode);
        syncControlAndMatchCommands();

        // 2. Handle monotonic reset counter (/sim/control/reset)
        NetworkTablesPublisher.ResetCommand resetCmd = m_nt.readResetCommand();
        if (resetCmd.counter > m_lastResetCounter) {
            m_lastResetCounter = resetCmd.counter;
            Pose2d resetPose = new Pose2d(
                resetCmd.xMeters,
                resetCmd.yMeters,
                Rotation2d.fromDegrees(resetCmd.headingDeg)
            );
            m_swerveSim.resetPose(resetPose);
            System.out.printf(
                "[wpi_robot] Pose reset (#%.0f) -> (x=%.2f, y=%.3f, heading=%.1f deg)%n",
                m_lastResetCounter,
                resetPose.getX(),
                resetPose.getY(),
                resetPose.getRotation().getDegrees()
            );
        }

        // 3. Advance monotonic simulation heartbeat and publish all 50 Hz telemetry topics
        m_simTimeSeconds += Constants.Simulation.kUpdatePeriodSeconds;
        m_nt.publishAll(
            m_swerveSim.getPose(),
            m_swerveSim.getFieldVxMetersPerSec(),
            m_swerveSim.getFieldVyMetersPerSec(),
            m_swerveSim.getOmegaRadPerSec(),
            m_fieldRelative,
            m_mode,
            m_simTimeSeconds,
            m_swerveSim.getModuleStates(),
            m_driveMode,
            m_speedProfile,
            m_matchEngine,
            m_autonEngine
        );
    }

    @Override
    public void autonomousInit() {
        syncControlAndMatchCommands();
        if (m_matchEngine.getPhase() != MatchScoringEngine.MatchPhase.AUTON) {
            m_matchEngine.startAuton();
            m_autonEngine.startSelected(m_swerveSim, m_matchEngine);
        }
    }

    @Override
    public void autonomousPeriodic() {
        syncControlAndMatchCommands();
        stepAutonomousTick(Constants.Simulation.kUpdatePeriodSeconds);
    }

    @Override
    public void teleopPeriodic() {
        syncControlAndMatchCommands();

        double dt = Constants.Simulation.kUpdatePeriodSeconds;
        MatchScoringEngine.MatchPhase phase = m_matchEngine.getPhase();

        if (phase == MatchScoringEngine.MatchPhase.AUTON) {
            stepAutonomousTick(dt);
            return;
        }

        if (phase == MatchScoringEngine.MatchPhase.FINISHED) {
            stopDrivetrain(dt);
            return;
        }

        // STANDBY or TELEOP: manual driver control in the active DriveMode & SpeedProfile
        driveManual(dt);

        if (phase == MatchScoringEngine.MatchPhase.TELEOP) {
            m_matchEngine.update(dt, m_swerveSim.getPose());
        }
    }

    @Override
    public void disabledPeriodic() {
        stopDrivetrain(Constants.Simulation.kUpdatePeriodSeconds);
    }

    @Override
    public void close() {
        m_nt.close();
        super.close();
    }

    private void syncControlAndMatchCommands() {
        // 1. DriveMode & legacy fieldRelative synchronization
        String rawDriveMode = m_nt.readDriveModeRawIfExists();
        if (rawDriveMode != null && !rawDriveMode.isBlank() && !rawDriveMode.equals(m_lastControlDriveModeRaw)) {
            m_lastControlDriveModeRaw = rawDriveMode;
            DriveMode parsed = DriveMode.fromWireName(rawDriveMode, m_driveMode);
            m_driveMode = parsed;
            m_fieldRelative = parsed.isFieldRelative();
        }

        Boolean ntFieldRelative = m_nt.readInputFieldRelativeIfExists();
        if (ntFieldRelative != null && !ntFieldRelative.equals(m_lastInputFieldRelative)) {
            m_lastInputFieldRelative = ntFieldRelative;
            if (m_driveMode.isSwerve()) {
                m_fieldRelative = ntFieldRelative;
                m_driveMode = m_fieldRelative ? DriveMode.SWERVE_FIELD : DriveMode.SWERVE_ROBOT;
            }
        }

        // 2. SpeedProfile
        SpeedProfile requestedProfile = m_nt.readSpeedProfile(m_speedProfile);
        if (requestedProfile != m_speedProfile) {
            m_speedProfile = requestedProfile;
            m_swerveSim.setSpeedProfile(m_speedProfile);
        }

        // 3. Autonomous routine selection (always read BEFORE match command so same-tick start uses new routine)
        String requestedAuton = m_nt.readAutonSelectedIfExists();
        if (requestedAuton != null && !requestedAuton.isBlank()) {
            m_autonEngine.selectRoutine(requestedAuton);
        }

        // 4. Match commands (/sim/match/command + monotonic /sim/match/commandSeq)
        NetworkTablesPublisher.SequencedCommand matchCmd = m_nt.readMatchCommand();
        if (matchCmd.seq > m_lastMatchCommandSeq) {
            m_lastMatchCommandSeq = matchCmd.seq;
            handleMatchCommand(matchCmd.command);
        }

        // 5. Scoring commands (/sim/scoring/command + monotonic /sim/scoring/commandSeq)
        NetworkTablesPublisher.SequencedCommand scoringCmd = m_nt.readScoringCommand();
        if (scoringCmd.seq > m_lastScoringCommandSeq) {
            m_lastScoringCommandSeq = scoringCmd.seq;
            m_matchEngine.handleScoringCommand(scoringCmd.command, m_swerveSim.getPose());
        }
    }

    private void handleMatchCommand(String rawCommand) {
        if (rawCommand == null || rawCommand.isBlank()) {
            return;
        }
        String cmd = rawCommand.trim().toLowerCase();
        switch (cmd) {
            case "start-auton":
                m_matchEngine.startAuton();
                m_autonEngine.startSelected(m_swerveSim, m_matchEngine);
                System.out.printf("[wpi_robot] AUTON started: routine=%s%n", m_autonEngine.getSelectedRoutineId());
                break;
            case "start-match":
                m_matchEngine.startMatch();
                m_autonEngine.startSelected(m_swerveSim, m_matchEngine);
                System.out.printf("[wpi_robot] FULL MATCH started: routine=%s%n", m_autonEngine.getSelectedRoutineId());
                break;
            case "start-teleop":
                m_autonEngine.stop();
                m_matchEngine.startTeleop();
                System.out.println("[wpi_robot] TELEOP started");
                break;
            case "standby":
            case "reset":
                m_autonEngine.stop();
                m_matchEngine.resetToStandby();
                System.out.println("[wpi_robot] Match reset to STANDBY");
                break;
            default:
                break;
        }
    }

    private void stepAutonomousTick(double dt) {
        ChassisSpeeds autoSpeeds = m_autonEngine.step(m_swerveSim.getPose(), m_matchEngine, dt);
        m_swerveSim.drive(
            autoSpeeds.vxMetersPerSecond,
            autoSpeeds.vyMetersPerSecond,
            autoSpeeds.omegaRadiansPerSecond,
            true,
            dt
        );
        boolean autonEnded = m_matchEngine.update(dt, m_swerveSim.getPose());
        if (autonEnded) {
            m_autonEngine.stop();
        }
    }

    private void driveManual(double dt) {
        NetworkTablesPublisher.DriveInput ntInput = m_nt.readDriveInput();
        boolean joyConnected = DriverStation.isJoystickConnected(Constants.Driver.kControllerPort);

        switch (m_driveMode) {
            case ARCADE: {
                double joyThrottle = 0.0;
                double joyTurn = 0.0;
                if (joyConnected) {
                    joyThrottle = MathUtil.applyDeadband(-m_controller.getLeftY(), Constants.Driver.kJoystickDeadband);
                    joyTurn = MathUtil.applyDeadband(-m_controller.getRightX(), Constants.Driver.kJoystickDeadband);
                }
                if (joyThrottle != 0.0 || joyTurn != 0.0) {
                    m_swerveSim.driveArcade(joyThrottle, joyTurn, dt);
                } else {
                    m_swerveSim.driveArcade(ntInput.throttle, ntInput.turn, dt);
                }
                break;
            }
            case TANK: {
                double joyLeft = 0.0;
                double joyRight = 0.0;
                if (joyConnected) {
                    joyLeft = MathUtil.applyDeadband(-m_controller.getLeftY(), Constants.Driver.kJoystickDeadband);
                    joyRight = MathUtil.applyDeadband(-m_controller.getRightY(), Constants.Driver.kJoystickDeadband);
                }
                if (joyLeft != 0.0 || joyRight != 0.0) {
                    m_swerveSim.driveTank(joyLeft, joyRight, dt);
                } else {
                    m_swerveSim.driveTank(ntInput.leftTrack, ntInput.rightTrack, dt);
                }
                break;
            }
            case SWERVE_ROBOT:
            case SWERVE_FIELD:
            default: {
                double joyX = 0.0;
                double joyY = 0.0;
                double joyRot = 0.0;
                if (joyConnected) {
                    joyX = MathUtil.applyDeadband(-m_controller.getLeftY(), Constants.Driver.kJoystickDeadband);
                    joyY = MathUtil.applyDeadband(-m_controller.getLeftX(), Constants.Driver.kJoystickDeadband);
                    joyRot = MathUtil.applyDeadband(-m_controller.getRightX(), Constants.Driver.kJoystickDeadband);
                }

                double vx;
                double vy;
                double omega;
                if (joyX != 0.0 || joyY != 0.0 || joyRot != 0.0) {
                    vx = joyX * m_speedProfile.getMaxLinearSpeedMetersPerSec();
                    vy = joyY * m_speedProfile.getMaxLinearSpeedMetersPerSec();
                    omega = joyRot * m_speedProfile.getMaxAngularSpeedRadPerSec();
                } else {
                    vx = ntInput.vxMetersPerSec;
                    vy = ntInput.vyMetersPerSec;
                    omega = ntInput.omegaRadPerSec;
                }

                m_swerveSim.drive(vx, vy, omega, m_fieldRelative, dt);
                break;
            }
        }
    }

    private void stopDrivetrain(double dt) {
        if (m_driveMode.isDifferential()) {
            m_swerveSim.driveDifferential(0.0, 0.0, dt);
        } else {
            m_swerveSim.drive(0.0, 0.0, 0.0, m_fieldRelative, dt);
        }
    }

    SwerveSim getSwerveSim() {
        return m_swerveSim;
    }

    MatchScoringEngine getMatchEngine() {
        return m_matchEngine;
    }

    AutonEngine getAutonEngine() {
        return m_autonEngine;
    }

    DriveMode getDriveMode() {
        return m_driveMode;
    }

    SpeedProfile getSpeedProfile() {
        return m_speedProfile;
    }

    String getMode() {
        return m_mode;
    }

    double getSimTimeSeconds() {
        return m_simTimeSeconds;
    }

    private static void enableSimulatedTeleop() {
        DriverStationSim.setDsAttached(true);
        DriverStationSim.setAutonomous(false);
        DriverStationSim.setTest(false);
        DriverStationSim.setEStop(false);
        DriverStationSim.setEnabled(true);
        DriverStationSim.notifyNewData();
    }
}
