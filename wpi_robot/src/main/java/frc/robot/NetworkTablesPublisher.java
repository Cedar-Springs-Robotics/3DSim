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

        public DriveInput(double vxMetersPerSec, double vyMetersPerSec, double omegaRadPerSec, boolean fieldRelative) {
            this(vxMetersPerSec, vyMetersPerSec, omegaRadPerSec, fieldRelative, 0.0, 0.0, 0.0, 0.0);
        }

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

    public static final class SequencedCommand {
        public final String command;
        public final double seq;

        public SequencedCommand(String command, double seq) {
            this.command = command != null ? command : "";
            this.seq = seq;
        }
    }

    private final NetworkTableInstance m_inst;
    private final boolean m_isClientMode;
    private final String m_serverHost;
    private final String m_bindAddress;
    private final int m_nt3Port;
    private final int m_nt4Port;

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

    // Client input & control subscribers (9 existing + 11 new = 20 topics)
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

        // Core robot telemetry publishers
        m_robotXPub = simTable.getDoubleTopic("robot/x").publish(rate50Hz);
        m_robotYPub = simTable.getDoubleTopic("robot/y").publish(rate50Hz);
        m_robotHeadingPub = simTable.getDoubleTopic("robot/heading").publish(rate50Hz);
        m_robotVxPub = simTable.getDoubleTopic("robot/vx").publish(rate50Hz);
        m_robotVyPub = simTable.getDoubleTopic("robot/vy").publish(rate50Hz);
        m_robotOmegaPub = simTable.getDoubleTopic("robot/omega").publish(rate50Hz);
        m_robotFieldRelativePub = simTable.getBooleanTopic("robot/fieldRelative").publish(rate50Hz);
        m_robotModePub = simTable.getStringTopic("robot/mode").publish(rate50Hz);
        m_robotHeartbeatPub = simTable.getDoubleTopic("robot/heartbeat").publish(rate50Hz, sendAll);

        // Multi-drive publishers
        m_robotDriveModePub = simTable.getStringTopic("robot/driveMode").publish(rate50Hz);
        m_robotSpeedProfilePub = simTable.getStringTopic("robot/speedProfile").publish(rate50Hz);

        // Swerve module publishers (0=FL, 1=FR, 2=BL, 3=BR)
        for (int i = 0; i < 4; i++) {
            m_moduleAnglePubs[i] = simTable.getDoubleTopic("modules/" + i + "/angle").publish(rate50Hz);
            m_moduleSpeedPubs[i] = simTable.getDoubleTopic("modules/" + i + "/speed").publish(rate50Hz);
        }

        // Match publishers
        m_matchPhasePub = simTable.getStringTopic("match/phase").publish(rate50Hz);
        m_matchTimeRemainingPub = simTable.getDoubleTopic("match/timeRemaining").publish(rate50Hz);
        m_matchAutonSelectedPub = simTable.getStringTopic("match/autonSelected").publish(rate50Hz);
        m_matchAutonStepPub = simTable.getStringTopic("match/autonStep").publish(rate50Hz);

        // Scoring publishers
        m_scoringHasGamePiecePub = simTable.getBooleanTopic("scoring/hasGamePiece").publish(rate50Hz);
        m_scoringTotalScorePub = simTable.getDoubleTopic("scoring/totalScore").publish(rate50Hz);
        m_scoringAutoScorePub = simTable.getDoubleTopic("scoring/autoScore").publish(rate50Hz);
        m_scoringTeleopScorePub = simTable.getDoubleTopic("scoring/teleopScore").publish(rate50Hz);
        m_scoringSpeakerCountPub = simTable.getDoubleTopic("scoring/speakerCount").publish(rate50Hz);
        m_scoringAmpCountPub = simTable.getDoubleTopic("scoring/ampCount").publish(rate50Hz);
        m_scoringLeaveBonusPub = simTable.getBooleanTopic("scoring/leaveBonus").publish(rate50Hz);
        m_scoringLastEventPub = simTable.getStringTopic("scoring/lastEvent").publish(rate50Hz, sendAll);
        m_scoringLastEventSeqPub = simTable.getDoubleTopic("scoring/lastEventSeq").publish(rate50Hz, sendAll);

        // Client drive input subscribers
        m_inputVxSub = simTable.getDoubleTopic("input/vx").subscribe(0.0, rate50Hz);
        m_inputVySub = simTable.getDoubleTopic("input/vy").subscribe(0.0, rate50Hz);
        m_inputOmegaSub = simTable.getDoubleTopic("input/omega").subscribe(0.0, rate50Hz);
        m_inputFieldRelativeSub = simTable.getBooleanTopic("input/fieldRelative").subscribe(true, rate50Hz);
        m_inputLeftTrackSub = simTable.getDoubleTopic("input/leftTrack").subscribe(0.0, rate50Hz);
        m_inputRightTrackSub = simTable.getDoubleTopic("input/rightTrack").subscribe(0.0, rate50Hz);
        m_inputThrottleSub = simTable.getDoubleTopic("input/throttle").subscribe(0.0, rate50Hz);
        m_inputTurnSub = simTable.getDoubleTopic("input/turn").subscribe(0.0, rate50Hz);

        // Client control subscribers
        m_controlResetSub = simTable.getDoubleTopic("control/reset").subscribe(0.0, rate50Hz);
        m_controlResetXSub = simTable.getDoubleTopic("control/resetX")
            .subscribe(Constants.Field.kDefaultStartX, rate50Hz);
        m_controlResetYSub = simTable.getDoubleTopic("control/resetY")
            .subscribe(Constants.Field.kDefaultStartY, rate50Hz);
        m_controlResetHeadingSub = simTable.getDoubleTopic("control/resetHeading")
            .subscribe(Constants.Field.kDefaultStartHeadingDeg, rate50Hz);
        m_controlModeSub = simTable.getStringTopic("control/mode")
            .subscribe(Constants.Simulation.kModeVisual, rate50Hz);
        m_controlDriveModeSub = simTable.getStringTopic("control/driveMode")
            .subscribe(DriveMode.SWERVE_FIELD.getWireName(), rate50Hz);
        m_controlSpeedProfileSub = simTable.getStringTopic("control/speedProfile")
            .subscribe(SpeedProfile.STANDARD.getWireName(), rate50Hz);

        // Auton, Match & Scoring command subscribers
        m_autonSelectedSub = simTable.getStringTopic("auton/selected")
            .subscribe(AutonEngine.kRoutineTwoPieceCenter, rate50Hz);
        m_matchCommandSub = simTable.getStringTopic("match/command").subscribe("", rate50Hz);
        m_matchCommandSeqSub = simTable.getDoubleTopic("match/commandSeq").subscribe(0.0, rate50Hz);
        m_scoringCommandSub = simTable.getStringTopic("scoring/command").subscribe("", rate50Hz);
        m_scoringCommandSeqSub = simTable.getDoubleTopic("scoring/commandSeq").subscribe(0.0, rate50Hz);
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
     * Backward-compatible 8-argument publishAll overload.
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
        m_robotVxPub.set(vxMetersPerSec);
        m_robotVyPub.set(vyMetersPerSec);
        m_robotOmegaPub.set(Units.radiansToDegrees(omegaRadPerSec));
        m_robotFieldRelativePub.set(fieldRelative);
        m_robotModePub.set(mode);
        m_robotHeartbeatPub.set(heartbeatSeconds);
        m_robotDriveModePub.set(driveMode.getWireName());
        m_robotSpeedProfilePub.set(speedProfile.getWireName());
        publishModules(moduleStates);

        m_matchPhasePub.set(matchEngine.getPhaseWireName());
        m_matchTimeRemainingPub.set(matchEngine.getTimeRemainingSeconds());
        m_matchAutonSelectedPub.set(autonEngine.getSelectedRoutineId());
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
        double leftTrack = m_inputLeftTrackSub.getTopic().exists() ? sanitizeFinite(m_inputLeftTrackSub.get(0.0)) : 0.0;
        double rightTrack = m_inputRightTrackSub.getTopic().exists()
            ? sanitizeFinite(m_inputRightTrackSub.get(0.0))
            : 0.0;
        double throttle = m_inputThrottleSub.getTopic().exists() ? sanitizeFinite(m_inputThrottleSub.get(0.0)) : 0.0;
        double turn = m_inputTurnSub.getTopic().exists() ? sanitizeFinite(m_inputTurnSub.get(0.0)) : 0.0;
        return new DriveInput(vx, vy, omega, fieldRelative, leftTrack, rightTrack, throttle, turn);
    }

    /**
     * Returns the value of /sim/input/fieldRelative if a client has published it, else null.
     */
    public Boolean readInputFieldRelativeIfExists() {
        if (!m_inputFieldRelativeSub.getTopic().exists()) {
            return null;
        }
        return m_inputFieldRelativeSub.get(true);
    }

    /**
     * Returns the raw string on /sim/control/driveMode if a client has published it, else null.
     */
    public String readDriveModeRawIfExists() {
        if (!m_controlDriveModeSub.getTopic().exists()) {
            return null;
        }
        return m_controlDriveModeSub.get("");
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
     * Reads the current /sim/match/command and monotonic /sim/match/commandSeq.
     */
    public SequencedCommand readMatchCommand() {
        double seq = m_matchCommandSeqSub.getTopic().exists() ? sanitizeFinite(m_matchCommandSeqSub.get(0.0)) : 0.0;
        String cmd = m_matchCommandSub.getTopic().exists() ? m_matchCommandSub.get("") : "";
        return new SequencedCommand(cmd, seq);
    }

    /**
     * Reads the current /sim/scoring/command and monotonic /sim/scoring/commandSeq.
     */
    public SequencedCommand readScoringCommand() {
        double seq = m_scoringCommandSeqSub.getTopic().exists()
            ? sanitizeFinite(m_scoringCommandSeqSub.get(0.0))
            : 0.0;
        String cmd = m_scoringCommandSub.getTopic().exists() ? m_scoringCommandSub.get("") : "";
        return new SequencedCommand(cmd, seq);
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
        m_robotDriveModePub.close();
        m_robotSpeedProfilePub.close();
        for (int i = 0; i < 4; i++) {
            m_moduleAnglePubs[i].close();
            m_moduleSpeedPubs[i].close();
        }
        m_matchPhasePub.close();
        m_matchTimeRemainingPub.close();
        m_matchAutonSelectedPub.close();
        m_matchAutonStepPub.close();
        m_scoringHasGamePiecePub.close();
        m_scoringTotalScorePub.close();
        m_scoringAutoScorePub.close();
        m_scoringTeleopScorePub.close();
        m_scoringSpeakerCountPub.close();
        m_scoringAmpCountPub.close();
        m_scoringLeaveBonusPub.close();
        m_scoringLastEventPub.close();
        m_scoringLastEventSeqPub.close();

        m_inputVxSub.close();
        m_inputVySub.close();
        m_inputOmegaSub.close();
        m_inputFieldRelativeSub.close();
        m_inputLeftTrackSub.close();
        m_inputRightTrackSub.close();
        m_inputThrottleSub.close();
        m_inputTurnSub.close();
        m_controlResetSub.close();
        m_controlResetXSub.close();
        m_controlResetYSub.close();
        m_controlResetHeadingSub.close();
        m_controlModeSub.close();
        m_controlDriveModeSub.close();
        m_controlSpeedProfileSub.close();
        m_autonSelectedSub.close();
        m_matchCommandSub.close();
        m_matchCommandSeqSub.close();
        m_scoringCommandSub.close();
        m_scoringCommandSeqSub.close();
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
