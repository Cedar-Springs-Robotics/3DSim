package frc.robot;

import edu.wpi.first.math.MathUtil;
import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.wpilibj.DriverStation;
import edu.wpi.first.wpilibj.RobotBase;
import edu.wpi.first.wpilibj.TimedRobot;
import edu.wpi.first.wpilibj.XboxController;
import edu.wpi.first.wpilibj.simulation.DriverStationSim;

/**
 * WPILib TimedRobot running a 50 Hz REV MAXSwerve simulation.
 *
 * <p>Runs natively on macOS (Apple Silicon & Intel), Windows, and Linux with zero NI Driver Station
 * required. Automatically enables teleop in simulation unless {@code SIM_AUTO_ENABLE=false}.
 */
public class Robot extends TimedRobot {
    private final XboxController m_controller = new XboxController(Constants.Driver.kControllerPort);
    private final SwerveSim m_swerveSim = new SwerveSim(
        Constants.Swerve.kDriveKinematics,
        Constants.Field.kDefaultStartPose
    );
    private final NetworkTablesPublisher m_nt;
    private final boolean m_autoEnableSim;

    private double m_simTimeSeconds = 0.0;
    private boolean m_fieldRelative = true;
    private String m_mode = Constants.Simulation.kModeVisual;
    private double m_lastResetCounter = 0.0;

    public Robot() {
        this(new NetworkTablesPublisher());
    }

    /**
     * Package-private constructor for unit/integration testing with an isolated NT4 instance.
     */
    Robot(NetworkTablesPublisher ntPublisher) {
        super(Constants.Simulation.kUpdatePeriodSeconds);
        m_nt = ntPublisher;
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
            "[wpi_robot] Initial pose: (x=%.2f m, y=%.3f m, heading=%.1f deg), autoEnableSim=%s%n",
            m_swerveSim.getPose().getX(),
            m_swerveSim.getPose().getY(),
            m_swerveSim.getPose().getRotation().getDegrees(),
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
        // 1. Handle remote mode toggle (/sim/control/mode)
        m_mode = m_nt.readMode(m_mode);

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

        // 3. Advance monotonic simulation heartbeat and publish 50 Hz telemetry
        m_simTimeSeconds += Constants.Simulation.kUpdatePeriodSeconds;
        m_nt.publishAll(
            m_swerveSim.getPose(),
            m_swerveSim.getFieldVxMetersPerSec(),
            m_swerveSim.getFieldVyMetersPerSec(),
            m_swerveSim.getOmegaRadPerSec(),
            m_fieldRelative,
            m_mode,
            m_simTimeSeconds,
            m_swerveSim.getModuleStates()
        );
    }

    @Override
    public void teleopPeriodic() {
        NetworkTablesPublisher.DriveInput ntInput = m_nt.readDriveInput();
        m_fieldRelative = ntInput.fieldRelative;

        // Read WPILib XboxController(0) when connected; if nonzero after deadband, prefer joystick over NT4 input
        double joyX = 0.0;
        double joyY = 0.0;
        double joyRot = 0.0;
        if (DriverStation.isJoystickConnected(Constants.Driver.kControllerPort)) {
            joyX = MathUtil.applyDeadband(-m_controller.getLeftY(), Constants.Driver.kJoystickDeadband);
            joyY = MathUtil.applyDeadband(-m_controller.getLeftX(), Constants.Driver.kJoystickDeadband);
            joyRot = MathUtil.applyDeadband(-m_controller.getRightX(), Constants.Driver.kJoystickDeadband);
        }

        double vx;
        double vy;
        double omega;
        if (joyX != 0.0 || joyY != 0.0 || joyRot != 0.0) {
            vx = joyX * Constants.Driver.kTeleopMaxLinearSpeedMetersPerSec;
            vy = joyY * Constants.Driver.kTeleopMaxLinearSpeedMetersPerSec;
            omega = joyRot * Constants.Driver.kTeleopMaxAngularSpeedRadPerSec;
        } else {
            vx = ntInput.vxMetersPerSec;
            vy = ntInput.vyMetersPerSec;
            omega = ntInput.omegaRadPerSec;
        }

        m_swerveSim.drive(vx, vy, omega, m_fieldRelative, Constants.Simulation.kUpdatePeriodSeconds);
    }

    @Override
    public void disabledPeriodic() {
        m_swerveSim.drive(0.0, 0.0, 0.0, m_fieldRelative, Constants.Simulation.kUpdatePeriodSeconds);
    }

    @Override
    public void close() {
        m_nt.close();
        super.close();
    }

    SwerveSim getSwerveSim() {
        return m_swerveSim;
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
