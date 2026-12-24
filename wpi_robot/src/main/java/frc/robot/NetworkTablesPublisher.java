package frc.robot;

import edu.wpi.first.math.MathUtil;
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
import edu.wpi.first.networktables.TimestampedBoolean;
import edu.wpi.first.networktables.TimestampedString;
import java.util.ArrayList;
import java.util.List;

/**
 * NT4 v4.1 WebSocket server/client bridge implementing the locked /sim/ contract.
 *
 * <p>Published at 50 Hz (32 topics = 17 core + 15 multi-drive/match/scoring):
 * <ul>
 *   <li>/sim/robot/x, y, heading (deg CCW+), vx, vy, omega (deg/s), fieldRelative, mode, heartbeat,
 *       driveMode, speedProfile</li>
 *   <li>/sim/modules/0..3/angle (deg CCW+), speed (m/s)</li>
 *   <li>/sim/match/phase, timeRemaining, autonSelected, autonStep</li>
 *   <li>/sim/scoring/hasGamePiece, totalScore, autoScore, teleopScore, speakerCount, ampCount,
 *       leaveBonus, lastEvent, lastEventSeq</li>
 * </ul>
 *
 * <p>Subscribed from web_sim / unity_sim / test clients (20 topics):
 * <ul>
 *   <li>/sim/input/vx, vy, omega (rad/s), fieldRelative, leftTrack, rightTrack, throttle, turn</li>
 *   <li>/sim/control/reset, resetX, resetY, resetHeading (deg), mode, driveMode, speedProfile</li>
 *   <li>/sim/auton/selected</li>
 *   <li>/sim/match/command, commandSeq</li>
 *   <li>/sim/scoring/command, commandSeq</li>
 * </ul>
 */
public class NetworkTablesPublisher implements AutoCloseable {
    public static final class DriveInput {
        public final double vxMetersPerSec;
        public final double vyMetersPerSec;
        public final double omegaRadPerSec;
        public final boolean fieldRelative;
        public final double leftTrack;
        public final double rightTrack;
        public final double throttle;
        public final double turn;

        public DriveInput(
            double vxMetersPerSec,
            double vyMetersPerSec,
            double omegaRadPerSec,
            boolean fieldRelative,
            double leftTrack,
            double rightTrack,
            double throttle,
            double turn
        ) {
            this.vxMetersPerSec = vxMetersPerSec;
            this.vyMetersPerSec = vyMetersPerSec;
            this.omegaRadPerSec = omegaRadPerSec;
            this.fieldRelative = fieldRelative;
            this.leftTrack = leftTrack;
            this.rightTrack = rightTrack;
            this.throttle = throttle;
            this.turn = turn;
        }
    }

    public static final class ResetCommand {
        public final boolean exists;
        public final double counter;
        public final double xMeters;
        public final double yMeters;
        public final double headingDeg;

        public ResetCommand(boolean exists, double counter, double xMeters, double yMeters, double headingDeg) {
            this.exists = exists;
            this.counter = counter;
            this.xMeters = xMeters;
            this.yMeters = yMeters;
            this.headingDeg = headingDeg;
        }
    }

    public static final class SequencedCommand {
        public final boolean exists;
        public final String command;
        public final double seq;

        public SequencedCommand(boolean exists, String command, double seq) {
            this.exists = exists;
            this.command = command != null ? command : "";
            this.seq = seq;
        }
    }

    private final NetworkTableInstance m_inst;
    private final boolean m_configureTransport;
    private final boolean m_isClientMode;
    private final String m_serverHost;
    private final String m_bindAddress;
    private final int m_nt3Port;
    private final int m_nt4Port;
    private final List<AutoCloseable> m_handles = new ArrayList<>();

    // 50 Hz core robot & module telemetry publishers (17 topics)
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

    // 50 Hz multi-drive, match & scoring telemetry publishers (15 topics)
    private final StringPublisher m_robotDriveModePub;
    private final StringPublisher m_robotSpeedProfilePub;
    private final StringPublisher m_matchPhasePub;
    private final DoublePublisher m_matchTimeRemainingPub;
    private final StringPublisher m_matchAutonSelectedPub;
    private final StringPublisher m_matchAutonStepPub;
    private final BooleanPublisher m_scoringHasGamePiecePub;
    private final DoublePublisher m_scoringTotalScorePub;
    private final DoublePublisher m_scoringAutoScorePub;
    private final DoublePublisher m_scoringTeleopScorePub;
    private final DoublePublisher m_scoringSpeakerCountPub;
    private final DoublePublisher m_scoringAmpCountPub;
    private final BooleanPublisher m_scoringLeaveBonusPub;
    private final StringPublisher m_scoringLastEventPub;
    private final DoublePublisher m_scoringLastEventSeqPub;

    // Client input & control subscribers (20 topics)
    private final DoubleSubscriber m_inputVxSub;
    private final DoubleSubscriber m_inputVySub;
    private final DoubleSubscriber m_inputOmegaSub;
    private final BooleanSubscriber m_inputFieldRelativeSub;
    private final DoubleSubscriber m_inputLeftTrackSub;
    private final DoubleSubscriber m_inputRightTrackSub;
    private final DoubleSubscriber m_inputThrottleSub;
    private final DoubleSubscriber m_inputTurnSub;

    private final DoubleSubscriber m_controlResetSub;
    private final DoubleSubscriber m_controlResetXSub;
    private final DoubleSubscriber m_controlResetYSub;
    private final DoubleSubscriber m_controlResetHeadingSub;
    private final StringSubscriber m_controlModeSub;
    private final StringSubscriber m_controlDriveModeSub;
    private final StringSubscriber m_controlSpeedProfileSub;

    private final StringSubscriber m_autonSelectedSub;
    private final StringSubscriber m_matchCommandSub;
    private final DoubleSubscriber m_matchCommandSeqSub;
    private final StringSubscriber m_scoringCommandSub;
    private final DoubleSubscriber m_scoringCommandSeqSub;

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
        validatePorts(nt3Port, nt4Port);

        m_inst = inst;
        m_configureTransport = configureTransport;
        m_serverHost = serverHost != null ? serverHost.trim() : "";
        m_isClientMode = !m_serverHost.isEmpty();
        m_bindAddress = bindAddress != null ? bindAddress.trim() : "";
        m_nt3Port = nt3Port;
        m_nt4Port = nt4Port;

        if (m_configureTransport) {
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
        PubSubOption keepDuplicates = PubSubOption.keepDuplicates(true);
        PubSubOption sendAll = PubSubOption.sendAll(true);

        // Core robot telemetry publishers
        m_robotXPub = track(simTable.getDoubleTopic("robot/x").publish());
        m_robotYPub = track(simTable.getDoubleTopic("robot/y").publish());
        m_robotHeadingPub = track(simTable.getDoubleTopic("robot/heading").publish());
        m_robotVxPub = track(simTable.getDoubleTopic("robot/vx").publish());
        m_robotVyPub = track(simTable.getDoubleTopic("robot/vy").publish());
        m_robotOmegaPub = track(simTable.getDoubleTopic("robot/omega").publish());
        m_robotFieldRelativePub = track(simTable.getBooleanTopic("robot/fieldRelative").publish());
        m_robotModePub = track(simTable.getStringTopic("robot/mode").publish());
        m_robotHeartbeatPub = track(simTable.getDoubleTopic("robot/heartbeat").publish());

        // Multi-drive publishers
        m_robotDriveModePub = track(simTable.getStringTopic("robot/driveMode").publish());
        m_robotSpeedProfilePub = track(simTable.getStringTopic("robot/speedProfile").publish());

        // Swerve module publishers (0=FL, 1=FR, 2=BL, 3=BR)
        for (int i = 0; i < 4; i++) {
            m_moduleAnglePubs[i] = track(simTable.getDoubleTopic("modules/" + i + "/angle").publish());
            m_moduleSpeedPubs[i] = track(simTable.getDoubleTopic("modules/" + i + "/speed").publish());
        }

        // Match publishers
        m_matchPhasePub = track(simTable.getStringTopic("match/phase").publish());
        m_matchTimeRemainingPub = track(simTable.getDoubleTopic("match/timeRemaining").publish());
        m_matchAutonSelectedPub = track(simTable.getStringTopic("match/autonSelected").publish());
        m_matchAutonStepPub = track(simTable.getStringTopic("match/autonStep").publish());

        // Scoring publishers
        m_scoringHasGamePiecePub = track(simTable.getBooleanTopic("scoring/hasGamePiece").publish());
        m_scoringTotalScorePub = track(simTable.getDoubleTopic("scoring/totalScore").publish());
        m_scoringAutoScorePub = track(simTable.getDoubleTopic("scoring/autoScore").publish());
        m_scoringTeleopScorePub = track(simTable.getDoubleTopic("scoring/teleopScore").publish());
        m_scoringSpeakerCountPub = track(simTable.getDoubleTopic("scoring/speakerCount").publish());
        m_scoringAmpCountPub = track(simTable.getDoubleTopic("scoring/ampCount").publish());
        m_scoringLeaveBonusPub = track(simTable.getBooleanTopic("scoring/leaveBonus").publish());
        m_scoringLastEventPub = track(simTable.getStringTopic("scoring/lastEvent").publish());
        m_scoringLastEventSeqPub = track(simTable.getDoubleTopic("scoring/lastEventSeq").publish());

        // Client drive input subscribers
        m_inputVxSub = track(simTable.getDoubleTopic("input/vx").subscribe(0.0, rate50Hz));
        m_inputVySub = track(simTable.getDoubleTopic("input/vy").subscribe(0.0, rate50Hz));
        m_inputOmegaSub = track(simTable.getDoubleTopic("input/omega").subscribe(0.0, rate50Hz));
        m_inputFieldRelativeSub = track(
            simTable.getBooleanTopic("input/fieldRelative").subscribe(false, rate50Hz, keepDuplicates, sendAll)
        );
        m_inputLeftTrackSub = track(simTable.getDoubleTopic("input/leftTrack").subscribe(0.0, rate50Hz));
        m_inputRightTrackSub = track(simTable.getDoubleTopic("input/rightTrack").subscribe(0.0, rate50Hz));
        m_inputThrottleSub = track(simTable.getDoubleTopic("input/throttle").subscribe(0.0, rate50Hz));
        m_inputTurnSub = track(simTable.getDoubleTopic("input/turn").subscribe(0.0, rate50Hz));

        // Client control subscribers
        m_controlResetSub = track(simTable.getDoubleTopic("control/reset").subscribe(0.0, rate50Hz));
        m_controlResetXSub = track(
            simTable.getDoubleTopic("control/resetX").subscribe(Constants.Field.kDefaultStartX, rate50Hz)
        );
        m_controlResetYSub = track(
            simTable.getDoubleTopic("control/resetY").subscribe(Constants.Field.kDefaultStartY, rate50Hz)
        );
        m_controlResetHeadingSub = track(
            simTable.getDoubleTopic("control/resetHeading")
                .subscribe(Constants.Field.kDefaultStartHeadingDeg, rate50Hz)
        );
        m_controlModeSub = track(
            simTable.getStringTopic("control/mode").subscribe(Constants.Simulation.kModePhysics, rate50Hz)
        );
        m_controlDriveModeSub = track(
            simTable.getStringTopic("control/driveMode")
                .subscribe(DriveMode.SWERVE_ROBOT.getWireName(), rate50Hz, keepDuplicates, sendAll)
        );
        m_controlSpeedProfileSub = track(
            simTable.getStringTopic("control/speedProfile")
                .subscribe(SpeedProfile.STANDARD.getWireName(), rate50Hz)
        );

        // Auton, Match & Scoring command subscribers
        m_autonSelectedSub = track(
            simTable.getStringTopic("auton/selected").subscribe(AutonEngine.kRoutineTwoPieceCenter, rate50Hz)
        );
        m_matchCommandSub = track(simTable.getStringTopic("match/command").subscribe("", rate50Hz));
        m_matchCommandSeqSub = track(simTable.getDoubleTopic("match/commandSeq").subscribe(0.0, rate50Hz));
        m_scoringCommandSub = track(simTable.getStringTopic("scoring/command").subscribe("", rate50Hz));
        m_scoringCommandSeqSub = track(simTable.getDoubleTopic("scoring/commandSeq").subscribe(0.0, rate50Hz));
    }

    private <T extends AutoCloseable> T track(T handle) {
        m_handles.add(handle);
        return handle;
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
     * Publishes full 50 Hz robot telemetry, swerve modules, multi-drive config, match state,
     * and scoring telemetry, then flushes immediately.
     */
    public void publishAll(
        Pose2d pose,
        double vxMetersPerSec,
        double vyMetersPerSec,
        double omegaRadPerSec,
        boolean fieldRelative,
        String mode,
        double heartbeatSeconds,
        SwerveModuleState[] moduleStates,
        DriveMode driveMode,
        SpeedProfile speedProfile,
        MatchScoringEngine matchEngine,
        AutonEngine autonEngine
    ) {
        publishPose(pose);
        m_robotVxPub.set(sanitizeFinite(vxMetersPerSec, 0.0));
        m_robotVyPub.set(sanitizeFinite(vyMetersPerSec, 0.0));
        m_robotOmegaPub.set(Units.radiansToDegrees(sanitizeFinite(omegaRadPerSec, 0.0)));
        m_robotFieldRelativePub.set(fieldRelative);
        m_robotModePub.set(mode);
        m_robotHeartbeatPub.set(sanitizeFinite(heartbeatSeconds, 0.0));
        m_robotDriveModePub.set(driveMode.getWireName());
        m_robotSpeedProfilePub.set(speedProfile.getWireName());
        publishModules(moduleStates);

        m_matchPhasePub.set(matchEngine.getPhaseWireName());
        m_matchTimeRemainingPub.set(sanitizeFinite(matchEngine.getTimeRemainingSeconds(), 0.0));
        m_matchAutonSelectedPub.set(autonEngine.getActiveRoutineId());
        m_matchAutonStepPub.set(autonEngine.getCurrentStepLabel());

        m_scoringHasGamePiecePub.set(matchEngine.hasGamePiece());
        m_scoringTotalScorePub.set(matchEngine.getTotalScore());
        m_scoringAutoScorePub.set(matchEngine.getAutoScore());
        m_scoringTeleopScorePub.set(matchEngine.getTeleopScore());
        m_scoringSpeakerCountPub.set(matchEngine.getSpeakerCount());
        m_scoringAmpCountPub.set(matchEngine.getAmpCount());
        m_scoringLeaveBonusPub.set(matchEngine.hasLeaveBonus());
        m_scoringLastEventPub.set(matchEngine.getLastEvent());
        m_scoringLastEventSeqPub.set(matchEngine.getLastEventSeq());

        m_inst.flush();
    }

    public void publishPose(Pose2d pose) {
        m_robotXPub.set(sanitizeFinite(pose.getX(), Constants.Field.kDefaultStartX));
        m_robotYPub.set(sanitizeFinite(pose.getY(), Constants.Field.kDefaultStartY));
        m_robotHeadingPub.set(
            Units.radiansToDegrees(
                sanitizeFinite(pose.getRotation().getRadians(), Math.toRadians(Constants.Field.kDefaultStartHeadingDeg))
            )
        );
    }

    public void publishModules(SwerveModuleState[] states) {
        int count = Math.min(states.length, 4);
        for (int i = 0; i < count; i++) {
            m_moduleAnglePubs[i].set(Units.radiansToDegrees(sanitizeFinite(states[i].angle.getRadians(), 0.0)));
            m_moduleSpeedPubs[i].set(sanitizeFinite(states[i].speedMetersPerSecond, 0.0));
        }
    }

    /**
     * Reads drive inputs published by external clients under /sim/input/*.
     * Returns zero velocities if a velocity topic does not currently exist (e.g. client disconnected)
     * or contains non-finite values.
     */
    public DriveInput readDriveInput() {
        double vx = m_inputVxSub.getTopic().exists() ? sanitizeFinite(m_inputVxSub.get(0.0), 0.0) : 0.0;
        double vy = m_inputVySub.getTopic().exists() ? sanitizeFinite(m_inputVySub.get(0.0), 0.0) : 0.0;
        double omega = m_inputOmegaSub.getTopic().exists() ? sanitizeFinite(m_inputOmegaSub.get(0.0), 0.0) : 0.0;
        boolean fieldRelative = m_inputFieldRelativeSub.get(false);
        double leftTrack = m_inputLeftTrackSub.getTopic().exists()
            ? sanitizeFinite(m_inputLeftTrackSub.get(0.0), 0.0)
            : 0.0;
        double rightTrack = m_inputRightTrackSub.getTopic().exists()
            ? sanitizeFinite(m_inputRightTrackSub.get(0.0), 0.0)
            : 0.0;
        double throttle = m_inputThrottleSub.getTopic().exists()
            ? sanitizeFinite(m_inputThrottleSub.get(0.0), 0.0)
            : 0.0;
        double turn = m_inputTurnSub.getTopic().exists()
            ? sanitizeFinite(m_inputTurnSub.get(0.0), 0.0)
            : 0.0;
        return new DriveInput(vx, vy, omega, fieldRelative, leftTrack, rightTrack, throttle, turn);
    }

    /**
     * Returns all new /sim/input/fieldRelative updates since the last call (with keepDuplicates enabled).
     */
    public TimestampedBoolean[] readInputFieldRelativeQueue() {
        return m_inputFieldRelativeSub.readQueue();
    }

    /**
     * Returns all new /sim/control/driveMode updates since the last call (with keepDuplicates enabled).
     */
    public TimestampedString[] readDriveModeQueue() {
        return m_controlDriveModeSub.readQueue();
    }

    /**
     * Reads /sim/control/speedProfile and validates it against known SpeedProfile wire names.
     */
    public SpeedProfile readSpeedProfile(SpeedProfile currentProfile) {
        if (!m_controlSpeedProfileSub.getTopic().exists()) {
            return currentProfile;
        }
        return SpeedProfile.fromWireName(m_controlSpeedProfileSub.get(""), currentProfile);
    }

    /**
     * Reads /sim/auton/selected if published, else returns null.
     */
    public String readAutonSelectedIfExists() {
        if (!m_autonSelectedSub.getTopic().exists()) {
            return null;
        }
        return m_autonSelectedSub.get("");
    }

    /**
     * Reads the current /sim/match/command and /sim/match/commandSeq.
     */
    public SequencedCommand readMatchCommand() {
        boolean exists = m_matchCommandSeqSub.getTopic().exists();
        double seq = exists ? sanitizeFinite(m_matchCommandSeqSub.get(0.0), 0.0) : 0.0;
        String cmd = m_matchCommandSub.getTopic().exists() ? m_matchCommandSub.get("") : "";
        return new SequencedCommand(exists, cmd, seq);
    }

    /**
     * Reads the current /sim/scoring/command and /sim/scoring/commandSeq.
     */
    public SequencedCommand readScoringCommand() {
        boolean exists = m_scoringCommandSeqSub.getTopic().exists();
        double seq = exists ? sanitizeFinite(m_scoringCommandSeqSub.get(0.0), 0.0) : 0.0;
        String cmd = m_scoringCommandSub.getTopic().exists() ? m_scoringCommandSub.get("") : "";
        return new SequencedCommand(exists, cmd, seq);
    }

    /**
     * Reads the current reset counter and target pose under /sim/control/reset*,
     * sanitizing non-finite values to each topic's true default and clamping pose to field bounds.
     */
    public ResetCommand readResetCommand() {
        boolean exists = m_controlResetSub.getTopic().exists();
        double counter = exists ? sanitizeFinite(m_controlResetSub.get(0.0), 0.0) : 0.0;
        double rawX = m_controlResetXSub.getTopic().exists()
            ? sanitizeFinite(m_controlResetXSub.get(Constants.Field.kDefaultStartX), Constants.Field.kDefaultStartX)
            : Constants.Field.kDefaultStartX;
        double rawY = m_controlResetYSub.getTopic().exists()
            ? sanitizeFinite(m_controlResetYSub.get(Constants.Field.kDefaultStartY), Constants.Field.kDefaultStartY)
            : Constants.Field.kDefaultStartY;
        double resetX = MathUtil.clamp(rawX, 0.0, Constants.Field.kLengthMeters);
        double resetY = MathUtil.clamp(rawY, 0.0, Constants.Field.kWidthMeters);
        double resetHeading = m_controlResetHeadingSub.getTopic().exists()
            ? sanitizeFinite(
                m_controlResetHeadingSub.get(Constants.Field.kDefaultStartHeadingDeg),
                Constants.Field.kDefaultStartHeadingDeg
            )
            : Constants.Field.kDefaultStartHeadingDeg;
        return new ResetCommand(exists, counter, resetX, resetY, resetHeading);
    }

    /**
     * Reads /sim/control/mode, trims whitespace, and validates against "visual" or "physics".
     */
    public String readMode(String currentMode) {
        if (!m_controlModeSub.getTopic().exists()) {
            return currentMode;
        }
        String requested = m_controlModeSub.get(currentMode);
        if (requested == null) {
            return currentMode;
        }
        String normalized = requested.trim();
        if (Constants.Simulation.kModeVisual.equalsIgnoreCase(normalized)) {
            return Constants.Simulation.kModeVisual;
        }
        if (Constants.Simulation.kModePhysics.equalsIgnoreCase(normalized)) {
            return Constants.Simulation.kModePhysics;
        }
        return currentMode;
    }

    @Override
    public void close() {
        for (AutoCloseable handle : m_handles) {
            try {
                handle.close();
            } catch (Exception ignored) {
                // Best-effort cleanup of NT4 pub/sub handles
            }
        }
        m_handles.clear();

        if (m_configureTransport) {
            if (m_isClientMode) {
                m_inst.stopClient();
            } else {
                m_inst.stopServer();
            }
        }
    }

    static double sanitizeFinite(double value, double fallback) {
        return Double.isFinite(value) ? value : fallback;
    }

    static void validatePorts(int nt3Port, int nt4Port) {
        if (nt3Port < 0 || nt3Port > 65535) {
            throw new IllegalArgumentException("NT3_PORT out of valid range [0..65535]: " + nt3Port);
        }
        if (nt4Port < 0 || nt4Port > 65535) {
            throw new IllegalArgumentException("NT4_PORT out of valid range [0..65535]: " + nt4Port);
        }
        if (nt3Port == nt4Port && nt3Port != 0) {
            throw new IllegalArgumentException(
                "NT3_PORT and NT4_PORT must not collide on the same port (" + nt3Port + ")"
            );
        }
    }

    private static String getEnvOrDefault(String key, String defaultVal) {
        String val = System.getenv(key);
        return val != null ? val : defaultVal;
    }

    static int parsePortEnv(String key, String rawValue, int defaultVal) {
        if (rawValue == null || rawValue.isBlank()) {
            return defaultVal;
        }
        try {
            int parsed = Integer.parseInt(rawValue.trim());
            if (parsed < 0 || parsed > 65535) {
                System.err.printf(
                    "[wpi_robot] WARNING: %s='%s' is out of valid TCP port range [0..65535]; using default %d%n",
                    key,
                    rawValue,
                    defaultVal
                );
                return defaultVal;
            }
            return parsed;
        } catch (NumberFormatException ex) {
            System.err.printf(
                "[wpi_robot] WARNING: Invalid integer for %s='%s'; using default %d%n",
                key,
                rawValue,
                defaultVal
            );
            return defaultVal;
        }
    }

    private static int getEnvIntOrDefault(String key, int defaultVal) {
        return parsePortEnv(key, System.getenv(key), defaultVal);
    }
}
