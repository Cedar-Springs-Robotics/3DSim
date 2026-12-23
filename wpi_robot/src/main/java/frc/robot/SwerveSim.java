package frc.robot;

import edu.wpi.first.math.MathUtil;
import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.math.geometry.Twist2d;
import edu.wpi.first.math.kinematics.ChassisSpeeds;
import edu.wpi.first.math.kinematics.SwerveDriveKinematics;
import edu.wpi.first.math.kinematics.SwerveDriveOdometry;
import edu.wpi.first.math.kinematics.SwerveModulePosition;
import edu.wpi.first.math.kinematics.SwerveModuleState;

/**
 * Realistic MAXSwerve drivetrain simulation backed by WPILib SwerveDriveKinematics,
 * four SwerveModuleSim instances, SwerveDriveOdometry (exact Twist2d exponential integration),
 * and Arcade/Tank differential-kinematics modes with 0-degree locked swerve wheels.
 */
public class SwerveSim {
    private static final int kModuleCount = 4;

    private final SwerveDriveKinematics m_kinematics;
    private final SwerveModuleSim[] m_modules = new SwerveModuleSim[kModuleCount];
    private final SwerveDriveOdometry m_odometry;

    private double m_maxLinearSpeedMetersPerSec = Constants.Swerve.kMaxSpeedMetersPerSecond;
    private double m_maxAngularSpeedRadPerSec = Constants.Swerve.kMaxAngularSpeedRadPerSec;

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
     * Configures the active speed profile (Rookie, Standard, or Turbo) for both kinematics and modules.
     */
    public void setSpeedProfile(SpeedProfile profile) {
        if (profile == null) {
            return;
        }
        setMaxSpeeds(
            profile.getMaxLinearSpeedMetersPerSec(),
            profile.getMaxAngularSpeedRadPerSec()
        );
    }

    public void setMaxSpeeds(double maxLinearSpeedMetersPerSec, double maxAngularSpeedRadPerSec) {
        if (Double.isFinite(maxLinearSpeedMetersPerSec) && maxLinearSpeedMetersPerSec > 0.0) {
            m_maxLinearSpeedMetersPerSec = maxLinearSpeedMetersPerSec;
            for (int i = 0; i < kModuleCount; i++) {
                m_modules[i].setMaxSpeedMetersPerSec(maxLinearSpeedMetersPerSec);
            }
        }
        if (Double.isFinite(maxAngularSpeedRadPerSec) && maxAngularSpeedRadPerSec > 0.0) {
            m_maxAngularSpeedRadPerSec = maxAngularSpeedRadPerSec;
        }
    }

    public double getMaxLinearSpeedMetersPerSec() {
        return m_maxLinearSpeedMetersPerSec;
    }

    public double getMaxAngularSpeedRadPerSec() {
        return m_maxAngularSpeedRadPerSec;
    }

    /**
     * Drives the simulated MAXSwerve drivetrain using holonomic linear and angular velocity commands.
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
        double linearMag = Math.hypot(vx, vy);
        double clampedVx = vx;
        double clampedVy = vy;
        if (linearMag > m_maxLinearSpeedMetersPerSec && linearMag > 1e-9) {
            double scale = m_maxLinearSpeedMetersPerSec / linearMag;
            clampedVx = vx * scale;
            clampedVy = vy * scale;
        }
        double clampedOmega = MathUtil.clamp(omega, -m_maxAngularSpeedRadPerSec, m_maxAngularSpeedRadPerSec);

        ChassisSpeeds commandedSpeeds = fieldRelative
            ? ChassisSpeeds.fromFieldRelativeSpeeds(clampedVx, clampedVy, clampedOmega, m_pose.getRotation())
            : new ChassisSpeeds(clampedVx, clampedVy, clampedOmega);

        ChassisSpeeds discretized = ChassisSpeeds.discretize(commandedSpeeds, dt);
        SwerveModuleState[] desiredStates = m_kinematics.toSwerveModuleStates(discretized);
        SwerveDriveKinematics.desaturateWheelSpeeds(
            desiredStates,
            m_maxLinearSpeedMetersPerSec
        );

        return update(desiredStates, dt);
    }

    /**
     * Classic FRC Arcade drive on the MAXSwerve chassis with squared input shaping,
     * 0-degree locked swerve wheels, and differential left/right wheel speeds.
     *
     * @param throttle forward/reverse input in [-1..1]
     * @param turn CCW+ turn input in [-1..1] (+turn curves left / CCW)
     * @param dt timestep in seconds
     * @return actual module states after dynamics
     */
    public SwerveModuleState[] driveArcade(double throttle, double turn, double dt) {
        double clampedThrottle = MathUtil.clamp(throttle, -1.0, 1.0);
        double clampedTurn = MathUtil.clamp(turn, -1.0, 1.0);

        double shapedThrottle = Math.copySign(clampedThrottle * clampedThrottle, clampedThrottle);
        double shapedTurn = Math.copySign(clampedTurn * clampedTurn, clampedTurn);

        double leftNorm = shapedThrottle - shapedTurn;
        double rightNorm = shapedThrottle + shapedTurn;

        double maxMag = Math.max(Math.abs(leftNorm), Math.abs(rightNorm));
        if (maxMag > 1.0) {
            leftNorm /= maxMag;
            rightNorm /= maxMag;
        }

        double leftMps = leftNorm * m_maxLinearSpeedMetersPerSec;
        double rightMps = rightNorm * m_maxLinearSpeedMetersPerSec;
        return driveDifferential(leftMps, rightMps, dt);
    }

    /**
     * Classic FRC Tank drive on the MAXSwerve chassis with independent left/right track commands
     * in [-1..1] scaled by the active speed profile, with all 4 swerve modules locked at 0 degrees.
     *
     * @param leftTrack normalized left track speed in [-1..1] (FL &amp; BL)
     * @param rightTrack normalized right track speed in [-1..1] (FR &amp; BR)
     * @param dt timestep in seconds
     * @return actual module states after dynamics
     */
    public SwerveModuleState[] driveTank(double leftTrack, double rightTrack, double dt) {
        double leftMps = MathUtil.clamp(leftTrack, -1.0, 1.0) * m_maxLinearSpeedMetersPerSec;
        double rightMps = MathUtil.clamp(rightTrack, -1.0, 1.0) * m_maxLinearSpeedMetersPerSec;
        return driveDifferential(leftMps, rightMps, dt);
    }

    /**
     * Drives the 4-module MAXSwerve chassis as a differential drivetrain:
     * locks all 4 steer targets to 0 degrees, sets FL = BL = leftMps and FR = BR = rightMps,
     * and integrates pose via exact differential kinematics:
     * {@code vx = (vL + vR) / 2}, {@code omega = (vR - vL) / trackWidth} (trackWidth = 0.70 m).
     */
    public SwerveModuleState[] driveDifferential(double leftMps, double rightMps, double dt) {
        double clampedLeft = MathUtil.clamp(leftMps, -m_maxLinearSpeedMetersPerSec, m_maxLinearSpeedMetersPerSec);
        double clampedRight = MathUtil.clamp(rightMps, -m_maxLinearSpeedMetersPerSec, m_maxLinearSpeedMetersPerSec);

        // Module order: 0=FL, 1=FR, 2=BL, 3=BR
        SwerveModuleState[] actualStates = new SwerveModuleState[kModuleCount];
        actualStates[0] = m_modules[0].updateLockedAngle(clampedLeft, 0.0, dt);
        actualStates[1] = m_modules[1].updateLockedAngle(clampedRight, 0.0, dt);
        actualStates[2] = m_modules[2].updateLockedAngle(clampedLeft, 0.0, dt);
        actualStates[3] = m_modules[3].updateLockedAngle(clampedRight, 0.0, dt);

        if (dt <= 0.0) {
            return actualStates;
        }

        double actualLeft = 0.5 * (actualStates[0].speedMetersPerSecond + actualStates[2].speedMetersPerSecond);
        double actualRight = 0.5 * (actualStates[1].speedMetersPerSecond + actualStates[3].speedMetersPerSecond);

        double robotVx = 0.5 * (actualLeft + actualRight);
        double omega = (actualRight - actualLeft) / Constants.Swerve.kTrackWidthMeters;

        // Exact Twist2d exponential integration for differential kinematics
        m_pose = m_pose.exp(new Twist2d(robotVx * dt, 0.0, omega * dt));
        m_gyroAngle = m_pose.getRotation();

        // Keep SwerveDriveOdometry synchronized so switching back to swerve modes has zero pose jump
        m_odometry.resetPosition(m_gyroAngle, getModulePositions(), m_pose);

        ChassisSpeeds fieldSpeeds = ChassisSpeeds.fromRobotRelativeSpeeds(
            robotVx,
            0.0,
            omega,
            m_pose.getRotation()
        );
        m_fieldVxMetersPerSec = fieldSpeeds.vxMetersPerSecond;
        m_fieldVyMetersPerSec = fieldSpeeds.vyMetersPerSecond;
        m_omegaRadPerSec = omega;

        return actualStates;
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
