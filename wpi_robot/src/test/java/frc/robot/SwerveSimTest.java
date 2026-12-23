package frc.robot;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.math.geometry.Translation2d;
import edu.wpi.first.math.kinematics.SwerveModuleState;
import org.junit.jupiter.api.Test;

class SwerveSimTest {
    private static final double DT = Constants.Simulation.kUpdatePeriodSeconds;

    @Test
    void startsAtDefaultFieldPose() {
        SwerveSim sim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        Pose2d pose = sim.getPose();
        assertEquals(2.0, pose.getX(), 1e-6);
        assertEquals(4.115, pose.getY(), 1e-6);
        assertEquals(0.0, pose.getRotation().getDegrees(), 1e-6);
    }

    @Test
    void drivesForwardPositiveX() {
        SwerveSim sim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        Pose2d start = sim.getPose();

        // Drive forward (+X) at 2.0 m/s for 1.0 second (50 ticks)
        for (int i = 0; i < 50; i++) {
            sim.drive(2.0, 0.0, 0.0, true, DT);
        }

        Pose2d end = sim.getPose();
        assertTrue(end.getX() > start.getX() + 1.5, "Robot should move significantly in +X, got " + end.getX());
        assertEquals(start.getY(), end.getY(), 1e-3, "Y should remain constant during pure forward drive");
        assertEquals(0.0, end.getRotation().getDegrees(), 1e-3, "Heading should stay 0 deg");
        assertTrue(sim.getFieldVxMetersPerSec() > 1.8, "Field vx should reach ~2.0 m/s");

        SwerveModuleState[] modules = sim.getModuleStates();
        for (int i = 0; i < 4; i++) {
            assertEquals(0.0, modules[i].angle.getDegrees(), 1.0, "Module " + i + " should face 0 deg");
            assertEquals(2.0, modules[i].speedMetersPerSecond, 0.1, "Module " + i + " speed should reach 2.0 m/s");
        }
    }

    @Test
    void strafesLeftPositiveY() {
        SwerveSim sim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        Pose2d start = sim.getPose();

        // Strafe left (+Y) at 2.0 m/s for 1.0 second
        for (int i = 0; i < 50; i++) {
            sim.drive(0.0, 2.0, 0.0, true, DT);
        }

        Pose2d end = sim.getPose();
        assertEquals(start.getX(), end.getX(), 0.05, "X should remain ~constant during pure strafe");
        assertTrue(end.getY() > start.getY() + 1.2, "Robot should strafe significantly in +Y, got " + end.getY());
        assertEquals(0.0, end.getRotation().getDegrees(), 1e-2, "Heading should stay 0 deg");

        // Each module's velocity vector (v*cos(a), v*sin(a)) must point in +Y (accounting for optimize() 180° flip)
        SwerveModuleState[] modules = sim.getModuleStates();
        for (int i = 0; i < 4; i++) {
            double vxMod = modules[i].speedMetersPerSecond * modules[i].angle.getCos();
            double vyMod = modules[i].speedMetersPerSecond * modules[i].angle.getSin();
            assertEquals(0.0, vxMod, 0.05, "Module " + i + " X velocity should be ~0");
            assertEquals(2.0, vyMod, 0.1, "Module " + i + " Y velocity should be +2.0 m/s");
        }
    }

    @Test
    void rotatesCounterClockwisePositiveHeading() {
        SwerveSim sim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        Pose2d start = sim.getPose();

        // Rotate CCW (+omega = 1.5 rad/s) for 1.0 second
        for (int i = 0; i < 50; i++) {
            sim.drive(0.0, 0.0, 1.5, true, DT);
        }

        Pose2d end = sim.getPose();
        assertEquals(start.getX(), end.getX(), 0.05, "X should stay centered during spin-in-place");
        assertEquals(start.getY(), end.getY(), 0.05, "Y should stay centered during spin-in-place");
        assertTrue(end.getRotation().getDegrees() > 50.0, "Heading should increase CCW (+), got " + end.getRotation().getDegrees());
        assertTrue(sim.getOmegaRadPerSec() > 1.2, "Omega should converge toward +1.5 rad/s");

        // Every module's tangential velocity vector must produce positive torque (r_x * v_y - r_y * v_x > 0)
        Translation2d[] positions = {
            Constants.Swerve.kFrontLeft,
            Constants.Swerve.kFrontRight,
            Constants.Swerve.kBackLeft,
            Constants.Swerve.kBackRight
        };
        SwerveModuleState[] modules = sim.getModuleStates();
        for (int i = 0; i < 4; i++) {
            double vxMod = modules[i].speedMetersPerSecond * modules[i].angle.getCos();
            double vyMod = modules[i].speedMetersPerSecond * modules[i].angle.getSin();
            double crossZ = positions[i].getX() * vyMod - positions[i].getY() * vxMod;
            assertTrue(crossZ > 0.1, "Module " + i + " must contribute positive CCW torque, got " + crossZ);
        }
    }

    @Test
    void drivesDiagonallyPositiveXAndY() {
        SwerveSim sim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        Pose2d start = sim.getPose();

        // Diagonal (+1.5 m/s X, +1.5 m/s Y) for 1.0 second
        for (int i = 0; i < 50; i++) {
            sim.drive(1.5, 1.5, 0.0, true, DT);
        }

        Pose2d end = sim.getPose();
        double dx = end.getX() - start.getX();
        double dy = end.getY() - start.getY();
        assertTrue(dx > 1.0, "Diagonal motion should advance +X, got dx=" + dx);
        assertTrue(dy > 1.0, "Diagonal motion should advance +Y, got dy=" + dy);
        assertEquals(dx, dy, 0.15, "dx and dy should be approximately equal for 45 deg diagonal drive");

        SwerveModuleState[] modules = sim.getModuleStates();
        for (int i = 0; i < 4; i++) {
            double vxMod = modules[i].speedMetersPerSecond * modules[i].angle.getCos();
            double vyMod = modules[i].speedMetersPerSecond * modules[i].angle.getSin();
            assertEquals(1.5, vxMod, 0.1, "Module " + i + " vx should be ~1.5 m/s");
            assertEquals(1.5, vyMod, 0.1, "Module " + i + " vy should be ~1.5 m/s");
        }
    }

    @Test
    void distinguishesFieldRelativeAndRobotRelativeAt90Degrees() {
        Pose2d startFacingLeft = new Pose2d(5.0, 4.0, Rotation2d.fromDegrees(90.0));

        // 1. Field-relative +vx should still move in field +X even when robot faces +Y (90 deg)
        SwerveSim fieldSim = new SwerveSim(Constants.Swerve.kDriveKinematics, startFacingLeft);
        for (int i = 0; i < 50; i++) {
            fieldSim.drive(2.0, 0.0, 0.0, true, DT);
        }
        assertTrue(fieldSim.getPose().getX() > 6.2, "Field-relative +vx must move in field +X");
        assertEquals(4.0, fieldSim.getPose().getY(), 0.15, "Field-relative +vx should keep field Y ~constant");

        // 2. Robot-relative +vx should move in robot forward (+Y field when facing 90 deg)
        SwerveSim robotSim = new SwerveSim(Constants.Swerve.kDriveKinematics, startFacingLeft);
        for (int i = 0; i < 50; i++) {
            robotSim.drive(2.0, 0.0, 0.0, false, DT);
        }
        assertEquals(5.0, robotSim.getPose().getX(), 0.05, "Robot-relative +vx at 90 deg should keep field X ~constant");
        assertTrue(robotSim.getPose().getY() > 5.5, "Robot-relative +vx at 90 deg must move in field +Y");
    }

    @Test
    void moduleAppliesOptimizationCosineScalingAndSlewLimits() {
        SwerveModuleSim module = new SwerveModuleSim(4.8, 12.0, 14.0);

        // Request 180 deg at +3.0 m/s from 0 deg: optimize() flips to 0 deg at -3.0 m/s (no 180 deg turn!)
        SwerveModuleState s1 = module.update(new SwerveModuleState(3.0, Rotation2d.fromDegrees(180.0)), DT);
        assertEquals(0.0, s1.angle.getDegrees(), 1e-3, "optimize() should reverse drive instead of turning 180 deg");
        // Acceleration limited to 12 m/s^2 * 0.02 s = 0.24 m/s per tick
        assertEquals(-0.24, s1.speedMetersPerSecond, 1e-3, "Drive speed should be acceleration-limited");

        // Reset and request 90 deg at +3.0 m/s: cosine scaling at 90 deg error yields ~0 drive speed initially,
        // and azimuth slews by at most 14.0 rad/s * 0.02 s = 0.28 rad (~16.04 deg)
        module.reset();
        SwerveModuleState s2 = module.update(new SwerveModuleState(3.0, Rotation2d.fromDegrees(90.0)), DT);
        assertEquals(Math.toDegrees(14.0 * DT), s2.angle.getDegrees(), 0.1, "Steer angle should be slew-limited");
        assertEquals(0.0, s2.speedMetersPerSecond, 1e-3, "Cosine scaling at 90 deg error should zero initial speed");
    }

    @Test
    void resetPoseClearsVelocityAndModules() {
        SwerveSim sim = new SwerveSim(Constants.Swerve.kDriveKinematics);
        for (int i = 0; i < 25; i++) {
            sim.drive(2.5, 1.0, 1.0, true, DT);
        }

        Pose2d target = new Pose2d(3.5, 2.25, Rotation2d.fromDegrees(45.0));
        sim.resetPose(target);

        assertEquals(3.5, sim.getPose().getX(), 1e-6);
        assertEquals(2.25, sim.getPose().getY(), 1e-6);
        assertEquals(45.0, sim.getPose().getRotation().getDegrees(), 1e-6);
        assertEquals(0.0, sim.getFieldVxMetersPerSec(), 1e-6);
        assertEquals(0.0, sim.getFieldVyMetersPerSec(), 1e-6);
        assertEquals(0.0, sim.getOmegaRadPerSec(), 1e-6);
        for (SwerveModuleState state : sim.getModuleStates()) {
            assertEquals(0.0, state.speedMetersPerSecond, 1e-6);
            assertEquals(0.0, state.angle.getDegrees(), 1e-6);
        }
    }
}
