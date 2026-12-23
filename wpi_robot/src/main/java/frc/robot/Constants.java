package frc.robot;

import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.math.geometry.Translation2d;
import edu.wpi.first.math.kinematics.SwerveDriveKinematics;

/**
 * Central constants for the WPILib REV MAXSwerve simulation.
 * All distances are in meters, speeds in m/s or rad/s, and angles in radians unless noted.
 */
public final class Constants {
    private Constants() {}

    public static final class Field {
        /** Standard FRC field length along WPILib +X (Blue wall x=0 to Red wall x=16.46). */
        public static final double kLengthMeters = 16.46;

        /** Standard FRC field width along WPILib +Y (right wall y=0 to left wall y=8.23). */
        public static final double kWidthMeters = 8.23;

        /** Default robot start pose: near Blue alliance wall, centered laterally, facing +X (Red). */
        public static final double kDefaultStartX = 2.0;
        public static final double kDefaultStartY = 4.115;
        public static final double kDefaultStartHeadingDeg = 0.0;
        public static final Pose2d kDefaultStartPose = new Pose2d(
            kDefaultStartX,
            kDefaultStartY,
            Rotation2d.fromDegrees(kDefaultStartHeadingDeg)
        );
    }

    public static final class Swerve {
        // =========================================================================
        // MEASURE FROM FUSION 360 / ONSHAPE CAD
        // Replace these placeholder module contact-patch translations (meters)
        // relative to robot center (+X forward, +Y left) with your actual CAD values.
        // Module order is locked to the NT4 contract: 0=FL, 1=FR, 2=BL, 3=BR.
        // =========================================================================
        public static final Translation2d kFrontLeft = new Translation2d(0.35, 0.35);
        public static final Translation2d kFrontRight = new Translation2d(0.35, -0.35);
        public static final Translation2d kBackLeft = new Translation2d(-0.35, 0.35);
        public static final Translation2d kBackRight = new Translation2d(-0.35, -0.35);

        public static final SwerveDriveKinematics kDriveKinematics =
            new SwerveDriveKinematics(kFrontLeft, kFrontRight, kBackLeft, kBackRight);

        /** Track width (distance between left and right wheel tracks) in meters for Arcade/Tank kinematics. */
        public static final double kTrackWidthMeters = 0.70;

        /**
         * REV MAXSwerve wheel radius in meters.
         * Default: 0.0381 m (3-inch REV MAXSwerve wheel, 0.0762 m diameter).
         * MEASURE FROM FUSION 360 / ONSHAPE CAD — change to 0.0508 m if using 4-inch wheels.
         */
        public static final double kWheelRadiusMeters = 0.0381;

        /** Maximum physical wheel speed for REV MAXSwerve (High-Speed NEO ~4.8 m/s). */
        public static final double kMaxSpeedMetersPerSecond = 4.8;

        /** Maximum chassis angular velocity (rad/s). */
        public static final double kMaxAngularSpeedRadPerSec = 2.0 * Math.PI;

        /** Realistic wheel linear acceleration limit (m/s^2) for traction/motor dynamics. */
        public static final double kMaxDriveAccelMetersPerSecSq = 12.0;

        /** Realistic azimuth steering slew rate (rad/s, ~800 deg/s for NEO 550 MAXSwerve steer). */
        public static final double kMaxSteerRateRadPerSec = 14.0;

        /** Velocity threshold below which modules hold their current azimuth angle (m/s). */
        public static final double kModuleHoldSpeedThresholdMetersPerSec = 1e-3;
    }

    public static final class Driver {
        public static final int kControllerPort = 0;
        public static final double kJoystickDeadband = 0.08;
        public static final double kTeleopMaxLinearSpeedMetersPerSec = 3.5;
        public static final double kTeleopMaxAngularSpeedRadPerSec = 3.0;
    }

    public static final class Simulation {
        /** 50 Hz robot loop and NetworkTables publish period (20 ms). */
        public static final double kUpdatePeriodSeconds = 0.02;

        /** Lowercase NetworkTables root table per shared NT4 contract (/sim/*). */
        public static final String kSimTableName = "sim";

        /** Default NetworkTables bind address (empty string binds all local interfaces). */
        public static final String kDefaultBindAddress = "";

        /** Default NT3 TCP port (legacy / Unity NT3 compatibility). */
        public static final int kDefaultNt3Port = 1735;

        /** Default NT4 WebSocket port (v4.1 WebSocket server). */
        public static final int kDefaultNt4Port = 5810;

        /** Default NetworkTables persistence file name. */
        public static final String kDefaultPersistFile = "networktables.json";

        public static final String kModeVisual = "visual";
        public static final String kModePhysics = "physics";
    }
}
