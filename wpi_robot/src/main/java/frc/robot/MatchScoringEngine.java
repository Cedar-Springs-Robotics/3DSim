package frc.robot;

import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Translation2d;

/**
 * Live 50 Hz FRC Match & Scoring Engine supporting STANDBY, AUTON (15 s), TELEOP (120 s), and FINISHED
 * phases along with Leave Bonus, Speaker scoring, Amp scoring, and Note game-piece possession.
 */
public class MatchScoringEngine {
    public enum MatchPhase {
        STANDBY("STANDBY"),
        AUTON("AUTON"),
        TELEOP("TELEOP"),
        FINISHED("FINISHED");

        private final String m_wireName;

        MatchPhase(String wireName) {
            m_wireName = wireName;
        }

        public String getWireName() {
            return m_wireName;
        }
    }

    public static final double kAutonDurationSeconds = 15.0;
    public static final double kTeleopDurationSeconds = 120.0;

    public static final double kLeaveLineXMeters = 3.3;
    public static final double kRedLeaveLineXMeters = 13.16;
    public static final double kFieldMidlineXMeters = Constants.Field.kLengthMeters / 2.0;

    public static final Translation2d kBlueSpeaker = new Translation2d(0.3, 4.115);
    public static final Translation2d kRedSpeaker = new Translation2d(16.16, 4.115);
    public static final double kSpeakerMaxRangeMeters = 4.2;

    public static final Translation2d kBlueAmp = new Translation2d(2.4, 8.23);
    public static final Translation2d kRedAmp = new Translation2d(14.06, 8.23);
    public static final double kAmpMaxRangeMeters = 2.0;

    public static final int kAutoLeavePoints = 2;
    public static final int kAutoSpeakerPoints = 5;
    public static final int kTeleopSpeakerPoints = 2;
    public static final int kAutoAmpPoints = 2;
    public static final int kTeleopAmpPoints = 1;

    private MatchPhase m_phase = MatchPhase.STANDBY;
    private double m_timeRemainingSeconds = 0.0;
    private boolean m_autoTransitionToTeleop = false;
    private Double m_autonStartX = null;

    private boolean m_hasGamePiece = false;
    private int m_totalScore = 0;
    private int m_autoScore = 0;
    private int m_teleopScore = 0;
    private int m_speakerCount = 0;
    private int m_ampCount = 0;
    private boolean m_leaveBonus = false;
    private String m_lastEvent = "";
    private long m_lastEventSeq = 0L;

    /**
     * Resets scores and starts a standalone 15.0 s AUTON period that ends in FINISHED.
     */
    public void startAuton() {
        resetScores();
        m_phase = MatchPhase.AUTON;
        m_timeRemainingSeconds = kAutonDurationSeconds;
        m_autoTransitionToTeleop = false;
    }

    /**
     * Resets scores and starts a full FRC match: 15.0 s AUTON -> 120.0 s TELEOP -> FINISHED.
     */
    public void startMatch() {
        resetScores();
        m_phase = MatchPhase.AUTON;
        m_timeRemainingSeconds = kAutonDurationSeconds;
        m_autoTransitionToTeleop = true;
    }

    /**
     * Enters TELEOP (120.0 s) directly for manual scoring practice.
     */
    public void startTeleop() {
        m_phase = MatchPhase.TELEOP;
        m_timeRemainingSeconds = kTeleopDurationSeconds;
        m_autoTransitionToTeleop = false;
    }

    /**
     * Returns to STANDBY and resets match score, game piece, and timer.
     */
    public void resetToStandby() {
        resetScores();
        m_phase = MatchPhase.STANDBY;
        m_timeRemainingSeconds = 0.0;
        m_autoTransitionToTeleop = false;
    }

    private void resetScores() {
        m_hasGamePiece = false;
        m_totalScore = 0;
        m_autoScore = 0;
        m_teleopScore = 0;
        m_speakerCount = 0;
        m_ampCount = 0;
        m_leaveBonus = false;
        m_autonStartX = null;
        m_lastEvent = "";
    }

    /**
     * Records the starting X coordinate for alliance-aware Autonomous Leave Bonus evaluation.
     */
    public void setAutonStartX(double startXMeters) {
        if (Double.isFinite(startXMeters)) {
            m_autonStartX = startXMeters;
        }
    }

    /**
     * Advances the match timer by dt seconds and evaluates alliance-aware Autonomous Leave Bonus.
     *
     * @param dt timestep in seconds
     * @param robotPose current field pose of the robot
     * @return true if AUTON just ended on this tick (transitioning to TELEOP or FINISHED)
     */
    public boolean update(double dt, Pose2d robotPose) {
        if (!Double.isFinite(dt) || dt <= 0.0) {
            return false;
        }

        if (m_phase == MatchPhase.AUTON) {
            // Alliance-aware Leave Bonus:
            // Blue half (startX < 8.23 m) -> triggers at x >= 3.3 m
            // Red half (startX >= 8.23 m) -> triggers at x <= 13.16 m
            if (!m_leaveBonus && robotPose != null
                    && Double.isFinite(robotPose.getX()) && Double.isFinite(robotPose.getY())) {
                double currentX = robotPose.getX();
                if (m_autonStartX == null) {
                    m_autonStartX = currentX;
                }
                boolean crossedLeaveLine = m_autonStartX < kFieldMidlineXMeters
                    ? currentX >= kLeaveLineXMeters
                    : currentX <= kRedLeaveLineXMeters;
                if (crossedLeaveLine) {
                    m_leaveBonus = true;
                    m_autoScore += kAutoLeavePoints;
                    m_totalScore = m_autoScore + m_teleopScore;
                    recordEvent("+2 LEAVE BONUS!");
                }
            }

            m_timeRemainingSeconds = Math.max(0.0, m_timeRemainingSeconds - dt);
            if (m_timeRemainingSeconds <= 1e-6) {
                if (m_autoTransitionToTeleop) {
                    m_phase = MatchPhase.TELEOP;
                    m_timeRemainingSeconds = kTeleopDurationSeconds;
                    m_autoTransitionToTeleop = false;
                } else {
                    m_phase = MatchPhase.FINISHED;
                    m_timeRemainingSeconds = 0.0;
                }
                return true;
            }
        } else if (m_phase == MatchPhase.TELEOP) {
            m_timeRemainingSeconds = Math.max(0.0, m_timeRemainingSeconds - dt);
            if (m_timeRemainingSeconds <= 1e-6) {
                m_phase = MatchPhase.FINISHED;
                m_timeRemainingSeconds = 0.0;
            }
        }
        return false;
    }

    /**
     * Handles a scoring command string from NT4 /sim/scoring/command.
     *
     * @param command "intake" | "preload" | "shoot-speaker" | "score-amp"
     * @param robotPose current field pose of the robot
     * @return true if the command succeeded
     */
    public boolean handleScoringCommand(String command, Pose2d robotPose) {
        if (command == null || command.isBlank()) {
            return false;
        }
        switch (command.trim().toLowerCase()) {
            case "intake":
                return triggerIntake();
            case "preload":
                return triggerPreload();
            case "shoot-speaker":
                return tryShootSpeaker(robotPose);
            case "score-amp":
                return tryScoreAmp(robotPose);
            default:
                return false;
        }
    }

    public boolean triggerIntake() {
        if (m_phase == MatchPhase.FINISHED) {
            return false;
        }
        m_hasGamePiece = true;
        return true;
    }

    public boolean triggerPreload() {
        if (m_phase == MatchPhase.FINISHED) {
            return false;
        }
        m_hasGamePiece = true;
        return true;
    }

    public void setHasGamePiece(boolean hasGamePiece) {
        m_hasGamePiece = hasGamePiece;
    }

    /**
     * Attempts to shoot a carried Note into the Blue or Red Speaker.
     * Succeeds when carrying a Note, match is not FINISHED, and distance to either Speaker <= 4.2 m.
     */
    public boolean tryShootSpeaker(Pose2d robotPose) {
        if (!m_hasGamePiece || robotPose == null || m_phase == MatchPhase.FINISHED) {
            return false;
        }
        if (!Double.isFinite(robotPose.getX()) || !Double.isFinite(robotPose.getY())) {
            return false;
        }
        Translation2d pos = robotPose.getTranslation();
        double distBlue = pos.getDistance(kBlueSpeaker);
        double distRed = pos.getDistance(kRedSpeaker);
        if (!(Math.min(distBlue, distRed) <= kSpeakerMaxRangeMeters)) {
            return false;
        }

        m_hasGamePiece = false;
        m_speakerCount++;
        if (m_phase == MatchPhase.AUTON) {
            m_autoScore += kAutoSpeakerPoints;
            m_totalScore = m_autoScore + m_teleopScore;
            recordEvent("+5 AUTO SPEAKER!");
        } else {
            m_teleopScore += kTeleopSpeakerPoints;
            m_totalScore = m_autoScore + m_teleopScore;
            recordEvent("+2 TELEOP SPEAKER!");
        }
        return true;
    }

    /**
     * Attempts to deposit a carried Note into the Blue or Red Amp.
     * Succeeds when carrying a Note, match is not FINISHED, and distance to either Amp <= 2.0 m.
     */
    public boolean tryScoreAmp(Pose2d robotPose) {
        if (!m_hasGamePiece || robotPose == null || m_phase == MatchPhase.FINISHED) {
            return false;
        }
        if (!Double.isFinite(robotPose.getX()) || !Double.isFinite(robotPose.getY())) {
            return false;
        }
        Translation2d pos = robotPose.getTranslation();
        double distBlue = pos.getDistance(kBlueAmp);
        double distRed = pos.getDistance(kRedAmp);
        if (!(Math.min(distBlue, distRed) <= kAmpMaxRangeMeters)) {
            return false;
        }

        m_hasGamePiece = false;
        m_ampCount++;
        if (m_phase == MatchPhase.AUTON) {
            m_autoScore += kAutoAmpPoints;
            m_totalScore = m_autoScore + m_teleopScore;
            recordEvent("+2 AUTO AMP!");
        } else {
            m_teleopScore += kTeleopAmpPoints;
            m_totalScore = m_autoScore + m_teleopScore;
            recordEvent("+1 TELEOP AMP!");
        }
        return true;
    }

    private void recordEvent(String eventText) {
        m_lastEvent = eventText;
        m_lastEventSeq++;
    }

    public MatchPhase getPhase() {
        return m_phase;
    }

    public String getPhaseWireName() {
        return m_phase.getWireName();
    }

    public double getTimeRemainingSeconds() {
        return m_timeRemainingSeconds;
    }

    public boolean hasGamePiece() {
        return m_hasGamePiece;
    }

    public int getTotalScore() {
        return m_totalScore;
    }

    public int getAutoScore() {
        return m_autoScore;
    }

    public int getTeleopScore() {
        return m_teleopScore;
    }

    public int getSpeakerCount() {
        return m_speakerCount;
    }

    public int getAmpCount() {
        return m_ampCount;
    }

    public boolean hasLeaveBonus() {
        return m_leaveBonus;
    }

    public String getLastEvent() {
        return m_lastEvent;
    }

    public long getLastEventSeq() {
        return m_lastEventSeq;
    }
}
