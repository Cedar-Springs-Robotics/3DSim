package frc.robot;

import edu.wpi.first.math.MathUtil;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.math.kinematics.SwerveModulePosition;
import edu.wpi.first.math.kinematics.SwerveModuleState;

/**
 * Simulated REV MAXSwerve module with realistic WPILib state optimization,
 * cosine velocity scaling, azimuth steering slew limiting, and drive acceleration limiting.
 */
public class SwerveModuleSim {
    private double m_maxSpeedMetersPerSec;
    private final double m_maxDriveAccelMetersPerSecSq;
    private final double m_maxSteerRateRadPerSec;

    private double m_angleRad = 0.0;
    private double m_speedMetersPerSec = 0.0;
    private double m_distanceMeters = 0.0;

    public SwerveModuleSim() {
        this(
            Constants.Swerve.kMaxSpeedMetersPerSecond,
            Constants.Swerve.kMaxDriveAccelMetersPerSecSq,
            Constants.Swerve.kMaxSteerRateRadPerSec
        );
    }

    public SwerveModuleSim(
        double maxSpeedMetersPerSec,
        double maxDriveAccelMetersPerSecSq,
        double maxSteerRateRadPerSec
    ) {
        m_maxSpeedMetersPerSec = maxSpeedMetersPerSec;
        m_maxDriveAccelMetersPerSecSq = maxDriveAccelMetersPerSecSq;
        m_maxSteerRateRadPerSec = maxSteerRateRadPerSec;
    }

    /**
     * Advances the module simulation by dt seconds toward the desired module state.
     *
     * @param desiredState target speed (m/s) and azimuth angle
     * @param dt timestep in seconds
     * @return the resulting actual module state after steering and acceleration dynamics
     */
    public SwerveModuleState update(SwerveModuleState desiredState, double dt) {
        if (dt <= 0.0) {
            return getState();
        }

        Rotation2d currentAngle = Rotation2d.fromRadians(m_angleRad);

        // Hold current azimuth when commanded speed is effectively zero (prevents wheel snap-back).
        double targetSpeed;
        double targetAngleRad;
        if (Math.abs(desiredState.speedMetersPerSecond) < Constants.Swerve.kModuleHoldSpeedThresholdMetersPerSec) {
            targetSpeed = 0.0;
            targetAngleRad = m_angleRad;
        } else {
            SwerveModuleState optimized = new SwerveModuleState(
                desiredState.speedMetersPerSecond,
                desiredState.angle
            );
            optimized.optimize(currentAngle);
            optimized.cosineScale(currentAngle);
            targetSpeed = MathUtil.clamp(
                optimized.speedMetersPerSecond,
                -m_maxSpeedMetersPerSec,
                m_maxSpeedMetersPerSec
            );
            targetAngleRad = optimized.angle.getRadians();
        }

        // Azimuth steering slew rate dynamics along shortest angular path
        double angleError = MathUtil.angleModulus(targetAngleRad - m_angleRad);
        double maxSteerStep = m_maxSteerRateRadPerSec * dt;
        double steerStep = MathUtil.clamp(angleError, -maxSteerStep, maxSteerStep);
        m_angleRad = MathUtil.angleModulus(m_angleRad + steerStep);

        // Drive acceleration limiting dynamics
        double speedError = targetSpeed - m_speedMetersPerSec;
        double maxSpeedStep = m_maxDriveAccelMetersPerSecSq * dt;
        double speedStep = MathUtil.clamp(speedError, -maxSpeedStep, maxSpeedStep);
        m_speedMetersPerSec = MathUtil.clamp(
            m_speedMetersPerSec + speedStep,
            -m_maxSpeedMetersPerSec,
            m_maxSpeedMetersPerSec
        );

        // Integrate wheel distance for SwerveDriveOdometry
        m_distanceMeters += m_speedMetersPerSec * dt;

        return getState();
    }

    /**
     * Advances the module simulation with steering strictly locked to {@code lockedAngleRad}
     * (no 180-degree optimization flip and no zero-speed hold on previous angles).
     * Used for Arcade and Tank differential drive modes on the MAXSwerve chassis.
     *
     * @param targetSpeedMetersPerSec desired signed wheel velocity (m/s)
     * @param lockedAngleRad fixed target azimuth angle in radians (e.g. 0.0 for straight ahead)
     * @param dt timestep in seconds
     * @return actual module state after slew and acceleration dynamics
     */
    public SwerveModuleState updateLockedAngle(
        double targetSpeedMetersPerSec,
        double lockedAngleRad,
        double dt
    ) {
        if (dt <= 0.0) {
            return getState();
        }

        double targetAngleRad = MathUtil.angleModulus(lockedAngleRad);
        double angleError = MathUtil.angleModulus(targetAngleRad - m_angleRad);
        double maxSteerStep = m_maxSteerRateRadPerSec * dt;
        double steerStep = MathUtil.clamp(angleError, -maxSteerStep, maxSteerStep);
        m_angleRad = MathUtil.angleModulus(m_angleRad + steerStep);

        double clampedTargetSpeed = MathUtil.clamp(
            targetSpeedMetersPerSec,
            -m_maxSpeedMetersPerSec,
            m_maxSpeedMetersPerSec
        );
        double speedError = clampedTargetSpeed - m_speedMetersPerSec;
        double maxSpeedStep = m_maxDriveAccelMetersPerSecSq * dt;
        double speedStep = MathUtil.clamp(speedError, -maxSpeedStep, maxSpeedStep);
        m_speedMetersPerSec = MathUtil.clamp(
            m_speedMetersPerSec + speedStep,
            -m_maxSpeedMetersPerSec,
            m_maxSpeedMetersPerSec
        );

        m_distanceMeters += m_speedMetersPerSec * dt;

        return getState();
    }

    public void setMaxSpeedMetersPerSec(double maxSpeedMetersPerSec) {
        if (Double.isFinite(maxSpeedMetersPerSec) && maxSpeedMetersPerSec > 0.0) {
            m_maxSpeedMetersPerSec = maxSpeedMetersPerSec;
        }
    }

    public double getMaxSpeedMetersPerSec() {
        return m_maxSpeedMetersPerSec;
    }

    public SwerveModuleState getState() {
        return new SwerveModuleState(m_speedMetersPerSec, Rotation2d.fromRadians(m_angleRad));
    }

    public SwerveModulePosition getPosition() {
        return new SwerveModulePosition(m_distanceMeters, Rotation2d.fromRadians(m_angleRad));
    }

    public void reset() {
        m_angleRad = 0.0;
        m_speedMetersPerSec = 0.0;
        m_distanceMeters = 0.0;
    }
}
