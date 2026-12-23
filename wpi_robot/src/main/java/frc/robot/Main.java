package frc.robot;

import edu.wpi.first.wpilibj.RobotBase;

/**
 * Entry point for the WPILib MAXSwerve robot simulation.
 * Do not add any static initialization to this class.
 */
public final class Main {
    private Main() {}

    public static void main(String... args) {
        RobotBase.startRobot(Robot::new);
    }
}
