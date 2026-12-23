package frc.robot;

/**
 * Supported drive modes on the 4-module REV MAXSwerve chassis.
 * Wire values match the locked NT4 /sim/control/driveMode and /sim/robot/driveMode contract.
 */
public enum DriveMode {
    SWERVE_FIELD("swerve-field", true),
    SWERVE_ROBOT("swerve-robot", false),
    ARCADE("arcade", false),
    TANK("tank", false);

    private final String m_wireName;
    private final boolean m_fieldRelative;

    DriveMode(String wireName, boolean fieldRelative) {
        m_wireName = wireName;
        m_fieldRelative = fieldRelative;
    }

    public String getWireName() {
        return m_wireName;
    }

    public boolean isFieldRelative() {
        return m_fieldRelative;
    }

    public boolean isSwerve() {
        return this == SWERVE_FIELD || this == SWERVE_ROBOT;
    }

    public boolean isDifferential() {
        return this == ARCADE || this == TANK;
    }

    public static DriveMode fromWireName(String raw, DriveMode fallback) {
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        String normalized = raw.trim().toLowerCase().replace('_', '-');
        for (DriveMode mode : values()) {
            if (mode.m_wireName.equals(normalized)) {
                return mode;
            }
        }
        return fallback;
    }
}
