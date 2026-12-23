package frc.robot;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import edu.wpi.first.hal.HAL;
import edu.wpi.first.networktables.DoublePublisher;
import edu.wpi.first.networktables.NetworkTable;
import edu.wpi.first.networktables.NetworkTableInstance;
import edu.wpi.first.networktables.PubSubOption;
import edu.wpi.first.wpilibj.DriverStation;
import edu.wpi.first.wpilibj.simulation.DriverStationSim;
import edu.wpi.first.wpilibj.simulation.JoystickSim;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Verifies XboxController(0) priority when nonzero and seamless fallback to NT4 /sim/input/*.
 */
class RobotInputFallbackTest {
    private NetworkTableInstance m_inst;
    private NetworkTablesPublisher m_nt;
    private Robot m_robot;

    @BeforeAll
    static void initHal() {
        assertTrue(HAL.initialize(500, 0));
    }

    @BeforeEach
    void setUp() {
        m_inst = NetworkTableInstance.create();
        m_nt = new NetworkTablesPublisher(m_inst, "", "127.0.0.1", 0, 0, "", false);
        m_robot = new Robot(m_nt);
        m_robot.robotInit();
    }

    @AfterEach
    void tearDown() {
        // Clear simulated joystick state
        JoystickSim joy = new JoystickSim(Constants.Driver.kControllerPort);
        joy.setAxisCount(0);
        joy.setButtonCount(0);
        joy.notifyNewData();
        DriverStationSim.notifyNewData();

        if (m_robot != null) {
            m_robot.close();
        }
        if (m_inst != null) {
            m_inst.close();
        }
    }

    @Test
    void prefersNonzeroXboxControllerAndFallsBackToNt4Input() {
        NetworkTable sim = m_inst.getTable("sim");
        DoublePublisher ntVx = sim.getDoubleTopic("input/vx").publish(PubSubOption.periodic(0.02));
        try {
            // 1. No joystick connected -> falls back to NT4 /sim/input/vx = +2.0 m/s
            ntVx.set(2.0);
            for (int i = 0; i < 25; i++) {
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
            }
            double xAfterNt = m_robot.getSwerveSim().getPose().getX();
            assertTrue(xAfterNt > 2.4, "Should drive +X via NT4 input when no joystick is connected, got " + xAfterNt);

            // 2. Connect XboxController(0) with nonzero reverse LeftY (+1.0 => -vx) -> overrides NT4
            JoystickSim joy = new JoystickSim(Constants.Driver.kControllerPort);
            joy.setAxisCount(6);
            joy.setButtonCount(10);
            joy.setRawAxis(1, 1.0); // XboxController leftY = +1.0 => -leftY = -1.0 (backward)
            joy.setRawAxis(0, 0.0);
            joy.setRawAxis(4, 0.0);
            joy.notifyNewData();
            DriverStationSim.notifyNewData();
            DriverStation.refreshData();

            for (int i = 0; i < 40; i++) {
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
            }
            double xAfterJoy = m_robot.getSwerveSim().getPose().getX();
            assertTrue(
                xAfterJoy < xAfterNt - 0.5,
                "Nonzero XboxController input should override NT4 input (before=" + xAfterNt + ", after=" + xAfterJoy + ")"
            );

            // 3. Release joystick to 0 -> seamlessly falls back to NT4 /sim/input/vx = +2.0 m/s
            joy.setRawAxis(1, 0.0);
            joy.notifyNewData();
            DriverStationSim.notifyNewData();
            DriverStation.refreshData();

            for (int i = 0; i < 60; i++) {
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
            }
            double xAfterRelease = m_robot.getSwerveSim().getPose().getX();
            assertTrue(
                xAfterRelease > xAfterJoy + 0.5,
                "Zeroed XboxController should fall back to NT4 input (before=" + xAfterJoy + ", after=" + xAfterRelease + ")"
            );
            assertEquals(125 * 0.02, m_robot.getSimTimeSeconds(), 1e-6);
        } finally {
            ntVx.close();
        }
    }
}
