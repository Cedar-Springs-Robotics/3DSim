package frc.robot;

import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.kinematics.SwerveModuleState;
import edu.wpi.first.math.util.Units;
import edu.wpi.first.networktables.BooleanPublisher;
import edu.wpi.first.networktables.BooleanSubscriber;
import edu.wpi.first.networktables.DoublePublisher;
import edu.wpi.first.networktables.DoubleSubscriber;
import edu.wpi.first.networktables.NetworkTable;
import edu.wpi.first.networktables.NetworkTableInstance;
import edu.wpi.first.networktables.PubSubOption;
import edu.wpi.first.networktables.StringPublisher;
import edu.wpi.first.networktables.StringSubscriber;

/**
 * NT4 v4.1 WebSocket server/client bridge implementing the locked /sim/ contract.
 *
 * <p>Published at 50 Hz:
 * <ul>
 *   <li>/sim/robot/x, y, heading (deg CCW+), vx, vy, omega (deg/s), fieldRelative, mode, heartbeat</li>
 *   <li>/sim/modules/0..3/angle (deg CCW+), speed (m/s)</li>
 * </ul>
 *
 * <p>Subscribed from web_sim / unity_sim / test clients:
 * <ul>
 *   <li>/sim/input/vx, vy, omega (rad/s), fieldRelative</li>
 *   <li>/sim/control/reset, resetX, resetY, resetHeading (deg), mode</li>
 * </ul>
 */
public class NetworkTablesPublisher implements AutoCloseable {
    public static final class DriveInput {
        public final double vxMetersPerSec;
        public final double vyMetersPerSec;
        public final double omegaRadPerSec;
        public final boolean fieldRelative;

        public DriveInput(double vxMetersPerSec, double vyMetersPerSec, double omegaRadPerSec, boolean fieldRelative) {
            this.vxMetersPerSec = vxMetersPerSec;
            this.vyMetersPerSec = vyMetersPerSec;
            this.omegaRadPerSec = omegaRadPerSec;
            this.fieldRelative = fieldRelative;
        }
    }

    public static final class ResetCommand {
        public final double counter;
        public final double xMeters;
        public final double yMeters;
        public final double headingDeg;

        public ResetCommand(double counter, double xMeters, double yMeters, double headingDeg) {
            this.counter = counter;
            this.xMeters = xMeters;
            this.yMeters = yMeters;
            this.headingDeg = headingDeg;
        }
    }

    private final NetworkTableInstance m_inst;
    private final boolean m_isClientMode;
    private final String m_serverHost;
    private final String m_bindAddress;
    private final int m_nt3Port;
    private final int m_nt4Port;

    // 50 Hz telemetry publishers
    private final DoublePublisher m_robotXPub;
    private final DoublePublisher m_robotYPub;
    private final DoublePublisher m_robotHeadingPub;
    private final DoublePublisher m_robotVxPub;
    private final DoublePublisher m_robotVyPub;
    private final DoublePublisher m_robotOmegaPub;
    private final BooleanPublisher m_robotFieldRelativePub;
    private final StringPublisher m_robotModePub;
    private final DoublePublisher m_robotHeartbeatPub;
    private final DoublePublisher[] m_moduleAnglePubs = new DoublePublisher[4];
    private final DoublePublisher[] m_moduleSpeedPubs = new DoublePublisher[4];

    // Client input & control subscribers
    private final DoubleSubscriber m_inputVxSub;
    private final DoubleSubscriber m_inputVySub;
    private final DoubleSubscriber m_inputOmegaSub;
    private final BooleanSubscriber m_inputFieldRelativeSub;
    private final DoubleSubscriber m_controlResetSub;
    private final DoubleSubscriber m_controlResetXSub;
    private final DoubleSubscriber m_controlResetYSub;
    private final DoubleSubscriber m_controlResetHeadingSub;
    private final StringSubscriber m_controlModeSub;

    /**
     * Creates a publisher using the default NetworkTableInstance configured from environment variables:
     * NT_SERVER_HOST (optional client mode), NT_BIND_ADDRESS, NT3_PORT, NT4_PORT, NT_PERSIST_FILE.
     */
    public NetworkTablesPublisher() {
        this(
            NetworkTableInstance.getDefault(),
            System.getenv("NT_SERVER_HOST"),
            getEnvOrDefault("NT_BIND_ADDRESS", Constants.Simulation.kDefaultBindAddress),
            getEnvIntOrDefault("NT3_PORT", Constants.Simulation.kDefaultNt3Port),
            getEnvIntOrDefault("NT4_PORT", Constants.Simulation.kDefaultNt4Port),
            getEnvOrDefault("NT_PERSIST_FILE", Constants.Simulation.kDefaultPersistFile),
            true
        );
    }

    /**
     * Creates a publisher bound to a specific NetworkTableInstance (ideal for isolated tests).
     */
    public NetworkTablesPublisher(
        NetworkTableInstance inst,
        String serverHost,
        String bindAddress,
        int nt3Port,
        int nt4Port,
        String persistFile,
        boolean configureTransport
    ) {
        m_inst = inst;
        m_serverHost = serverHost != null ? serverHost.trim() : "";
        m_isClientMode = !m_serverHost.isEmpty();
        m_bindAddress = bindAddress != null ? bindAddress.trim() : "";
        m_nt3Port = nt3Port;
        m_nt4Port = nt4Port;

        if (configureTransport) {
            m_inst.stopServer();
            m_inst.stopClient();
            if (m_isClientMode) {
                m_inst.setServer(m_serverHost, m_nt4Port);
                m_inst.startClient4("wpi_robot");
            } else {
                m_inst.startServer(
                    persistFile != null ? persistFile : "",
                    m_bindAddress,
                    m_nt3Port,
                    m_nt4Port
                );
            }
        }

        NetworkTable simTable = m_inst.getTable(Constants.Simulation.kSimTableName);
        PubSubOption rate50Hz = PubSubOption.periodic(Constants.Simulation.kUpdatePeriodSeconds);
        PubSubOption sendAll = PubSubOption.sendAll(true);

        // Robot telemetry publishers
        m_robotXPub = simTable.getDoubleTopic("robot/x").publish(rate50Hz);
        m_robotYPub = simTable.getDoubleTopic("robot/y").publish(rate50Hz);
        m_robotHeadingPub = simTable.getDoubleTopic("robot/heading").publish(rate50Hz);
        m_robotVxPub = simTable.getDoubleTopic("robot/vx").publish(rate50Hz);
        m_robotVyPub = simTable.getDoubleTopic("robot/vy").publish(rate50Hz);
        m_robotOmegaPub = simTable.getDoubleTopic("robot/omega").publish(rate50Hz);
        m_robotFieldRelativePub = simTable.getBooleanTopic("robot/fieldRelative").publish(rate50Hz);
        m_robotModePub = simTable.getStringTopic("robot/mode").publish(rate50Hz);
        m_robotHeartbeatPub = simTable.getDoubleTopic("robot/heartbeat").publish(rate50Hz, sendAll);

        // Swerve module publishers (0=FL, 1=FR, 2=BL, 3=BR)
        for (int i = 0; i < 4; i++) {
            m_moduleAnglePubs[i] = simTable.getDoubleTopic("modules/" + i + "/angle").publish(rate50Hz);
            m_moduleSpeedPubs[i] = simTable.getDoubleTopic("modules/" + i + "/speed").publish(rate50Hz);
        }

        // Client input & control subscribers
        m_inputVxSub = simTable.getDoubleTopic("input/vx").subscribe(0.0, rate50Hz);
        m_inputVySub = simTable.getDoubleTopic("input/vy").subscribe(0.0, rate50Hz);
        m_inputOmegaSub = simTable.getDoubleTopic("input/omega").subscribe(0.0, rate50Hz);
        m_inputFieldRelativeSub = simTable.getBooleanTopic("input/fieldRelative").subscribe(true, rate50Hz);

        m_controlResetSub = simTable.getDoubleTopic("control/reset").subscribe(0.0, rate50Hz);
        m_controlResetXSub = simTable.getDoubleTopic("control/resetX")
            .subscribe(Constants.Field.kDefaultStartX, rate50Hz);
        m_controlResetYSub = simTable.getDoubleTopic("control/resetY")
            .subscribe(Constants.Field.kDefaultStartY, rate50Hz);
        m_controlResetHeadingSub = simTable.getDoubleTopic("control/resetHeading")
            .subscribe(Constants.Field.kDefaultStartHeadingDeg, rate50Hz);
        m_controlModeSub = simTable.getStringTopic("control/mode")
            .subscribe(Constants.Simulation.kModeVisual, rate50Hz);
    }

    public boolean isClientMode() {
        return m_isClientMode;
    }

    public String getServerHost() {
        return m_serverHost;
    }

    public String getBindAddress() {
        return m_bindAddress;
    }

    public int getNt3Port() {
        return m_nt3Port;
    }

    public int getNt4Port() {
        return m_nt4Port;
    }

    /**
     * Publishes full robot state and all 4 swerve modules, then flushes immediately for 50 Hz delivery.
     */
    public void publishAll(
        Pose2d pose,
        double vxMetersPerSec,
        double vyMetersPerSec,
        double omegaRadPerSec,
        boolean fieldRelative,
        String mode,
        double heartbeatSeconds,
        SwerveModuleState[] moduleStates
    ) {
        publishPose(pose);
        m_robotVxPub.set(vxMetersPerSec);
        m_robotVyPub.set(vyMetersPerSec);
        m_robotOmegaPub.set(Units.radiansToDegrees(omegaRadPerSec));
        m_robotFieldRelativePub.set(fieldRelative);
        m_robotModePub.set(mode);
        m_robotHeartbeatPub.set(heartbeatSeconds);
        publishModules(moduleStates);
        m_inst.flush();
    }

    public void publishPose(Pose2d pose) {
        m_robotXPub.set(pose.getX());
        m_robotYPub.set(pose.getY());
        m_robotHeadingPub.set(Units.radiansToDegrees(pose.getRotation().getRadians()));
    }

    public void publishModules(SwerveModuleState[] states) {
        int count = Math.min(states.length, 4);
        for (int i = 0; i < count; i++) {
            m_moduleAnglePubs[i].set(Units.radiansToDegrees(states[i].angle.getRadians()));
            m_moduleSpeedPubs[i].set(states[i].speedMetersPerSecond);
        }
    }

    /**
     * Reads drive inputs published by external clients under /sim/input/*.
     * Returns zero velocities if a velocity topic does not currently exist (e.g. client disconnected).
     */
    public DriveInput readDriveInput() {
        double vx = m_inputVxSub.getTopic().exists() ? sanitizeFinite(m_inputVxSub.get(0.0)) : 0.0;
        double vy = m_inputVySub.getTopic().exists() ? sanitizeFinite(m_inputVySub.get(0.0)) : 0.0;
        double omega = m_inputOmegaSub.getTopic().exists() ? sanitizeFinite(m_inputOmegaSub.get(0.0)) : 0.0;
        boolean fieldRelative = m_inputFieldRelativeSub.get(true);
        return new DriveInput(vx, vy, omega, fieldRelative);
    }

    /**
     * Reads the current reset counter and target pose under /sim/control/reset*.
     */
    public ResetCommand readResetCommand() {
        double counter = sanitizeFinite(m_controlResetSub.get(0.0));
        double resetX = m_controlResetXSub.getTopic().exists()
            ? sanitizeFinite(m_controlResetXSub.get(Constants.Field.kDefaultStartX))
            : Constants.Field.kDefaultStartX;
        double resetY = m_controlResetYSub.getTopic().exists()
            ? sanitizeFinite(m_controlResetYSub.get(Constants.Field.kDefaultStartY))
            : Constants.Field.kDefaultStartY;
        double resetHeading = m_controlResetHeadingSub.getTopic().exists()
            ? sanitizeFinite(m_controlResetHeadingSub.get(Constants.Field.kDefaultStartHeadingDeg))
            : Constants.Field.kDefaultStartHeadingDeg;
        return new ResetCommand(counter, resetX, resetY, resetHeading);
    }

    /**
     * Reads /sim/control/mode and validates it against "visual" or "physics".
     */
    public String readMode(String currentMode) {
        String requested = m_controlModeSub.get(currentMode);
        if (Constants.Simulation.kModeVisual.equalsIgnoreCase(requested)) {
            return Constants.Simulation.kModeVisual;
        }
        if (Constants.Simulation.kModePhysics.equalsIgnoreCase(requested)) {
            return Constants.Simulation.kModePhysics;
        }
        return currentMode;
    }

    @Override
    public void close() {
        m_robotXPub.close();
        m_robotYPub.close();
        m_robotHeadingPub.close();
        m_robotVxPub.close();
        m_robotVyPub.close();
        m_robotOmegaPub.close();
        m_robotFieldRelativePub.close();
        m_robotModePub.close();
        m_robotHeartbeatPub.close();
        for (int i = 0; i < 4; i++) {
            m_moduleAnglePubs[i].close();
            m_moduleSpeedPubs[i].close();
        }
        m_inputVxSub.close();
        m_inputVySub.close();
        m_inputOmegaSub.close();
        m_inputFieldRelativeSub.close();
        m_controlResetSub.close();
        m_controlResetXSub.close();
        m_controlResetYSub.close();
        m_controlResetHeadingSub.close();
        m_controlModeSub.close();
    }

    private static double sanitizeFinite(double value) {
        return Double.isFinite(value) ? value : 0.0;
    }

    private static String getEnvOrDefault(String key, String defaultVal) {
        String val = System.getenv(key);
        return val != null ? val : defaultVal;
    }

    private static int getEnvIntOrDefault(String key, int defaultVal) {
        String val = System.getenv(key);
        if (val == null || val.isBlank()) {
            return defaultVal;
        }
        try {
            return Integer.parseInt(val.trim());
        } catch (NumberFormatException ex) {
            return defaultVal;
        }
    }
}
