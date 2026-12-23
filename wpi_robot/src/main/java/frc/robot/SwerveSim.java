package frc.robot;

import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.math.kinematics.ChassisSpeeds;
import edu.wpi.first.math.kinematics.SwerveDriveKinematics;
import edu.wpi.first.math.kinematics.SwerveDriveOdometry;
import edu.wpi.first.math.kinematics.SwerveModulePosition;
import edu.wpi.first.math.kinematics.SwerveModuleState;

/**
 * Realistic MAXSwerve drivetrain simulation backed by WPILib SwerveDriveKinematics,
 * four SwerveModuleSim instances, and SwerveDriveOdometry (exact Twist2d exponential integration).
 */
public class SwerveSim {
    private static final int kModuleCount = 4;

    private final SwerveDriveKinematics m_kinematics;
    private final SwerveModuleSim[] m_modules = new SwerveModuleSim[kModuleCount];
    private final SwerveDriveOdometry m_odometry;

    private Rotation2d m_gyroAngle;
    private Pose2d m_pose;
    private double m_fieldVxMetersPerSec = 0.0;
    private double m_fieldVyMetersPerSec = 0.0;
    private double m_omegaRadPerSec = 0.0;

    public SwerveSim(SwerveDriveKinematics kinematics) {
        this(kinematics, Constants.Field.kDefaultStartPose);
    }

    public SwerveSim(SwerveDriveKinematics kinematics, Pose2d initialPose) {
        m_kinematics = kinematics;
        for (int i = 0; i < kModuleCount; i++) {
            m_modules[i] = new SwerveModuleSim();
        }
        m_pose = initialPose;
        m_gyroAngle = initialPose.getRotation();
        m_odometry = new SwerveDriveOdometry(
            m_kinematics,
            m_gyroAngle,
            getModulePositions(),
            initialPose
        );
    }

    /**
     * Drives the simulated MAXSwerve drivetrain using linear and angular velocity commands.
     *
     * @param vx forward velocity in m/s (field +X if fieldRelative, robot +X otherwise)
     * @param vy left velocity in m/s (field +Y if fieldRelative, robot +Y otherwise)
     * @param omega CCW+ angular velocity in rad/s
     * @param fieldRelative true for field-relative driving, false for robot-relative
     * @param dt timestep in seconds
     * @return the actual module states after dynamics
     */
    public SwerveModuleState[] drive(
        double vx,
        double vy,
        double omega,
        boolean fieldRelative,
        double dt
    ) {
        ChassisSpeeds commandedSpeeds = fieldRelative
            ? ChassisSpeeds.fromFieldRelativeSpeeds(vx, vy, omega, m_pose.getRotation())
            : new ChassisSpeeds(vx, vy, omega);

        ChassisSpeeds discretized = ChassisSpeeds.discretize(commandedSpeeds, dt);
        SwerveModuleState[] desiredStates = m_kinematics.toSwerveModuleStates(discretized);
        SwerveDriveKinematics.desaturateWheelSpeeds(
            desiredStates,
            Constants.Swerve.kMaxSpeedMetersPerSecond
        );

        return update(desiredStates, dt);
    }

    /**
     * Updates simulation given desired module states and dt.
     *
     * @param desiredStates desired SwerveModuleState for each of the 4 modules (FL, FR, BL, BR)
     * @param dt seconds since last update
     * @return actual module states after module steering and acceleration dynamics
     */
    public SwerveModuleState[] update(SwerveModuleState[] desiredStates, double dt) {
        if (desiredStates == null || desiredStates.length != kModuleCount) {
            throw new IllegalArgumentException("Expected exactly 4 swerve module states.");
        }

        SwerveModuleState[] actualStates = new SwerveModuleState[kModuleCount];
        for (int i = 0; i < kModuleCount; i++) {
            actualStates[i] = m_modules[i].update(desiredStates[i], dt);
        }

        if (dt <= 0.0) {
            return actualStates;
        }

        // Convert actual module states to chassis speeds
        ChassisSpeeds actualChassis = m_kinematics.toChassisSpeeds(actualStates);

        // Advance simulated gyro using actual chassis angular rate
        m_gyroAngle = m_gyroAngle.plus(Rotation2d.fromRadians(actualChassis.omegaRadiansPerSecond * dt));

        // Integrate pose using WPILib SwerveDriveOdometry (exact Twist2d exponential integration)
        m_pose = m_odometry.update(m_gyroAngle, getModulePositions());

        // Compute field-relative translational velocities for telemetry (exact dx/dt, dy/dt)
        ChassisSpeeds fieldSpeeds = ChassisSpeeds.fromRobotRelativeSpeeds(
            actualChassis,
            m_pose.getRotation()
        );
        m_fieldVxMetersPerSec = fieldSpeeds.vxMetersPerSecond;
        m_fieldVyMetersPerSec = fieldSpeeds.vyMetersPerSecond;
        m_omegaRadPerSec = actualChassis.omegaRadiansPerSecond;

        return actualStates;
    }

    public Pose2d getPose() {
        return m_pose;
    }

    public double getFieldVxMetersPerSec() {
        return m_fieldVxMetersPerSec;
    }

    public double getFieldVyMetersPerSec() {
        return m_fieldVyMetersPerSec;
    }

    public double getOmegaRadPerSec() {
        return m_omegaRadPerSec;
    }

    public SwerveModuleState[] getModuleStates() {
        SwerveModuleState[] states = new SwerveModuleState[kModuleCount];
        for (int i = 0; i < kModuleCount; i++) {
            states[i] = m_modules[i].getState();
        }
        return states;
    }

    public SwerveModulePosition[] getModulePositions() {
        SwerveModulePosition[] positions = new SwerveModulePosition[kModuleCount];
        for (int i = 0; i < kModuleCount; i++) {
            positions[i] = m_modules[i].getPosition();
        }
        return positions;
    }

    /**
     * Resets robot pose, simulated gyro, velocities, and all 4 swerve modules.
     */
    public void resetPose(Pose2d pose) {
        for (int i = 0; i < kModuleCount; i++) {
            m_modules[i].reset();
        }
        m_pose = pose;
        m_gyroAngle = pose.getRotation();
        m_fieldVxMetersPerSec = 0.0;
        m_fieldVyMetersPerSec = 0.0;
        m_omegaRadPerSec = 0.0;
        m_odometry.resetPosition(m_gyroAngle, getModulePositions(), pose);
    }
}
