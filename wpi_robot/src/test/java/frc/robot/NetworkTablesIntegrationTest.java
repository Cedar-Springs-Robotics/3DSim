package frc.robot;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import edu.wpi.first.hal.HAL;
import edu.wpi.first.networktables.BooleanPublisher;
import edu.wpi.first.networktables.BooleanSubscriber;
import edu.wpi.first.networktables.DoublePublisher;
import edu.wpi.first.networktables.DoubleSubscriber;
import edu.wpi.first.networktables.NetworkTable;
import edu.wpi.first.networktables.NetworkTableInstance;
import edu.wpi.first.networktables.PubSubOption;
import edu.wpi.first.networktables.StringPublisher;
import edu.wpi.first.networktables.StringSubscriber;
import edu.wpi.first.networktables.TimestampedDouble;
import java.io.IOException;
import java.net.ServerSocket;
import java.util.HashSet;
import java.util.Set;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * End-to-end live NT4 server/client integration test verifying 50 Hz telemetry publishing,
 * remote drive inputs, mode switching, and monotonic reset commands.
 */
class NetworkTablesIntegrationTest {
    private NetworkTableInstance m_serverInst;
    private NetworkTableInstance m_clientInst;
    private NetworkTablesPublisher m_ntBridge;
    private Robot m_robot;

    @BeforeAll
    static void initHal() {
        assertTrue(HAL.initialize(500, 0), "WPILib HAL must initialize in simulation");
    }

    @BeforeEach
    void setUp() throws IOException, InterruptedException {
        int nt4Port = findFreePort();
        int nt3Port = findFreePort();

        m_serverInst = NetworkTableInstance.create();
        m_ntBridge = new NetworkTablesPublisher(
            m_serverInst,
            "",
            "127.0.0.1",
            nt3Port,
            nt4Port,
            "",
            true
        );
        m_robot = new Robot(m_ntBridge);
        m_robot.robotInit();

        m_clientInst = NetworkTableInstance.create();
        m_clientInst.setServer("127.0.0.1", nt4Port);
        m_clientInst.startClient4("junit-nt4-client");

        // Wait up to 3 seconds for real NT4 WebSocket handshake over loopback
        long deadline = System.currentTimeMillis() + 3000;
        while (!m_clientInst.isConnected() && System.currentTimeMillis() < deadline) {
            Thread.sleep(20);
        }
        assertTrue(m_clientInst.isConnected(), "NT4 client must connect to live NT4 server on port " + nt4Port);
    }

    @AfterEach
    void tearDown() {
        if (m_clientInst != null) {
            m_clientInst.stopClient();
            m_clientInst.close();
        }
        if (m_robot != null) {
            m_robot.close();
        }
        if (m_serverInst != null) {
            m_serverInst.stopServer();
            m_serverInst.close();
        }
    }

    @Test
    void publishes50HzTelemetryAndHandlesDriveModeAndReset() throws InterruptedException {
        NetworkTable sim = m_clientInst.getTable("sim");
        PubSubOption rate50Hz = PubSubOption.periodic(0.02);
        PubSubOption sendAll = PubSubOption.sendAll(true);

        // Telemetry subscribers
        DoubleSubscriber xSub = sim.getDoubleTopic("robot/x").subscribe(-1.0, rate50Hz);
        DoubleSubscriber ySub = sim.getDoubleTopic("robot/y").subscribe(-1.0, rate50Hz);
        DoubleSubscriber headingSub = sim.getDoubleTopic("robot/heading").subscribe(-999.0, rate50Hz);
        DoubleSubscriber vxSub = sim.getDoubleTopic("robot/vx").subscribe(0.0, rate50Hz);
        DoubleSubscriber vySub = sim.getDoubleTopic("robot/vy").subscribe(0.0, rate50Hz);
        DoubleSubscriber omegaSub = sim.getDoubleTopic("robot/omega").subscribe(0.0, rate50Hz);
        BooleanSubscriber fieldRelSub = sim.getBooleanTopic("robot/fieldRelative").subscribe(false, rate50Hz);
        StringSubscriber modeSub = sim.getStringTopic("robot/mode").subscribe("", rate50Hz);
        DoubleSubscriber heartbeatSub = sim.getDoubleTopic("robot/heartbeat").subscribe(0.0, rate50Hz, sendAll);
        DoubleSubscriber[] modAngleSubs = new DoubleSubscriber[4];
        DoubleSubscriber[] modSpeedSubs = new DoubleSubscriber[4];
        for (int i = 0; i < 4; i++) {
            modAngleSubs[i] = sim.getDoubleTopic("modules/" + i + "/angle").subscribe(-999.0, rate50Hz);
            modSpeedSubs[i] = sim.getDoubleTopic("modules/" + i + "/speed").subscribe(-999.0, rate50Hz);
        }

        // Control publishers
        DoublePublisher inVxPub = sim.getDoubleTopic("input/vx").publish(rate50Hz);
        DoublePublisher inVyPub = sim.getDoubleTopic("input/vy").publish(rate50Hz);
        DoublePublisher inOmegaPub = sim.getDoubleTopic("input/omega").publish(rate50Hz);
        BooleanPublisher inFieldRelPub = sim.getBooleanTopic("input/fieldRelative").publish(rate50Hz);
        DoublePublisher resetPub = sim.getDoubleTopic("control/reset").publish(rate50Hz);
        DoublePublisher resetXPub = sim.getDoubleTopic("control/resetX").publish(rate50Hz);
        DoublePublisher resetYPub = sim.getDoubleTopic("control/resetY").publish(rate50Hz);
        DoublePublisher resetHeadingPub = sim.getDoubleTopic("control/resetHeading").publish(rate50Hz);
        StringPublisher modePub = sim.getStringTopic("control/mode").publish(rate50Hz);

        try {
            // 1. Run 25 real-time 50 Hz ticks (~500 ms) while commanding diagonal + rotation drive
            inVxPub.set(2.0);
            inVyPub.set(1.0);
            inOmegaPub.set(0.8);
            inFieldRelPub.set(true);
            modePub.set("physics");
            m_clientInst.flush();

            Set<Double> observedHeartbeats = new HashSet<>();
            for (int tick = 0; tick < 25; tick++) {
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
                Thread.sleep(20);
                for (TimestampedDouble sample : heartbeatSub.readQueue()) {
                    observedHeartbeats.add(sample.value);
                }
            }

            // Allow final frame to arrive at client
            Thread.sleep(40);
            for (TimestampedDouble sample : heartbeatSub.readQueue()) {
                observedHeartbeats.add(sample.value);
            }

            // Verify 50 Hz telemetry delivery (expect nearly all 25 heartbeats received)
            assertTrue(
                observedHeartbeats.size() >= 18,
                "Expected >= 18 distinct 50 Hz heartbeat frames over 25 ticks, got " + observedHeartbeats.size()
            );
            assertTrue(heartbeatSub.get() >= 0.45, "Heartbeat should advance monotonically, got " + heartbeatSub.get());

            // Verify pose, velocity, mode, fieldRelative, and all 4 modules updated over NT4
            assertTrue(xSub.get() > 2.4, "Robot X should advance from 2.0, got " + xSub.get());
            assertTrue(ySub.get() > 4.25, "Robot Y should advance from 4.115, got " + ySub.get());
            assertTrue(headingSub.get() > 5.0, "Robot heading should increase CCW, got " + headingSub.get());
            assertTrue(vxSub.get() > 0.5, "Published vx should be positive, got " + vxSub.get());
            assertTrue(vySub.get() > 0.2, "Published vy should be positive, got " + vySub.get());
            assertTrue(omegaSub.get() > 10.0, "Published omega (deg/s) should be positive, got " + omegaSub.get());
            assertTrue(fieldRelSub.get(), "Published fieldRelative should be true");
            assertEquals("physics", modeSub.get(), "Published mode should reflect /sim/control/mode");

            for (int i = 0; i < 4; i++) {
                assertTrue(Math.abs(modSpeedSubs[i].get()) > 0.5, "Module " + i + " speed should be nonzero");
                assertTrue(modAngleSubs[i].get() > -181.0 && modAngleSubs[i].get() < 181.0,
                    "Module " + i + " angle should be valid degrees");
            }

            // 2. Test /sim/input/fieldRelative=false and /sim/control/reset command
            inVxPub.set(0.0);
            inVyPub.set(0.0);
            inOmegaPub.set(0.0);
            inFieldRelPub.set(false);
            resetXPub.set(6.5);
            resetYPub.set(3.25);
            resetHeadingPub.set(90.0);
            resetPub.set(1.0);
            modePub.set("visual");
            m_clientInst.flush();

            for (int tick = 0; tick < 5; tick++) {
                Thread.sleep(20);
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
            }
            Thread.sleep(40);

            assertEquals(6.5, xSub.get(), 1e-2, "Reset should set robot X to resetX");
            assertEquals(3.25, ySub.get(), 1e-2, "Reset should set robot Y to resetY");
            assertEquals(90.0, headingSub.get(), 1e-1, "Reset should set robot heading to resetHeading");
            assertEquals(0.0, vxSub.get(), 1e-3, "Reset should zero vx");
            assertEquals(0.0, vySub.get(), 1e-3, "Reset should zero vy");
            assertEquals(0.0, omegaSub.get(), 1e-3, "Reset should zero omega");
            assertFalse(fieldRelSub.get(), "fieldRelative should update to false");
            assertEquals("visual", modeSub.get(), "mode should switch back to visual");

            // 3. Verify same reset counter does NOT re-trigger reset while driving
            inVxPub.set(2.0);
            m_clientInst.flush();
            for (int tick = 0; tick < 15; tick++) {
                Thread.sleep(20);
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
            }
            Thread.sleep(40);
            // Robot-relative +vx at 90 deg moves in field +Y
            assertTrue(ySub.get() > 3.4, "Robot should drive away without repeated reset on same counter, y=" + ySub.get());
        } finally {
            xSub.close();
            ySub.close();
            headingSub.close();
            vxSub.close();
            vySub.close();
            omegaSub.close();
            fieldRelSub.close();
            modeSub.close();
            heartbeatSub.close();
            for (int i = 0; i < 4; i++) {
                modAngleSubs[i].close();
                modSpeedSubs[i].close();
            }
            inVxPub.close();
            inVyPub.close();
            inOmegaPub.close();
            inFieldRelPub.close();
            resetPub.close();
            resetXPub.close();
            resetYPub.close();
            resetHeadingPub.close();
            modePub.close();
        }
    }

    @Test
    void publishesAndHandlesMultiDriveAutonAndScoringOverLiveNt4() throws InterruptedException {
        NetworkTable sim = m_clientInst.getTable("sim");
        PubSubOption rate50Hz = PubSubOption.periodic(0.02);
        PubSubOption sendAll = PubSubOption.sendAll(true);

        // New telemetry subscribers
        StringSubscriber driveModeSub = sim.getStringTopic("robot/driveMode").subscribe("", rate50Hz);
        StringSubscriber speedProfileSub = sim.getStringTopic("robot/speedProfile").subscribe("", rate50Hz);
        DoubleSubscriber headingSub = sim.getDoubleTopic("robot/heading").subscribe(0.0, rate50Hz);
        DoubleSubscriber[] modAngleSubs = new DoubleSubscriber[4];
        for (int i = 0; i < 4; i++) {
            modAngleSubs[i] = sim.getDoubleTopic("modules/" + i + "/angle").subscribe(-999.0, rate50Hz);
        }
        StringSubscriber phaseSub = sim.getStringTopic("match/phase").subscribe("", rate50Hz);
        DoubleSubscriber timeRemSub = sim.getDoubleTopic("match/timeRemaining").subscribe(-1.0, rate50Hz);
        StringSubscriber autonSelSub = sim.getStringTopic("match/autonSelected").subscribe("", rate50Hz);
        StringSubscriber autonStepSub = sim.getStringTopic("match/autonStep").subscribe("", rate50Hz);
        BooleanSubscriber hasPieceSub = sim.getBooleanTopic("scoring/hasGamePiece").subscribe(false, rate50Hz);
        DoubleSubscriber totalScoreSub = sim.getDoubleTopic("scoring/totalScore").subscribe(-1.0, rate50Hz);
        DoubleSubscriber autoScoreSub = sim.getDoubleTopic("scoring/autoScore").subscribe(-1.0, rate50Hz);
        DoubleSubscriber teleopScoreSub = sim.getDoubleTopic("scoring/teleopScore").subscribe(-1.0, rate50Hz);
        DoubleSubscriber speakerCountSub = sim.getDoubleTopic("scoring/speakerCount").subscribe(-1.0, rate50Hz);
        DoubleSubscriber ampCountSub = sim.getDoubleTopic("scoring/ampCount").subscribe(-1.0, rate50Hz);
        BooleanSubscriber leaveBonusSub = sim.getBooleanTopic("scoring/leaveBonus").subscribe(false, rate50Hz);
        StringSubscriber lastEventSub = sim.getStringTopic("scoring/lastEvent").subscribe("", rate50Hz, sendAll);
        DoubleSubscriber lastEventSeqSub = sim.getDoubleTopic("scoring/lastEventSeq").subscribe(-1.0, rate50Hz, sendAll);

        // New control publishers
        StringPublisher driveModePub = sim.getStringTopic("control/driveMode").publish(rate50Hz);
        StringPublisher speedProfilePub = sim.getStringTopic("control/speedProfile").publish(rate50Hz);
        DoublePublisher leftTrackPub = sim.getDoubleTopic("input/leftTrack").publish(rate50Hz);
        DoublePublisher rightTrackPub = sim.getDoubleTopic("input/rightTrack").publish(rate50Hz);
        StringPublisher autonSelPub = sim.getStringTopic("auton/selected").publish(rate50Hz);
        StringPublisher matchCmdPub = sim.getStringTopic("match/command").publish(rate50Hz);
        DoublePublisher matchCmdSeqPub = sim.getDoubleTopic("match/commandSeq").publish(rate50Hz);
        StringPublisher scoringCmdPub = sim.getStringTopic("scoring/command").publish(rate50Hz);
        DoublePublisher scoringCmdSeqPub = sim.getDoubleTopic("scoring/commandSeq").publish(rate50Hz);
        DoublePublisher resetPub = sim.getDoubleTopic("control/reset").publish(rate50Hz);
        DoublePublisher resetXPub = sim.getDoubleTopic("control/resetX").publish(rate50Hz);
        DoublePublisher resetYPub = sim.getDoubleTopic("control/resetY").publish(rate50Hz);
        DoublePublisher resetHeadingPub = sim.getDoubleTopic("control/resetHeading").publish(rate50Hz);

        try {
            // 1. Switch to Tank + Turbo over live NT4 and spin in place
            driveModePub.set("tank");
            speedProfilePub.set("turbo");
            leftTrackPub.set(0.8);
            rightTrackPub.set(-0.8);
            m_clientInst.flush();

            for (int tick = 0; tick < 20; tick++) {
                Thread.sleep(20);
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
            }
            Thread.sleep(40);

            assertEquals("tank", driveModeSub.get());
            assertEquals("turbo", speedProfileSub.get());
            assertTrue(Math.abs(headingSub.get()) > 20.0, "Tank spin should change heading, got " + headingSub.get());
            for (int i = 0; i < 4; i++) {
                assertEquals(0.0, modAngleSubs[i].get(), 1.0, "Tank mode must keep module " + i + " at 0 deg");
            }

            // 2. Start "one-piece-score" Auton over live NT4 and verify score + events publish
            leftTrackPub.set(0.0);
            rightTrackPub.set(0.0);
            autonSelPub.set("one-piece-score");
            matchCmdPub.set("start-auton");
            matchCmdSeqPub.set(1.0);
            m_clientInst.flush();

            // Wait a couple ticks for command to arrive over loopback NT4, then run fast simulation ticks
            for (int tick = 0; tick < 5; tick++) {
                Thread.sleep(20);
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
            }
            assertEquals("AUTON", phaseSub.get());
            assertEquals("one-piece-score", autonSelSub.get());
            assertTrue(timeRemSub.get() > 14.0 && timeRemSub.get() <= 15.0);
            assertFalse(autonStepSub.get().isBlank());

            for (int tick = 0; tick < 300; tick++) {
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
                if (m_robot.getAutonEngine().isCompleted()) {
                    break;
                }
            }
            Thread.sleep(50);

            assertEquals(7.0, totalScoreSub.get(), 1e-6, "one-piece-score should reach 7 pts over NT4");
            assertEquals(7.0, autoScoreSub.get(), 1e-6);
            assertEquals(1.0, speakerCountSub.get(), 1e-6);
            assertTrue(leaveBonusSub.get());
            assertTrue(lastEventSeqSub.get() >= 2.0);
            assertFalse(lastEventSub.get().isBlank());

            // 3. Switch to TELEOP, move next to Blue Amp, intake & score Amp over live NT4
            matchCmdPub.set("start-teleop");
            matchCmdSeqPub.set(2.0);
            resetXPub.set(2.4);
            resetYPub.set(7.4);
            resetHeadingPub.set(90.0);
            resetPub.set(1.0);
            m_clientInst.flush();
            for (int tick = 0; tick < 5; tick++) {
                Thread.sleep(20);
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
            }
            assertEquals("TELEOP", phaseSub.get());

            scoringCmdPub.set("intake");
            scoringCmdSeqPub.set(1.0);
            m_clientInst.flush();
            for (int tick = 0; tick < 4; tick++) {
                Thread.sleep(20);
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
            }
            assertTrue(hasPieceSub.get(), "Intake command over NT4 must set hasGamePiece=true");

            scoringCmdPub.set("score-amp");
            scoringCmdSeqPub.set(2.0);
            m_clientInst.flush();
            for (int tick = 0; tick < 4; tick++) {
                Thread.sleep(20);
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
            }
            assertFalse(hasPieceSub.get(), "Amp score should consume Note");
            assertEquals(1.0, ampCountSub.get(), 1e-6);
            assertEquals(1.0, teleopScoreSub.get(), 1e-6);
            assertEquals(8.0, totalScoreSub.get(), 1e-6);
            assertEquals("+1 TELEOP AMP!", lastEventSub.get());
        } finally {
            driveModeSub.close();
            speedProfileSub.close();
            headingSub.close();
            for (int i = 0; i < 4; i++) {
                modAngleSubs[i].close();
            }
            phaseSub.close();
            timeRemSub.close();
            autonSelSub.close();
            autonStepSub.close();
            hasPieceSub.close();
            totalScoreSub.close();
            autoScoreSub.close();
            teleopScoreSub.close();
            speakerCountSub.close();
            ampCountSub.close();
            leaveBonusSub.close();
            lastEventSub.close();
            lastEventSeqSub.close();
            driveModePub.close();
            speedProfilePub.close();
            leftTrackPub.close();
            rightTrackPub.close();
            autonSelPub.close();
            matchCmdPub.close();
            matchCmdSeqPub.close();
            scoringCmdPub.close();
            scoringCmdSeqPub.close();
            resetPub.close();
            resetXPub.close();
            resetYPub.close();
            resetHeadingPub.close();
        }
    }

    private static int findFreePort() throws IOException {
        try (ServerSocket socket = new ServerSocket(0)) {
            socket.setReuseAddress(true);
            return socket.getLocalPort();
        }
    }
}
