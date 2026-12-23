package frc.robot;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import edu.wpi.first.hal.HAL;
import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.math.kinematics.ChassisSpeeds;
import edu.wpi.first.math.kinematics.SwerveModuleState;
import edu.wpi.first.networktables.BooleanPublisher;
import edu.wpi.first.networktables.DoublePublisher;
import edu.wpi.first.networktables.NetworkTable;
import edu.wpi.first.networktables.NetworkTableInstance;
import edu.wpi.first.networktables.PubSubOption;
import edu.wpi.first.networktables.StringPublisher;
import edu.wpi.first.wpilibj.DriverStation;
import edu.wpi.first.wpilibj.simulation.DriverStationSim;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

/**
 * Comprehensive hardening & adversarial regression test suite covering:
 * NaN/Infinity/dt<=0 guards, NaN Speaker/Amp bypass regression, client reconnect sequence resets,
 * split-topic command races, driveMode <-> fieldRelative alternating toggles, simulationPeriodic
 * E-Stop/Disabled preservation, port validation, and invalid wire strings.
 */
class HardeningAndAdversarialTest {
    private static final double DT = Constants.Simulation.kUpdatePeriodSeconds;

    @BeforeAll
    static void initHal() {
        assertTrue(HAL.initialize(500, 0));
    }

    @Test
    void adversarialNanInfinityAndNonPositiveDtNeverPoisonModuleSwerveAutonOrMatch() {
        double[] badScalars = {Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY};
        double[] badDts = {0.0, -0.02, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY};

        // 1. SwerveModuleSim
        SwerveModuleSim module = new SwerveModuleSim(Double.NaN, -5.0, Double.POSITIVE_INFINITY);
        assertEquals(Constants.Swerve.kMaxSpeedMetersPerSecond, module.getMaxSpeedMetersPerSec(), 1e-6);
        for (double badDt : badDts) {
            SwerveModuleState s = module.update(new SwerveModuleState(2.0, Rotation2d.fromDegrees(45.0)), badDt);
            assertTrue(Double.isFinite(s.speedMetersPerSecond) && Double.isFinite(s.angle.getRadians()));
            SwerveModuleState locked = module.updateLockedAngle(2.0, 0.0, badDt);
            assertTrue(Double.isFinite(locked.speedMetersPerSecond) && Double.isFinite(locked.angle.getRadians()));
        }
        for (double badVal : badScalars) {
            SwerveModuleState s = module.update(new SwerveModuleState(badVal, Rotation2d.fromRadians(badVal)), DT);
            assertTrue(Double.isFinite(s.speedMetersPerSecond) && Double.isFinite(s.angle.getRadians()));
            SwerveModuleState locked = module.updateLockedAngle(badVal, badVal, DT);
            assertTrue(Double.isFinite(locked.speedMetersPerSecond) && Double.isFinite(locked.angle.getRadians()));
        }

        // 2. SwerveSim (including dt <= 0 / NaN before ChassisSpeeds.discretize)
        SwerveSim swerve = new SwerveSim(Constants.Swerve.kDriveKinematics);
        Pose2d initial = swerve.getPose();
        for (double badDt : badDts) {
            swerve.drive(2.0, 1.0, 1.0, true, badDt);
            swerve.driveArcade(0.5, 0.5, badDt);
            swerve.driveTank(0.5, -0.5, badDt);
            swerve.driveDifferential(2.0, -2.0, badDt);
            assertEquals(initial, swerve.getPose(), "Non-positive or non-finite dt must leave pose unchanged");
        }
        for (double badVal : badScalars) {
            swerve.drive(badVal, badVal, badVal, true, DT);
            swerve.driveArcade(badVal, badVal, DT);
            swerve.driveTank(badVal, badVal, DT);
            swerve.driveDifferential(badVal, badVal, DT);
            assertTrue(Double.isFinite(swerve.getPose().getX()));
            assertTrue(Double.isFinite(swerve.getPose().getY()));
            assertTrue(Double.isFinite(swerve.getPose().getRotation().getRadians()));
            assertTrue(Double.isFinite(swerve.getFieldVxMetersPerSec()));
            assertTrue(Double.isFinite(swerve.getFieldVyMetersPerSec()));
            assertTrue(Double.isFinite(swerve.getOmegaRadPerSec()));
        }
        // NaN pose reset falls back to valid defaults
        swerve.resetPose(new Pose2d(Double.NaN, Double.POSITIVE_INFINITY, Rotation2d.fromRadians(Double.NaN)));
        assertEquals(Constants.Field.kDefaultStartX, swerve.getPose().getX(), 1e-6);
        assertEquals(Constants.Field.kDefaultStartY, swerve.getPose().getY(), 1e-6);

        // 3. AutonEngine
        AutonEngine auton = new AutonEngine();
        MatchScoringEngine match = new MatchScoringEngine();
        auton.selectRoutine(AutonEngine.kRoutineMobility);
        match.startAuton();
        auton.startSelected(swerve, match);
        Pose2d nanPose = new Pose2d(Double.NaN, Double.NaN, Rotation2d.fromRadians(Double.NaN));
        for (double badDt : badDts) {
            ChassisSpeeds speeds = auton.step(swerve.getPose(), match, badDt);
            assertEquals(0.0, speeds.vxMetersPerSecond, 1e-9);
            assertEquals(0.0, speeds.vyMetersPerSecond, 1e-9);
            assertEquals(0.0, speeds.omegaRadiansPerSecond, 1e-9);
        }
        ChassisSpeeds nanPoseSpeeds = auton.step(nanPose, match, DT);
        assertEquals(0.0, nanPoseSpeeds.vxMetersPerSecond, 1e-9);
        assertEquals(0.0, nanPoseSpeeds.vyMetersPerSecond, 1e-9);
        assertEquals(0.0, nanPoseSpeeds.omegaRadiansPerSecond, 1e-9);

        // 4. MatchScoringEngine: NaN/Infinity pose MUST NOT bypass Speaker or Amp range checks!
        match.startTeleop();
        assertTrue(match.triggerIntake());
        Pose2d[] badPoses = {
            new Pose2d(Double.NaN, 4.115, new Rotation2d()),
            new Pose2d(2.0, Double.NaN, new Rotation2d()),
            new Pose2d(Double.POSITIVE_INFINITY, 4.115, new Rotation2d()),
            new Pose2d(2.0, Double.NEGATIVE_INFINITY, new Rotation2d())
        };
        for (Pose2d badPose : badPoses) {
            assertFalse(match.tryShootSpeaker(badPose), "NaN/Inf pose must NEVER bypass Speaker range check");
            assertFalse(match.tryScoreAmp(badPose), "NaN/Inf pose must NEVER bypass Amp range check");
        }
        assertTrue(match.hasGamePiece(), "Rejected NaN/Inf shots must not consume Note");
        assertEquals(0, match.getTotalScore());

        // MatchScoringEngine dt <= 0 / NaN must not poison timeRemaining
        double timeBefore = match.getTimeRemainingSeconds();
        for (double badDt : badDts) {
            assertFalse(match.update(badDt, Constants.Field.kDefaultStartPose));
            assertEquals(timeBefore, match.getTimeRemainingSeconds(), 1e-9);
        }
    }

    @Test
    void reconnectingClientSeqResetTriggersResetMatchAndScoringImmediately() {
        NetworkTableInstance inst = NetworkTableInstance.create();
        NetworkTablesPublisher nt = new NetworkTablesPublisher(inst, "", "127.0.0.1", 0, 0, "", false);
        Robot robot = new Robot(nt);
        robot.robotInit();

        NetworkTable sim = inst.getTable("sim");
        DoublePublisher resetPub = sim.getDoubleTopic("control/reset").publish();
        DoublePublisher resetXPub = sim.getDoubleTopic("control/resetX").publish();
        DoublePublisher resetYPub = sim.getDoubleTopic("control/resetY").publish();
        StringPublisher matchCmdPub = sim.getStringTopic("match/command").publish();
        DoublePublisher matchSeqPub = sim.getDoubleTopic("match/commandSeq").publish();
        StringPublisher scoreCmdPub = sim.getStringTopic("scoring/command").publish();
        DoublePublisher scoreSeqPub = sim.getDoubleTopic("scoring/commandSeq").publish();

        try {
            // 1. Original client advances all counters to 5.0
            resetXPub.set(6.0);
            resetYPub.set(3.0);
            resetPub.set(5.0);
            matchCmdPub.set("start-teleop");
            matchSeqPub.set(5.0);
            scoreCmdPub.set("intake");
            scoreSeqPub.set(5.0);
            tick(robot);

            assertEquals(6.0, robot.getSwerveSim().getPose().getX(), 1e-6);
            assertEquals(MatchScoringEngine.MatchPhase.TELEOP, robot.getMatchEngine().getPhase());
            assertTrue(robot.getMatchEngine().hasGamePiece());

            // 2. Client refreshes and sends seq = 1.0 (LOWER than 5.0!) -> MUST fire on click #1!
            resetXPub.set(1.5);
            resetYPub.set(4.115);
            resetPub.set(1.0);
            matchCmdPub.set("standby");
            matchSeqPub.set(1.0);
            scoreCmdPub.set("preload");
            scoreSeqPub.set(1.0);
            tick(robot);

            assertEquals(1.5, robot.getSwerveSim().getPose().getX(), 1e-6, "Reset seq 1.0 after 5.0 must trigger");
            assertEquals(
                MatchScoringEngine.MatchPhase.STANDBY,
                robot.getMatchEngine().getPhase(),
                "Match seq 1.0 after 5.0 must trigger"
            );
            assertTrue(robot.getMatchEngine().hasGamePiece(), "Scoring seq 1.0 after 5.0 must trigger");

            // 3. Split-topic race: seq arrives BEFORE command string (blank command) -> waits and fires when string arrives
            scoreCmdPub.set("");
            scoreSeqPub.set(2.0);
            tick(robot);
            assertTrue(robot.getMatchEngine().hasGamePiece(), "Blank command must not consume seq=2.0");

            scoreCmdPub.set("shoot-speaker");
            tick(robot);
            assertFalse(robot.getMatchEngine().hasGamePiece(), "Deferred command on seq=2.0 must execute once string arrives");
            assertEquals(1, robot.getMatchEngine().getSpeakerCount());

            // 4. Date.now()-scale monotonic timestamp also works cleanly
            double epochSeq = 1_766_500_000_000.0;
            scoreCmdPub.set("intake");
            scoreSeqPub.set(epochSeq);
            tick(robot);
            assertTrue(robot.getMatchEngine().hasGamePiece(), "Date.now()-scale seq must trigger");
        } finally {
            resetPub.close();
            resetXPub.close();
            resetYPub.close();
            matchCmdPub.close();
            matchSeqPub.close();
            scoreCmdPub.close();
            scoreSeqPub.close();
            robot.close();
            inst.close();
        }
    }

    @Test
    void controlDriveModeAndInputFieldRelativeAlternateWithoutDeadlock() {
        NetworkTableInstance inst = NetworkTableInstance.create();
        NetworkTablesPublisher nt = new NetworkTablesPublisher(inst, "", "127.0.0.1", 0, 0, "", false);
        Robot robot = new Robot(nt);
        robot.robotInit();

        NetworkTable sim = inst.getTable("sim");
        // Use keepDuplicates(true) to mirror NT4 WebSocket clients sending explicit MsgPack writes
        PubSubOption keepDuplicates = PubSubOption.keepDuplicates(true);
        StringPublisher driveModePub = sim.getStringTopic("control/driveMode").publish(keepDuplicates);
        BooleanPublisher fieldRelPub = sim.getBooleanTopic("input/fieldRelative").publish(keepDuplicates);

        try {
            // 1. Set driveMode = swerve-field
            driveModePub.set("swerve-field");
            tick(robot);
            assertEquals(DriveMode.SWERVE_FIELD, robot.getDriveMode());
            assertTrue(robot.isFieldRelative());

            // 2. Toggle input/fieldRelative = false -> SWERVE_ROBOT
            fieldRelPub.set(false);
            tick(robot);
            assertEquals(DriveMode.SWERVE_ROBOT, robot.getDriveMode());
            assertFalse(robot.isFieldRelative());

            // 3. Idle tick must NOT revert to SWERVE_FIELD despite stale control/driveMode topic value
            tick(robot);
            assertEquals(DriveMode.SWERVE_ROBOT, robot.getDriveMode());
            assertFalse(robot.isFieldRelative());

            // 4. Re-publish control/driveMode = swerve-field (same value as step 1!) -> MUST switch back!
            driveModePub.set("swerve-field");
            tick(robot);
            assertEquals(DriveMode.SWERVE_FIELD, robot.getDriveMode());
            assertTrue(robot.isFieldRelative());

            // 5. Re-publish input/fieldRelative = false (same value as step 2!) -> MUST switch back!
            fieldRelPub.set(false);
            tick(robot);
            assertEquals(DriveMode.SWERVE_ROBOT, robot.getDriveMode());
            assertFalse(robot.isFieldRelative());

            // 6. Toggle input/fieldRelative = true -> SWERVE_FIELD, then control/driveMode = swerve-robot
            fieldRelPub.set(true);
            tick(robot);
            assertEquals(DriveMode.SWERVE_FIELD, robot.getDriveMode());
            driveModePub.set("swerve-robot");
            tick(robot);
            assertEquals(DriveMode.SWERVE_ROBOT, robot.getDriveMode());
            fieldRelPub.set(true);
            tick(robot);
            assertEquals(DriveMode.SWERVE_FIELD, robot.getDriveMode());
        } finally {
            driveModePub.close();
            fieldRelPub.close();
            robot.close();
            inst.close();
        }
    }

    @Test
    void simulationPeriodicPreservesDisabledAndEStopAndGatesMatchScoringCommands() {
        NetworkTableInstance inst = NetworkTableInstance.create();
        NetworkTablesPublisher nt = new NetworkTablesPublisher(inst, "", "127.0.0.1", 0, 0, "", false);
        Robot robot = new Robot(nt);
        robot.robotInit();
        robot.simulationInit();

        NetworkTable sim = inst.getTable("sim");
        StringPublisher matchCmdPub = sim.getStringTopic("match/command").publish();
        DoublePublisher matchSeqPub = sim.getDoubleTopic("match/commandSeq").publish();
        StringPublisher scoreCmdPub = sim.getStringTopic("scoring/command").publish();
        DoublePublisher scoreSeqPub = sim.getDoubleTopic("scoring/commandSeq").publish();

        try {
            // SimGUI disables and E-Stops the robot; simulationPeriodic() must NOT clear either!
            DriverStationSim.setEnabled(false);
            DriverStationSim.setEStop(true);
            DriverStationSim.notifyNewData();
            DriverStation.refreshData();

            robot.simulationPeriodic();
            DriverStation.refreshData();

            assertTrue(DriverStation.isDisabled(), "simulationPeriodic must NOT force enable");
            assertTrue(DriverStation.isEStopped(), "simulationPeriodic must NOT clear E-Stop");

            // While disabled, match & scoring commands must be gated
            matchCmdPub.set("start-auton");
            matchSeqPub.set(1.0);
            scoreCmdPub.set("intake");
            scoreSeqPub.set(1.0);
            robot.disabledPeriodic();
            robot.robotPeriodic();

            assertEquals(
                MatchScoringEngine.MatchPhase.STANDBY,
                robot.getMatchEngine().getPhase(),
                "Match commands must be gated while disabled"
            );
            assertFalse(robot.getMatchEngine().hasGamePiece(), "Scoring commands must be gated while disabled");
        } finally {
            // Restore clean DS state for subsequent tests
            DriverStationSim.setEStop(false);
            DriverStationSim.setEnabled(true);
            DriverStationSim.notifyNewData();
            DriverStation.refreshData();
            matchCmdPub.close();
            matchSeqPub.close();
            scoreCmdPub.close();
            scoreSeqPub.close();
            robot.close();
            inst.close();
        }
    }

    @Test
    void sameTickResetDoesNotClobberStartAutonAndResetPoseClampsAndUsesTrueDefaults() {
        NetworkTableInstance inst = NetworkTableInstance.create();
        NetworkTablesPublisher nt = new NetworkTablesPublisher(inst, "", "127.0.0.1", 0, 0, "", false);
        Robot robot = new Robot(nt);
        robot.robotInit();

        NetworkTable sim = inst.getTable("sim");
        DoublePublisher resetPub = sim.getDoubleTopic("control/reset").publish();
        DoublePublisher resetXPub = sim.getDoubleTopic("control/resetX").publish();
        DoublePublisher resetYPub = sim.getDoubleTopic("control/resetY").publish();
        DoublePublisher resetHPub = sim.getDoubleTopic("control/resetHeading").publish();
        StringPublisher autonSelPub = sim.getStringTopic("auton/selected").publish();
        StringPublisher matchCmdPub = sim.getStringTopic("match/command").publish();
        DoublePublisher matchSeqPub = sim.getDoubleTopic("match/commandSeq").publish();

        try {
            // 1. Out-of-bounds reset pose clamps to [0, 16.46] x [0, 8.23]
            resetXPub.set(999.0);
            resetYPub.set(-50.0);
            resetHPub.set(45.0);
            resetPub.set(1.0);
            tick(robot);
            assertEquals(Constants.Field.kLengthMeters, robot.getSwerveSim().getPose().getX(), 1e-6);
            assertEquals(0.0, robot.getSwerveSim().getPose().getY(), 1e-6);

            // 2. NaN reset pose falls back to true topic defaults (2.0, 4.115, 0.0)
            resetXPub.set(Double.NaN);
            resetYPub.set(Double.POSITIVE_INFINITY);
            resetHPub.set(Double.NaN);
            resetPub.set(2.0);
            tick(robot);
            assertEquals(Constants.Field.kDefaultStartX, robot.getSwerveSim().getPose().getX(), 1e-6);
            assertEquals(Constants.Field.kDefaultStartY, robot.getSwerveSim().getPose().getY(), 1e-6);
            assertEquals(Constants.Field.kDefaultStartHeadingDeg, robot.getSwerveSim().getPose().getRotation().getDegrees(), 1e-6);

            // 3. Same-tick control/reset + start-auton: start-auton's startPose must NOT be clobbered!
            resetXPub.set(10.0);
            resetYPub.set(2.0);
            resetHPub.set(0.0);
            resetPub.set(3.0);
            autonSelPub.set(AutonEngine.kRoutineAmpSideAuto);
            matchCmdPub.set("start-auton");
            matchSeqPub.set(1.0);
            tick(robot);

            Pose2d expectedStart = AutonEngine.getRoutine(AutonEngine.kRoutineAmpSideAuto).startPose;
            assertEquals(
                expectedStart.getX(),
                robot.getSwerveSim().getPose().getX(),
                0.15,
                "Same-tick control/reset must NOT clobber start-auton start X"
            );
            assertEquals(
                expectedStart.getY(),
                robot.getSwerveSim().getPose().getY(),
                0.15,
                "Same-tick control/reset must NOT clobber start-auton start Y"
            );
        } finally {
            resetPub.close();
            resetXPub.close();
            resetYPub.close();
            resetHPub.close();
            autonSelPub.close();
            matchCmdPub.close();
            matchSeqPub.close();
            robot.close();
            inst.close();
        }
    }

    @Test
    void invalidWireStringsAndPortValidationAreHandledCleanly() {
        // Wire enums & mode whitespace trimming
        assertEquals(DriveMode.ARCADE, DriveMode.fromWireName("bogus-mode", DriveMode.ARCADE));
        assertEquals(DriveMode.SWERVE_ROBOT, DriveMode.fromWireName("  SWERVE_ROBOT  ", DriveMode.SWERVE_FIELD));
        assertEquals(SpeedProfile.ROOKIE, SpeedProfile.fromWireName("hyperdrive", SpeedProfile.ROOKIE));
        assertEquals(SpeedProfile.TURBO, SpeedProfile.fromWireName("  TURBO ", SpeedProfile.STANDARD));

        AutonEngine auton = new AutonEngine();
        String prev = auton.getSelectedRoutineId();
        assertFalse(auton.selectRoutine("non-existent-auto"));
        assertEquals(prev, auton.getSelectedRoutineId());

        MatchScoringEngine match = new MatchScoringEngine();
        assertFalse(match.handleScoringCommand("invalid-cmd", Constants.Field.kDefaultStartPose));

        // readMode trims whitespace and rejects garbage
        NetworkTableInstance inst = NetworkTableInstance.create();
        NetworkTablesPublisher nt = new NetworkTablesPublisher(inst, "", "127.0.0.1", 0, 0, "", false);
        StringPublisher modePub = inst.getTable("sim").getStringTopic("control/mode").publish();
        try {
            modePub.set("  physics  ");
            assertEquals("physics", nt.readMode("visual"));
            modePub.set("  VISUAL\t");
            assertEquals("visual", nt.readMode("physics"));
            modePub.set("unknown-mode");
            assertEquals("physics", nt.readMode("physics"));
        } finally {
            modePub.close();
            nt.close();
            inst.close();
        }

        // Port parsing & collision validation
        assertEquals(5810, NetworkTablesPublisher.parsePortEnv("NT4_PORT", "not-a-number", 5810));
        assertEquals(5810, NetworkTablesPublisher.parsePortEnv("NT4_PORT", "-1", 5810));
        assertEquals(5810, NetworkTablesPublisher.parsePortEnv("NT4_PORT", "70000", 5810));
        assertEquals(5811, NetworkTablesPublisher.parsePortEnv("NT4_PORT", " 5811 ", 5810));

        assertThrows(
            IllegalArgumentException.class,
            () -> NetworkTablesPublisher.validatePorts(5810, 5810),
            "Identical nonzero NT3_PORT and NT4_PORT must be rejected"
        );
        assertThrows(
            IllegalArgumentException.class,
            () -> NetworkTablesPublisher.validatePorts(-1, 5810)
        );
        assertThrows(
            IllegalArgumentException.class,
            () -> NetworkTablesPublisher.validatePorts(1735, 65536)
        );
        // Both 0 (disabled/unconfigured) is allowed
        NetworkTablesPublisher.validatePorts(0, 0);

        // Single source of truth constants check
        assertEquals(
            Math.abs(Constants.Swerve.kFrontLeft.getY() - Constants.Swerve.kFrontRight.getY()),
            Constants.Swerve.kTrackWidthMeters,
            1e-9
        );
        assertEquals(SpeedProfile.TURBO.getMaxLinearSpeedMetersPerSec(), Constants.Swerve.kMaxSpeedMetersPerSecond, 1e-9);
        assertEquals(SpeedProfile.TURBO.getMaxAngularSpeedRadPerSec(), Constants.Swerve.kMaxAngularSpeedRadPerSec, 1e-9);
    }

    @Test
    void standaloneAutonFinishingAt15sPreservesCompleteAndAlignsDifferentialModulesForTeleop() {
        NetworkTableInstance inst = NetworkTableInstance.create();
        NetworkTablesPublisher nt = new NetworkTablesPublisher(inst, "", "127.0.0.1", 0, 0, "", false);
        Robot robot = new Robot(nt);
        robot.robotInit();

        NetworkTable sim = inst.getTable("sim");
        StringPublisher driveModePub = sim.getStringTopic("control/driveMode").publish();
        StringPublisher autonSelPub = sim.getStringTopic("auton/selected").publish();
        StringPublisher matchCmdPub = sim.getStringTopic("match/command").publish();
        DoublePublisher matchSeqPub = sim.getDoubleTopic("match/commandSeq").publish();

        try {
            // 1. Standalone start-auton runs full 15 s -> FINISHED with autonStep == "Complete"
            autonSelPub.set(AutonEngine.kRoutineMobility);
            matchCmdPub.set("start-auton");
            matchSeqPub.set(1.0);
            tick(robot);

            // Change /sim/auton/selected mid-run; active routine must stay "mobility"
            autonSelPub.set(AutonEngine.kRoutineAmpSideAuto);
            for (int i = 0; i < 760; i++) {
                tick(robot);
            }
            assertEquals(MatchScoringEngine.MatchPhase.FINISHED, robot.getMatchEngine().getPhase());
            assertEquals("Complete", robot.getAutonEngine().getCurrentStepLabel());
            assertEquals(AutonEngine.kRoutineMobility, robot.getAutonEngine().getActiveRoutineId());

            // 2. Full match with driveMode = ARCADE: when holonomic auton completes and enters TELEOP,
            //    all 4 swerve modules must be aligned at 0 deg for clean differential Teleop start
            driveModePub.set("arcade");
            autonSelPub.set(AutonEngine.kRoutineAmpSideAuto);
            matchCmdPub.set("start-match");
            matchSeqPub.set(2.0);
            for (int i = 0; i < 755; i++) {
                tick(robot);
            }
            assertEquals(MatchScoringEngine.MatchPhase.TELEOP, robot.getMatchEngine().getPhase());
            assertEquals(DriveMode.ARCADE, robot.getDriveMode());
            for (SwerveModuleState state : robot.getSwerveSim().getModuleStates()) {
                assertEquals(
                    0.0,
                    state.angle.getDegrees(),
                    1.0,
                    "Modules must be aligned at 0 deg when entering Arcade Teleop after holonomic Auton"
                );
            }
        } finally {
            driveModePub.close();
            autonSelPub.close();
            matchCmdPub.close();
            matchSeqPub.close();
            robot.close();
            inst.close();
        }
    }

    private static void tick(Robot robot) {
        robot.teleopPeriodic();
        robot.robotPeriodic();
    }
}
