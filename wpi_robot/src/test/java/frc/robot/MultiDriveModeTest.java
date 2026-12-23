package frc.robot;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import edu.wpi.first.hal.HAL;
import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.kinematics.SwerveModuleState;
import edu.wpi.first.networktables.DoublePublisher;
import edu.wpi.first.networktables.NetworkTable;
import edu.wpi.first.networktables.NetworkTableInstance;
import edu.wpi.first.networktables.PubSubOption;
import edu.wpi.first.networktables.StringPublisher;
import edu.wpi.first.wpilibj.DriverStation;
import edu.wpi.first.wpilibj.simulation.DriverStationSim;
import edu.wpi.first.wpilibj.simulation.JoystickSim;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

/**
 * Verifies Multi-Drive modes (Swerve Field, Swerve Robot, Arcade, Tank), 0-degree wheel lock
 * with differential kinematics, SpeedProfile velocity scaling, and XboxController + NT4 fallback.
 */
class MultiDriveModeTest {
    private static final double DT = Constants.Simulation.kUpdatePeriodSeconds;

    @BeforeAll
    static void initHal() {
        assertTrue(HAL.initialize(500, 0));
    }

    @Test
    void arcadeDriveLocksSteerAtZeroAndTurnsViaDifferentialKinematics() {
        SwerveSim sim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        sim.setSpeedProfile(SpeedProfile.STANDARD);

        // First strafe in swerve so modules start turned away from 0 deg
        for (int i = 0; i < 15; i++) {
            sim.drive(0.0, 2.0, 0.0, true, DT);
        }

        // Now drive in Arcade mode: throttle = +0.6, turn = +0.5 (CCW left turn) for 0.5 s (25 ticks)
        // so modules slew from 90 deg to 0 deg with cosine scaling and settle to steady-state speed
        Pose2d startArcade = sim.getPose();
        for (int i = 0; i < 25; i++) {
            sim.driveArcade(0.6, 0.5, DT);
        }

        SwerveModuleState[] modules = sim.getModuleStates();
        for (int i = 0; i < 4; i++) {
            assertEquals(0.0, modules[i].angle.getDegrees(), 0.1, "Arcade must lock module " + i + " to 0 deg");
        }
        // FL == BL (left track) and FR == BR (right track)
        assertEquals(modules[0].speedMetersPerSecond, modules[2].speedMetersPerSecond, 1e-4);
        assertEquals(modules[1].speedMetersPerSecond, modules[3].speedMetersPerSecond, 1e-4);

        // Squared shaping: shapedThrottle = 0.36, shapedTurn = 0.25 -> left = 0.11, right = 0.61
        double expectedLeft = 0.11 * SpeedProfile.STANDARD.getMaxLinearSpeedMetersPerSec();
        double expectedRight = 0.61 * SpeedProfile.STANDARD.getMaxLinearSpeedMetersPerSec();
        assertEquals(expectedLeft, modules[0].speedMetersPerSecond, 0.05, "Left track speed matches squared arcade IK");
        assertEquals(expectedRight, modules[1].speedMetersPerSecond, 0.05, "Right track speed matches squared arcade IK");

        // Differential kinematics omega = (vR - vL) / 0.70 > 0 (CCW)
        double expectedOmega = (expectedRight - expectedLeft) / Constants.Swerve.kTrackWidthMeters;
        assertEquals(expectedOmega, sim.getOmegaRadPerSec(), 0.1, "Omega matches (vR - vL) / trackWidth");
        assertTrue(sim.getPose().getRotation().getDegrees() > startArcade.getRotation().getDegrees() + 30.0);
        assertTrue(sim.getPose().getX() > startArcade.getX() + 0.2);
    }

    @Test
    void tankDriveLocksSteerAtZeroAndSpinsInPlaceViaDifferentialTracks() {
        SwerveSim sim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        sim.setSpeedProfile(SpeedProfile.STANDARD);
        Pose2d start = sim.getPose();

        // Command leftTrack = +0.8, rightTrack = -0.8 -> pure CW spin in place, capped cleanly at profile max omega
        for (int i = 0; i < 50; i++) {
            sim.driveTank(0.8, -0.8, DT);
        }

        SwerveModuleState[] modules = sim.getModuleStates();
        for (int i = 0; i < 4; i++) {
            assertEquals(0.0, modules[i].angle.getDegrees(), 1e-3, "Tank must lock module " + i + " to 0 deg");
        }
        double maxOmega = SpeedProfile.STANDARD.getMaxAngularSpeedRadPerSec();
        double expectedCappedSpeed = 0.5 * maxOmega * Constants.Swerve.kTrackWidthMeters;
        assertEquals(expectedCappedSpeed, modules[0].speedMetersPerSecond, 0.05);
        assertEquals(expectedCappedSpeed, modules[2].speedMetersPerSecond, 0.05);
        assertEquals(-expectedCappedSpeed, modules[1].speedMetersPerSecond, 0.05);
        assertEquals(-expectedCappedSpeed, modules[3].speedMetersPerSecond, 0.05);

        // Pose stays centered and spins CW at cleanly capped profile angular rate
        assertEquals(start.getX(), sim.getPose().getX(), 1e-3);
        assertEquals(start.getY(), sim.getPose().getY(), 1e-3);
        assertEquals(-maxOmega, sim.getOmegaRadPerSec(), 0.15);
    }

    @Test
    void speedProfilesScaleMaxVelocityAcrossSwerveAndTank() {
        SwerveSim rookieSim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        rookieSim.setSpeedProfile(SpeedProfile.ROOKIE);

        SwerveSim standardSim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        standardSim.setSpeedProfile(SpeedProfile.STANDARD);

        SwerveSim turboSim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        turboSim.setSpeedProfile(SpeedProfile.TURBO);

        // Command 6.0 m/s in swerve for 1.0 s (50 ticks) so each reaches its steady-state cap
        for (int i = 0; i < 50; i++) {
            rookieSim.drive(6.0, 0.0, 0.0, true, DT);
            standardSim.drive(6.0, 0.0, 0.0, true, DT);
            turboSim.drive(6.0, 0.0, 0.0, true, DT);
        }

        assertEquals(2.5, rookieSim.getFieldVxMetersPerSec(), 0.05, "Rookie should cap at 2.5 m/s");
        assertEquals(4.8, standardSim.getFieldVxMetersPerSec(), 0.05, "Standard should cap at 4.8 m/s");
        assertEquals(5.5, turboSim.getFieldVxMetersPerSec(), 0.05, "Turbo should cap at 5.5 m/s");

        // Verify Tank mode respects SpeedProfile as well
        rookieSim.resetPose(Constants.Field.kDefaultStartPose);
        turboSim.resetPose(Constants.Field.kDefaultStartPose);
        for (int i = 0; i < 50; i++) {
            rookieSim.driveTank(1.0, 1.0, DT);
            turboSim.driveTank(1.0, 1.0, DT);
        }
        assertEquals(2.5, rookieSim.getFieldVxMetersPerSec(), 0.05, "Tank Rookie should cap at 2.5 m/s");
        assertEquals(5.5, turboSim.getFieldVxMetersPerSec(), 0.05, "Tank Turbo should cap at 5.5 m/s");
    }

    @Test
    void switchingBetweenDifferentialAndSwervePreservesContinuousPose() {
        SwerveSim sim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        for (int i = 0; i < 30; i++) {
            sim.driveTank(0.6, 0.4, DT);
        }
        Pose2d poseBeforeSwitch = sim.getPose();

        // Single swerve step should continue smoothly from poseBeforeSwitch with zero jump
        sim.drive(1.0, 0.0, 0.0, true, DT);
        Pose2d poseAfterSwitch = sim.getPose();
        double jump = poseAfterSwitch.getTranslation().getDistance(poseBeforeSwitch.getTranslation());
        assertTrue(jump < 0.15, "Pose transition from Tank to Swerve must be continuous, got jump=" + jump);
    }

    @Test
    void swerveOptimized180DegNegativeSpeedToArcadeAndTankNeverReversesVelocity() {
        // Put all 4 modules into optimized Swerve state: angle ~= +/-180 deg, speed < 0 (physical +X forward)
        SwerveSim sim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        sim.setSpeedProfile(SpeedProfile.STANDARD);

        // Steer modules toward +180 deg by slewing through +90 deg -> +180 deg with negative speed
        SwerveModuleState[] toNinety = new SwerveModuleState[4];
        for (int i = 0; i < 4; i++) {
            toNinety[i] = new SwerveModuleState(1.0, edu.wpi.first.math.geometry.Rotation2d.fromDegrees(85.0));
        }
        for (int t = 0; t < 8; t++) {
            sim.update(toNinety, DT);
        }
        SwerveModuleState[] to160 = new SwerveModuleState[4];
        for (int i = 0; i < 4; i++) {
            to160[i] = new SwerveModuleState(1.0, edu.wpi.first.math.geometry.Rotation2d.fromDegrees(160.0));
        }
        for (int t = 0; t < 8; t++) {
            sim.update(to160, DT);
        }
        // Now command +X forward at 2.5 m/s in Swerve: modules optimize to ~180 deg with negative speed (-2.5 m/s)
        for (int t = 0; t < 25; t++) {
            sim.drive(2.5, 0.0, 0.0, false, DT);
        }
        double vxBeforeSwitch = sim.getFieldVxMetersPerSec();
        assertTrue(vxBeforeSwitch > 2.0, "Precondition: robot should be moving +X > 2.0 m/s, got " + vxBeforeSwitch);
        for (SwerveModuleState s : sim.getModuleStates()) {
            assertTrue(
                Math.abs(s.angle.getDegrees()) > 170.0 && s.speedMetersPerSecond < -1.5,
                "Precondition: module should be in optimized (~180 deg, -v) state, got " + s
            );
        }

        // Switch immediately to Arcade forward (throttle = +0.75, turn = 0.0):
        // velocity MUST stay strictly positive on EVERY tick (zero reversal!)
        for (int t = 0; t < 15; t++) {
            sim.driveArcade(0.75, 0.0, DT);
            assertTrue(
                sim.getFieldVxMetersPerSec() > 1.5,
                "Arcade tick " + t + " reversed or collapsed velocity: vx=" + sim.getFieldVxMetersPerSec()
            );
        }

        // Repeat test for Tank mode with zeroed input (coasting to stop from optimized 180 deg / -v):
        SwerveSim tankSim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        tankSim.setSpeedProfile(SpeedProfile.STANDARD);
        for (int t = 0; t < 8; t++) {
            tankSim.update(toNinety, DT);
        }
        for (int t = 0; t < 8; t++) {
            tankSim.update(to160, DT);
        }
        for (int t = 0; t < 25; t++) {
            tankSim.drive(2.5, 0.0, 0.0, false, DT);
        }
        for (int t = 0; t < 20; t++) {
            tankSim.driveTank(0.0, 0.0, DT);
            assertTrue(
                tankSim.getFieldVxMetersPerSec() >= -1e-6,
                "Tank coast tick " + t + " must never reverse velocity, got vx=" + tankSim.getFieldVxMetersPerSec()
            );
        }
    }

    @Test
    void xboxControllerWorksInTankAndArcadeModesWithNt4Fallback() {
        NetworkTableInstance inst = NetworkTableInstance.create();
        NetworkTablesPublisher nt = new NetworkTablesPublisher(inst, "", "127.0.0.1", 0, 0, "", false);
        Robot robot = new Robot(nt);
        robot.robotInit();

        NetworkTable sim = inst.getTable("sim");
        PubSubOption rate50Hz = PubSubOption.periodic(DT);
        StringPublisher driveModePub = sim.getStringTopic("control/driveMode").publish(rate50Hz);
        DoublePublisher leftTrackPub = sim.getDoubleTopic("input/leftTrack").publish(rate50Hz);
        DoublePublisher rightTrackPub = sim.getDoubleTopic("input/rightTrack").publish(rate50Hz);
        DoublePublisher throttlePub = sim.getDoubleTopic("input/throttle").publish(rate50Hz);
        DoublePublisher turnPub = sim.getDoubleTopic("input/turn").publish(rate50Hz);
        JoystickSim joy = new JoystickSim(Constants.Driver.kControllerPort);

        try {
            // 1. Tank mode via NT4 fallback
            driveModePub.set("tank");
            leftTrackPub.set(0.5);
            rightTrackPub.set(0.5);
            for (int i = 0; i < 25; i++) {
                robot.teleopPeriodic();
                robot.robotPeriodic();
            }
            assertEquals(DriveMode.TANK, robot.getDriveMode());
            double xAfterNtTank = robot.getSwerveSim().getPose().getX();
            assertTrue(xAfterNtTank > 2.5, "NT4 tank forward should advance +X, got " + xAfterNtTank);

            // 2. Override with XboxController(0) Tank (leftY=+1.0, rightY=+1.0 => both tracks reverse)
            joy.setAxisCount(6);
            joy.setButtonCount(10);
            joy.setRawAxis(1, 1.0); // leftY
            joy.setRawAxis(5, 1.0); // rightY
            joy.notifyNewData();
            DriverStationSim.notifyNewData();
            DriverStation.refreshData();

            for (int i = 0; i < 35; i++) {
                robot.teleopPeriodic();
                robot.robotPeriodic();
            }
            assertTrue(
                robot.getSwerveSim().getPose().getX() < xAfterNtTank - 0.5,
                "XboxController Tank reverse should override NT4 forward"
            );

            // 3. Switch to Arcade mode, release joystick -> falls back to NT4 throttle & turn
            joy.setRawAxis(1, 0.0);
            joy.setRawAxis(5, 0.0);
            joy.notifyNewData();
            DriverStationSim.notifyNewData();
            DriverStation.refreshData();

            driveModePub.set("arcade");
            throttlePub.set(0.0);
            turnPub.set(0.8);
            double headingBeforeArcade = robot.getSwerveSim().getPose().getRotation().getDegrees();
            for (int i = 0; i < 25; i++) {
                robot.teleopPeriodic();
                robot.robotPeriodic();
            }
            assertEquals(DriveMode.ARCADE, robot.getDriveMode());
            assertTrue(
                robot.getSwerveSim().getPose().getRotation().getDegrees() > headingBeforeArcade + 20.0,
                "NT4 Arcade +turn should rotate CCW"
            );
            for (SwerveModuleState state : robot.getSwerveSim().getModuleStates()) {
                assertEquals(0.0, state.angle.getDegrees(), 0.1, "Arcade modules must stay locked at 0 deg");
            }
        } finally {
            joy.setAxisCount(0);
            joy.setButtonCount(0);
            joy.notifyNewData();
            DriverStationSim.notifyNewData();
            driveModePub.close();
            leftTrackPub.close();
            rightTrackPub.close();
            throttlePub.close();
            turnPub.close();
            robot.close();
            inst.close();
        }
    }
}
