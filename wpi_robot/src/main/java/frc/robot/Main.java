package frc.robot;

import edu.wpi.first.wpilibj.RobotBase;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Entry point for the WPILib MAXSwerve robot simulation.
 * Registers a JVM shutdown hook for clean SIGTERM termination of NT4 and HAL resources.
 */
public final class Main {
    private Main() {}

    public static void main(String... args) {
        AtomicReference<Robot> robotRef = new AtomicReference<>();
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            Robot robot = robotRef.get();
            if (robot != null) {
                try {
                    robot.endCompetition();
                } catch (Throwable ignored) {
                    // Best-effort competition shutdown on SIGTERM
                }
                try {
                    robot.close();
                } catch (Throwable ignored) {
                    // Best-effort NT4 & HAL resource cleanup
                }
            }
        }, "wpi-robot-shutdown"));

        RobotBase.startRobot(() -> {
            Robot robot = new Robot();
            robotRef.set(robot);
            return robot;
        });
    }
}
