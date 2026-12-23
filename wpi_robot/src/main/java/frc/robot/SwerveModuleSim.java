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
        m_maxSpeedMetersPerSec = sanitizePositiveFinite(
            maxSpeedMetersPerSec,
            Constants.Swerve.kMaxSpeedMetersPerSecond
        );
        m_maxDriveAccelMetersPerSecSq = sanitizePositiveFinite(
            maxDriveAccelMetersPerSecSq,
            Constants.Swerve.kMaxDriveAccelMetersPerSecSq
        );
        m_maxSteerRateRadPerSec = sanitizePositiveFinite(
            maxSteerRateRadPerSec,
            Constants.Swerve.kMaxSteerRateRadPerSec
        );
    }

    /**
     * Advances the module simulation by dt seconds toward the desired module state.
     *
     * @param desiredState target speed (m/s) and azimuth angle
     * @param dt timestep in seconds
     * @return the resulting actual module state after steering and acceleration dynamics
     */
    public SwerveModuleState update(SwerveModuleState desiredState, double dt) {
        if (!Double.isFinite(dt) || dt <= 0.0 || desiredState == null) {
            return getState();
        }

        double desiredSpeed = Double.isFinite(desiredState.speedMetersPerSecond)
            ? desiredState.speedMetersPerSecond
            : 0.0;
        double desiredAngleRad = (desiredState.angle != null && Double.isFinite(desiredState.angle.getRadians()))
            ? desiredState.angle.getRadians()
            : m_angleRad;

        Rotation2d currentAngle = Rotation2d.fromRadians(m_angleRad);

        // Hold current azimuth when commanded speed is effectively zero (prevents wheel snap-back).
        double targetSpeed;
        double targetAngleRad;
        if (Math.abs(desiredSpeed) < Constants.Swerve.kModuleHoldSpeedThresholdMetersPerSec) {
            targetSpeed = 0.0;
            targetAngleRad = m_angleRad;
        } else {
            SwerveModuleState optimized = new SwerveModuleState(
                desiredSpeed,
                Rotation2d.fromRadians(desiredAngleRad)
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
     * Normalizes this module's {@code (angle, speed)} representation into {@code (-90 deg, +90 deg]}
     * relative to {@code lockedAngleRad} by flipping {@code angle += pi, speed = -speed} whenever
     * the module is pointing more than 90 degrees away. This preserves the exact physical wheel
     * velocity vector while preventing an instant velocity reversal when transitioning from
     * optimized Swerve ({@code +/-180 deg, -v}) to differential Arcade/Tank mode.
     */
    public void normalizeForLockedAngle(double lockedAngleRad) {
        double targetAngleRad = Double.isFinite(lockedAngleRad) ? MathUtil.angleModulus(lockedAngleRad) : 0.0;
        double relativeAngle = MathUtil.angleModulus(m_angleRad - targetAngleRad);
        if (relativeAngle > Math.PI / 2.0 || relativeAngle <= -Math.PI / 2.0) {
            m_angleRad = MathUtil.angleModulus(m_angleRad + Math.PI);
            m_speedMetersPerSec = -m_speedMetersPerSec;
        }
    }

    /**
     * Advances the module simulation with steering strictly locked to {@code lockedAngleRad}.
     * Normalizes {@code (angle, speed)} into {@code (-90 deg, +90 deg]} relative to {@code lockedAngleRad}
     * and cosine-scales target wheel speed while slewing toward {@code lockedAngleRad}, ensuring
     * continuous velocity when switching from Swerve to Arcade/Tank mode.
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
        if (!Double.isFinite(dt) || dt <= 0.0) {
            return getState();
        }

        double safeTargetSpeed = Double.isFinite(targetSpeedMetersPerSec) ? targetSpeedMetersPerSec : 0.0;
        double targetAngleRad = Double.isFinite(lockedAngleRad) ? MathUtil.angleModulus(lockedAngleRad) : 0.0;

        // Preserve physical velocity direction if module entered from optimized Swerve (+/-180 deg, -v)
        normalizeForLockedAngle(targetAngleRad);

        double angleError = MathUtil.angleModulus(targetAngleRad - m_angleRad);
        double maxSteerStep = m_maxSteerRateRadPerSec * dt;
        double steerStep = MathUtil.clamp(angleError, -maxSteerStep, maxSteerStep);
        m_angleRad = MathUtil.angleModulus(m_angleRad + steerStep);

        // Cosine-scale desired drive speed while slewing toward the locked azimuth
        double remainingError = MathUtil.angleModulus(targetAngleRad - m_angleRad);
        double cosineScale = Math.max(0.0, Math.cos(remainingError));
        double clampedTargetSpeed = MathUtil.clamp(
            safeTargetSpeed * cosineScale,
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

    private static double sanitizePositiveFinite(double value, double fallback) {
        return Double.isFinite(value) && value > 0.0 ? value : fallback;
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
