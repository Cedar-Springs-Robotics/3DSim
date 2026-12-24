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
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.util.HashSet;
import java.util.Set;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * End-to-end live NT4 server/client integration test verifying 50 Hz telemetry publishing,
 * remote drive inputs, mode switching, monotonic & reconnecting reset/command sequences,
 * and clean port release on close().
 */
class NetworkTablesIntegrationTest {
    private static final long kPollTimeoutMs = 3000L;
    private static final long kPollIntervalMs = 10L;

    private NetworkTableInstance m_serverInst;
    private NetworkTableInstance m_clientInst;
    private NetworkTablesPublisher m_ntBridge;
    private Robot m_robot;
    private int m_nt4Port;
    private int m_nt3Port;

    @BeforeAll
    static void initHal() {
        assertTrue(HAL.initialize(500, 0), "WPILib HAL must initialize in simulation");
    }

    @BeforeEach
    void setUp() throws IOException, InterruptedException {
        m_nt4Port = findFreePort();
        m_nt3Port = findFreePort();
        while (m_nt3Port == m_nt4Port) {
            m_nt3Port = findFreePort();
        }

        m_serverInst = NetworkTableInstance.create();
        m_ntBridge = new NetworkTablesPublisher(
            m_serverInst,
            "",
            "127.0.0.1",
            m_nt3Port,
            m_nt4Port,
            "",
            true
        );
        m_robot = new Robot(m_ntBridge);
        m_robot.robotInit();

        m_clientInst = NetworkTableInstance.create();
        m_clientInst.setServer("127.0.0.1", m_nt4Port);
        m_clientInst.startClient4("junit-nt4-client");

        waitUntil(m_clientInst::isConnected, kPollTimeoutMs, "NT4 client connect on port " + m_nt4Port);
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
        BooleanSubscriber fieldRelSub = sim.getBooleanTopic("robot/fieldRelative").subscribe(true, rate50Hz);
        StringSubscriber driveModeSub = sim.getStringTopic("robot/driveMode").subscribe("", rate50Hz);
        StringSubscriber modeSub = sim.getStringTopic("robot/mode").subscribe("", rate50Hz);
        DoubleSubscriber heartbeatSub = sim.getDoubleTopic("robot/heartbeat").subscribe(0.0, rate50Hz, sendAll);
        DoubleSubscriber[] modAngleSubs = new DoubleSubscriber[4];
        DoubleSubscriber[] modSpeedSubs = new DoubleSubscriber[4];
        for (int i = 0; i < 4; i++) {
            modAngleSubs[i] = sim.getDoubleTopic("modules/" + i + "/angle").subscribe(-999.0, rate50Hz);
            modSpeedSubs[i] = sim.getDoubleTopic("modules/" + i + "/speed").subscribe(-999.0, rate50Hz);
        }

        // Control publishers
        DoublePublisher inVxPub = sim.getDoubleTopic("input/vx").publish();
        DoublePublisher inVyPub = sim.getDoubleTopic("input/vy").publish();
        DoublePublisher inOmegaPub = sim.getDoubleTopic("input/omega").publish();
        BooleanPublisher inFieldRelPub = sim.getBooleanTopic("input/fieldRelative").publish();
        DoublePublisher resetPub = sim.getDoubleTopic("control/reset").publish();
        DoublePublisher resetXPub = sim.getDoubleTopic("control/resetX").publish();
        DoublePublisher resetYPub = sim.getDoubleTopic("control/resetY").publish();
        DoublePublisher resetHeadingPub = sim.getDoubleTopic("control/resetHeading").publish();
        StringPublisher modePub = sim.getStringTopic("control/mode").publish();

        try {
            // 0. Verify Robot defaults to "physics" mode & "swerve-robot" (fieldRelative=false) out of the box
            assertEquals("physics", m_robot.getMode(), "Robot should default to physics mode");
            assertEquals(DriveMode.SWERVE_ROBOT, m_robot.getDriveMode(), "Robot should default to SWERVE_ROBOT");
            assertFalse(m_robot.isFieldRelative(), "Robot should default to fieldRelative=false");
            tickUntil(
                () -> "physics".equals(modeSub.get())
                    && "swerve-robot".equals(driveModeSub.get())
                    && !fieldRelSub.get(),
                kPollTimeoutMs,
                "default mode=physics & driveMode=swerve-robot telemetry"
            );
            assertEquals("physics", modeSub.get(), "Published default mode should be physics");
            assertEquals("swerve-robot", driveModeSub.get(), "Published default driveMode should be swerve-robot");
            assertFalse(fieldRelSub.get(), "Published default fieldRelative should be false");

            // 1. Run 25 real-time 50 Hz ticks (~500 ms) while commanding diagonal + rotation drive
            inVxPub.set(2.0);
            inVyPub.set(1.0);
            inOmegaPub.set(0.8);
            inFieldRelPub.set(true);
            modePub.set("physics");
            m_clientInst.flush();

            // Wait for client inputs to propagate to server before ticking
            tickUntil(() -> "physics".equals(m_robot.getMode()), kPollTimeoutMs, "mode=physics propagation");

            Set<Double> observedHeartbeats = new HashSet<>();
            for (int tick = 0; tick < 25; tick++) {
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
                Thread.sleep(20);
                for (TimestampedDouble sample : heartbeatSub.readQueue()) {
                    observedHeartbeats.add(sample.value);
                }
            }

            waitUntil(() -> {
                for (TimestampedDouble sample : heartbeatSub.readQueue()) {
                    observedHeartbeats.add(sample.value);
                }
                return observedHeartbeats.size() >= 18 && "physics".equals(modeSub.get()) && xSub.get() > 2.4;
            }, kPollTimeoutMs, "50 Hz telemetry delivery");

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

            tickUntil(
                () -> Math.abs(xSub.get() - 6.5) < 1e-2
                    && Math.abs(ySub.get() - 3.25) < 1e-2
                    && Math.abs(headingSub.get() - 90.0) < 1e-1
                    && !fieldRelSub.get()
                    && "visual".equals(modeSub.get()),
                kPollTimeoutMs,
                "reset pose and visual mode propagation"
            );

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
            tickUntil(() -> ySub.get() > 3.4, kPollTimeoutMs, "drive away without repeat reset");
            assertTrue(ySub.get() > 3.4, "Robot should drive away without repeated reset on same counter, y=" + ySub.get());
        } finally {
            xSub.close();
            ySub.close();
            headingSub.close();
            vxSub.close();
            vySub.close();
            omegaSub.close();
            fieldRelSub.close();
            driveModeSub.close();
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

        // Telemetry subscribers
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

        // Control publishers
        StringPublisher driveModePub = sim.getStringTopic("control/driveMode").publish();
        StringPublisher speedProfilePub = sim.getStringTopic("control/speedProfile").publish();
        DoublePublisher leftTrackPub = sim.getDoubleTopic("input/leftTrack").publish();
        DoublePublisher rightTrackPub = sim.getDoubleTopic("input/rightTrack").publish();
        StringPublisher autonSelPub = sim.getStringTopic("auton/selected").publish();
        StringPublisher matchCmdPub = sim.getStringTopic("match/command").publish();
        DoublePublisher matchCmdSeqPub = sim.getDoubleTopic("match/commandSeq").publish();
        StringPublisher scoringCmdPub = sim.getStringTopic("scoring/command").publish();
        DoublePublisher scoringCmdSeqPub = sim.getDoubleTopic("scoring/commandSeq").publish();
        DoublePublisher resetPub = sim.getDoubleTopic("control/reset").publish();
        DoublePublisher resetXPub = sim.getDoubleTopic("control/resetX").publish();
        DoublePublisher resetYPub = sim.getDoubleTopic("control/resetY").publish();
        DoublePublisher resetHeadingPub = sim.getDoubleTopic("control/resetHeading").publish();

        try {
            // 1. Switch to Tank + Turbo over live NT4 and spin in place
            driveModePub.set("tank");
            speedProfilePub.set("turbo");
            leftTrackPub.set(0.8);
            rightTrackPub.set(-0.8);
            m_clientInst.flush();

            tickUntil(
                () -> "tank".equals(driveModeSub.get())
                    && "turbo".equals(speedProfileSub.get())
                    && Math.abs(headingSub.get()) > 20.0,
                kPollTimeoutMs,
                "tank + turbo spin over NT4"
            );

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

            tickUntil(
                () -> "AUTON".equals(phaseSub.get()) && "one-piece-score".equals(autonSelSub.get()),
                kPollTimeoutMs,
                "start-auton propagation"
            );
            assertEquals("AUTON", phaseSub.get());
            assertEquals("one-piece-score", autonSelSub.get());
            assertTrue(timeRemSub.get() > 13.0 && timeRemSub.get() <= 15.0);
            assertFalse(autonStepSub.get().isBlank());

            for (int tick = 0; tick < 300; tick++) {
                m_robot.teleopPeriodic();
                m_robot.robotPeriodic();
                if (m_robot.getAutonEngine().isCompleted()) {
                    break;
                }
            }
            waitUntil(() -> Math.abs(totalScoreSub.get() - 7.0) < 1e-6, kPollTimeoutMs, "7 pt auton telemetry");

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

            tickUntil(() -> "TELEOP".equals(phaseSub.get()), kPollTimeoutMs, "start-teleop propagation");
            assertEquals("TELEOP", phaseSub.get());

            scoringCmdPub.set("intake");
            scoringCmdSeqPub.set(1.0);
            m_clientInst.flush();
            tickUntil(hasPieceSub::get, kPollTimeoutMs, "intake over NT4");
            assertTrue(hasPieceSub.get(), "Intake command over NT4 must set hasGamePiece=true");

            scoringCmdPub.set("score-amp");
            scoringCmdSeqPub.set(2.0);
            m_clientInst.flush();
            tickUntil(
                () -> !hasPieceSub.get() && Math.abs(ampCountSub.get() - 1.0) < 1e-6,
                kPollTimeoutMs,
                "score-amp over NT4"
            );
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

    @Test
    void closeReleasesNt4AndNt3ServerPorts() throws InterruptedException, IOException {
        // Close client & robot (which invokes NetworkTablesPublisher.close() -> stopServer())
        m_clientInst.stopClient();
        m_clientInst.close();
        m_clientInst = null;

        m_robot.close();
        m_robot = null;

        // Verify the NT4 port can now be rebound cleanly without stopping m_serverInst externally
        waitUntil(() -> canBindPort(m_nt4Port) && canBindPort(m_nt3Port), kPollTimeoutMs, "port release on close()");
        assertTrue(canBindPort(m_nt4Port), "NT4 port " + m_nt4Port + " must be released by close()");
        assertTrue(canBindPort(m_nt3Port), "NT3 port " + m_nt3Port + " must be released by close()");
    }

    private void tickUntil(BooleanSupplier condition, long timeoutMs, String description) throws InterruptedException {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (!condition.getAsBoolean() && System.currentTimeMillis() < deadline) {
            m_robot.teleopPeriodic();
            m_robot.robotPeriodic();
            Thread.sleep(kPollIntervalMs);
        }
        assertTrue(condition.getAsBoolean(), "Timed out waiting for: " + description);
    }

    private static void waitUntil(BooleanSupplier condition, long timeoutMs, String description)
        throws InterruptedException {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (!condition.getAsBoolean() && System.currentTimeMillis() < deadline) {
            Thread.sleep(kPollIntervalMs);
        }
        assertTrue(condition.getAsBoolean(), "Timed out waiting for: " + description);
    }

    private static boolean canBindPort(int port) {
        try (ServerSocket socket = new ServerSocket()) {
            socket.setReuseAddress(true);
            socket.bind(new InetSocketAddress("127.0.0.1", port));
            return true;
        } catch (IOException ex) {
            return false;
        }
    }

    private static int findFreePort() throws IOException {
        try (ServerSocket socket = new ServerSocket(0)) {
            socket.setReuseAddress(true);
            return socket.getLocalPort();
        }
    }
}
