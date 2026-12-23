package frc.robot;

/**
 * Selectable drivetrain speed profiles matching the locked NT4 /sim/control/speedProfile contract.
 */
public enum SpeedProfile {
    ROOKIE("rookie", 2.5, 3.0),
    STANDARD("standard", 4.8, 5.5),
    TURBO(
        "turbo",
        Constants.Swerve.kMaxSpeedMetersPerSecond,
        Constants.Swerve.kMaxAngularSpeedRadPerSec
    );

    private final String m_wireName;
    private final double m_maxLinearSpeedMetersPerSec;
    private final double m_maxAngularSpeedRadPerSec;

    SpeedProfile(String wireName, double maxLinearSpeedMetersPerSec, double maxAngularSpeedRadPerSec) {
        m_wireName = wireName;
        m_maxLinearSpeedMetersPerSec = maxLinearSpeedMetersPerSec;
        m_maxAngularSpeedRadPerSec = maxAngularSpeedRadPerSec;
    }

    public String getWireName() {
        return m_wireName;
    }

    public double getMaxLinearSpeedMetersPerSec() {
        return m_maxLinearSpeedMetersPerSec;
    }

    public double getMaxAngularSpeedRadPerSec() {
        return m_maxAngularSpeedRadPerSec;
    }

    public static SpeedProfile fromWireName(String raw, SpeedProfile fallback) {
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        String normalized = raw.trim().toLowerCase();
        for (SpeedProfile profile : values()) {
            if (profile.m_wireName.equals(normalized)) {
                return profile;
            }
        }
        return fallback;
    }
}
