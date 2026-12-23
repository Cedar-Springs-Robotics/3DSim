package frc.robot;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.math.kinematics.ChassisSpeeds;
import edu.wpi.first.math.kinematics.SwerveModuleState;
import org.junit.jupiter.api.Test;

/**
 * Verifies all 4 WPILib Autonomous routines, exact expected scores (2, 7, 12, 9 pts),
 * full AUTON -> TELEOP -> FINISHED match lifecycle, and manual intake/Speaker/Amp scoring rules.
 */
class AutonAndMatchScoringTest {
    private static final double DT = Constants.Simulation.kUpdatePeriodSeconds;

    private static void runAutonToCompletion(
        String routineId,
        SpeedProfile speedProfile,
        SwerveSim swerveSim,
        MatchScoringEngine matchEngine,
        AutonEngine autonEngine
    ) {
        swerveSim.setSpeedProfile(speedProfile);
        assertTrue(autonEngine.selectRoutine(routineId), "Routine must be valid: " + routineId);
        matchEngine.startAuton();
        autonEngine.startSelected(swerveSim, matchEngine);

        // Simulate full 15.0 s AUTON (750 ticks at 50 Hz)
        for (int tick = 0; tick < 750; tick++) {
            ChassisSpeeds cmd = autonEngine.step(swerveSim.getPose(), matchEngine, DT);
            swerveSim.drive(cmd.vxMetersPerSecond, cmd.vyMetersPerSecond, cmd.omegaRadiansPerSecond, true, DT);
            boolean autonEnded = matchEngine.update(DT, swerveSim.getPose());
            if (autonEnded) {
                autonEngine.stop();
                break;
            }
        }
    }

    @Test
    void mobilityAutonEarnsExactly2Points() {
        SwerveSim swerve = new SwerveSim(Constants.Swerve.kDriveKinematics);
        MatchScoringEngine match = new MatchScoringEngine();
        AutonEngine auton = new AutonEngine();

        swerve.setSpeedProfile(SpeedProfile.STANDARD);
        auton.selectRoutine(AutonEngine.kRoutineMobility);
        match.startAuton();
        auton.startSelected(swerve, match);

        double maxObservedWheelSpeed = 0.0;
        boolean finishedBeforeTimeout = false;
        for (int tick = 0; tick < 750; tick++) {
            ChassisSpeeds cmd = auton.step(swerve.getPose(), match, DT);
            SwerveModuleState[] states = swerve.drive(
                cmd.vxMetersPerSecond, cmd.vyMetersPerSecond, cmd.omegaRadiansPerSecond, true, DT
            );
            for (SwerveModuleState s : states) {
                maxObservedWheelSpeed = Math.max(maxObservedWheelSpeed, Math.abs(s.speedMetersPerSecond));
            }
            match.update(DT, swerve.getPose());
            if (auton.isCompleted()) {
                finishedBeforeTimeout = true;
                break;
            }
        }

        assertTrue(finishedBeforeTimeout, "Mobility auton must finish before 15 s");
        assertTrue(maxObservedWheelSpeed > 1.5, "Swerve wheels must physically drive during auton");
        assertTrue(swerve.getPose().getX() >= 4.4, "Robot should reach ~4.6 m, got " + swerve.getPose().getX());
        assertEquals(2, match.getTotalScore());
        assertEquals(2, match.getAutoScore());
        assertEquals(0, match.getTeleopScore());
        assertEquals(0, match.getSpeakerCount());
        assertEquals(0, match.getAmpCount());
        assertTrue(match.hasLeaveBonus());
    }

    @Test
    void onePieceScoreAutonEarnsExactly7Points() {
        SwerveSim swerve = new SwerveSim(Constants.Swerve.kDriveKinematics);
        MatchScoringEngine match = new MatchScoringEngine();
        AutonEngine auton = new AutonEngine();

        runAutonToCompletion(AutonEngine.kRoutineOnePieceScore, SpeedProfile.STANDARD, swerve, match, auton);

        assertEquals(7, match.getTotalScore(), "1-Piece Score & Leave must score 5 + 2 = 7 pts");
        assertEquals(7, match.getAutoScore());
        assertEquals(0, match.getTeleopScore());
        assertEquals(1, match.getSpeakerCount());
        assertEquals(0, match.getAmpCount());
        assertTrue(match.hasLeaveBonus());
        assertFalse(match.hasGamePiece());
        assertEquals(MatchScoringEngine.MatchPhase.FINISHED, match.getPhase());
    }

    @Test
    void twoPieceCenterAutonEarnsExactly12PointsIncludingOnRookieProfile() {
        for (SpeedProfile profile : new SpeedProfile[] {SpeedProfile.STANDARD, SpeedProfile.ROOKIE}) {
            SwerveSim swerve = new SwerveSim(Constants.Swerve.kDriveKinematics);
            MatchScoringEngine match = new MatchScoringEngine();
            AutonEngine auton = new AutonEngine();

            swerve.setSpeedProfile(profile);
            auton.selectRoutine(AutonEngine.kRoutineTwoPieceCenter);
            match.startAuton();
            auton.startSelected(swerve, match);

            assertTrue(match.hasGamePiece(), "2-Piece Center must start with preloaded Note");
            boolean sawPickupAfterFirstShot = false;
            boolean finishedInside15s = false;

            for (int tick = 0; tick < 750; tick++) {
                ChassisSpeeds cmd = auton.step(swerve.getPose(), match, DT);
                swerve.drive(cmd.vxMetersPerSecond, cmd.vyMetersPerSecond, cmd.omegaRadiansPerSecond, true, DT);
                match.update(DT, swerve.getPose());
                if (match.getSpeakerCount() == 1 && match.hasGamePiece()) {
                    sawPickupAfterFirstShot = true;
                }
                if (auton.isCompleted()) {
                    finishedInside15s = true;
                    break;
                }
            }

            assertTrue(finishedInside15s, "2-Piece Center must complete within 15 s on " + profile);
            assertTrue(sawPickupAfterFirstShot, "Must intake Center Note after 1st shot on " + profile);
            assertEquals(12, match.getTotalScore(), "2-Piece Center must earn 5 + 5 + 2 = 12 pts on " + profile);
            assertEquals(12, match.getAutoScore());
            assertEquals(2, match.getSpeakerCount());
            assertEquals(0, match.getAmpCount());
            assertTrue(match.hasLeaveBonus());
            assertFalse(match.hasGamePiece());
        }
    }

    @Test
    void ampSideAutoEarnsExactly9Points() {
        SwerveSim swerve = new SwerveSim(Constants.Swerve.kDriveKinematics);
        MatchScoringEngine match = new MatchScoringEngine();
        AutonEngine auton = new AutonEngine();

        swerve.setSpeedProfile(SpeedProfile.STANDARD);
        auton.selectRoutine(AutonEngine.kRoutineAmpSideAuto);
        match.startAuton();
        auton.startSelected(swerve, match);

        boolean finishedInside15s = false;
        for (int tick = 0; tick < 750; tick++) {
            ChassisSpeeds cmd = auton.step(swerve.getPose(), match, DT);
            swerve.drive(cmd.vxMetersPerSecond, cmd.vyMetersPerSecond, cmd.omegaRadiansPerSecond, true, DT);
            match.update(DT, swerve.getPose());
            if (auton.isCompleted()) {
                finishedInside15s = true;
                break;
            }
        }

        assertTrue(finishedInside15s, "Amp-Side Auto must complete within 15 s");
        assertEquals(9, match.getTotalScore(), "Amp-Side Auto must earn 2 (Amp) + 5 (Speaker) + 2 (Leave) = 9 pts");
        assertEquals(9, match.getAutoScore());
        assertEquals(1, match.getAmpCount());
        assertEquals(1, match.getSpeakerCount());
        assertTrue(match.hasLeaveBonus());
        assertFalse(match.hasGamePiece());
    }

    @Test
    void fullMatchTransitionsAutonToTeleopToFinished() {
        SwerveSim swerve = new SwerveSim(Constants.Swerve.kDriveKinematics);
        MatchScoringEngine match = new MatchScoringEngine();
        AutonEngine auton = new AutonEngine();

        auton.selectRoutine(AutonEngine.kRoutineMobility);
        match.startMatch();
        auton.startSelected(swerve, match);

        assertEquals(MatchScoringEngine.MatchPhase.AUTON, match.getPhase());
        assertEquals(15.0, match.getTimeRemainingSeconds(), 1e-6);

        // Run 15.0 s AUTON (750 ticks)
        for (int tick = 0; tick < 750; tick++) {
            ChassisSpeeds cmd = auton.step(swerve.getPose(), match, DT);
            swerve.drive(cmd.vxMetersPerSecond, cmd.vyMetersPerSecond, cmd.omegaRadiansPerSecond, true, DT);
            if (match.update(DT, swerve.getPose())) {
                auton.stop();
            }
        }

        assertEquals(MatchScoringEngine.MatchPhase.TELEOP, match.getPhase(), "Full match must transition to TELEOP");
        assertEquals(120.0, match.getTimeRemainingSeconds(), 1e-6);
        assertEquals(2, match.getAutoScore());
        assertEquals(2, match.getTotalScore());

        // Score a Teleop Speaker (+2) during TELEOP
        Pose2d nearBlueSpeaker = new Pose2d(1.5, 4.115, Rotation2d.fromDegrees(180.0));
        assertTrue(match.triggerIntake());
        assertTrue(match.tryShootSpeaker(nearBlueSpeaker));
        assertEquals(2, match.getTeleopScore());
        assertEquals(4, match.getTotalScore());
        assertEquals("+2 TELEOP SPEAKER!", match.getLastEvent());

        // Run remaining 120.0 s TELEOP (6000 ticks)
        for (int tick = 0; tick < 6000; tick++) {
            match.update(DT, nearBlueSpeaker);
        }

        assertEquals(MatchScoringEngine.MatchPhase.FINISHED, match.getPhase());
        assertEquals(0.0, match.getTimeRemainingSeconds(), 1e-6);
        assertEquals(4, match.getTotalScore());

        // Scoring must be rejected once FINISHED
        match.triggerIntake();
        assertFalse(match.tryShootSpeaker(nearBlueSpeaker), "Scoring must be rejected in FINISHED phase");
        assertEquals(4, match.getTotalScore());
    }

    @Test
    void manualIntakeSpeakerAndAmpScoringEnforcesRangeAndPhaseRules() {
        MatchScoringEngine match = new MatchScoringEngine();
        Pose2d midField = new Pose2d(8.0, 4.115, new Rotation2d());
        Pose2d nearBlueSpeaker = new Pose2d(2.0, 4.115, Rotation2d.fromDegrees(180.0));
        Pose2d nearRedSpeaker = new Pose2d(14.5, 4.115, new Rotation2d());
        Pose2d nearBlueAmp = new Pose2d(2.4, 7.2, Rotation2d.fromDegrees(90.0));
        Pose2d nearRedAmp = new Pose2d(14.06, 7.2, Rotation2d.fromDegrees(90.0));

        match.startTeleop();

        // Cannot shoot without a Note
        assertFalse(match.tryShootSpeaker(nearBlueSpeaker));
        assertFalse(match.tryScoreAmp(nearBlueAmp));

        // Intake Note -> out-of-range shots fail without losing Note
        assertTrue(match.handleScoringCommand("intake", midField));
        assertTrue(match.hasGamePiece());
        assertFalse(match.handleScoringCommand("shoot-speaker", midField));
        assertFalse(match.handleScoringCommand("score-amp", midField));
        assertTrue(match.hasGamePiece(), "Failed out-of-range shot must not consume Note");

        // Teleop Blue Speaker (+2)
        assertTrue(match.handleScoringCommand("shoot-speaker", nearBlueSpeaker));
        assertFalse(match.hasGamePiece());
        assertEquals(2, match.getTeleopScore());
        assertEquals(1, match.getSpeakerCount());
        assertEquals("+2 TELEOP SPEAKER!", match.getLastEvent());
        long seq1 = match.getLastEventSeq();

        // Teleop Red Speaker (+2)
        assertTrue(match.handleScoringCommand("preload", nearRedSpeaker));
        assertTrue(match.handleScoringCommand("shoot-speaker", nearRedSpeaker));
        assertEquals(4, match.getTeleopScore());
        assertEquals(2, match.getSpeakerCount());
        assertTrue(match.getLastEventSeq() > seq1);

        // Teleop Blue Amp (+1)
        assertTrue(match.handleScoringCommand("intake", nearBlueAmp));
        assertTrue(match.handleScoringCommand("score-amp", nearBlueAmp));
        assertEquals(5, match.getTeleopScore());
        assertEquals(1, match.getAmpCount());
        assertEquals("+1 TELEOP AMP!", match.getLastEvent());

        // Teleop Red Amp (+1)
        assertTrue(match.handleScoringCommand("intake", nearRedAmp));
        assertTrue(match.handleScoringCommand("score-amp", nearRedAmp));
        assertEquals(6, match.getTeleopScore());
        assertEquals(2, match.getAmpCount());
        assertEquals(6, match.getTotalScore());

        // Reset to STANDBY clears scores & timer while keeping lastEventSeq monotonic
        long seqBeforeReset = match.getLastEventSeq();
        match.resetToStandby();
        assertEquals(MatchScoringEngine.MatchPhase.STANDBY, match.getPhase());
        assertEquals(0.0, match.getTimeRemainingSeconds(), 1e-6);
        assertEquals(0, match.getTotalScore());
        assertEquals(0, match.getSpeakerCount());
        assertEquals(0, match.getAmpCount());
        assertFalse(match.hasGamePiece());
        assertFalse(match.hasLeaveBonus());
        assertEquals(seqBeforeReset, match.getLastEventSeq(), "lastEventSeq must remain monotonic across reset");
    }

    @Test
    void redAllianceLeaveBonusTriggersOnlyWhenCrossingRedLeaveLine() {
        MatchScoringEngine match = new MatchScoringEngine();
        match.startAuton();

        // Robot starts on Red half (x = 14.5 >= 8.23) — MUST NOT get instant Blue-side leave bonus
        Pose2d redStart = new Pose2d(14.5, 4.115, Rotation2d.fromDegrees(180.0));
        match.update(DT, redStart);
        assertFalse(match.hasLeaveBonus(), "Red robot at x=14.5 must NOT earn Blue Leave Bonus");
        assertEquals(0, match.getTotalScore());

        // Still inside Red starting zone (x = 13.5 > 13.16)
        match.update(DT, new Pose2d(13.5, 4.115, Rotation2d.fromDegrees(180.0)));
        assertFalse(match.hasLeaveBonus(), "Red robot at x=13.5 has not crossed 13.16 yet");

        // Cross Red leave line (x <= 13.16) -> +2 LEAVE BONUS!
        match.update(DT, new Pose2d(13.10, 4.115, Rotation2d.fromDegrees(180.0)));
        assertTrue(match.hasLeaveBonus(), "Red robot crossing x <= 13.16 must earn Leave Bonus");
        assertEquals(2, match.getAutoScore());
        assertEquals(2, match.getTotalScore());
        assertEquals("+2 LEAVE BONUS!", match.getLastEvent());
    }

    @Test
    void finishedPhaseRejectsIntakeAndPreload() {
        MatchScoringEngine match = new MatchScoringEngine();
        match.startAuton();
        for (int i = 0; i < 755; i++) {
            match.update(DT, Constants.Field.kDefaultStartPose);
        }
        assertEquals(MatchScoringEngine.MatchPhase.FINISHED, match.getPhase());

        assertFalse(match.triggerIntake(), "triggerIntake must return false in FINISHED phase");
        assertFalse(match.triggerPreload(), "triggerPreload must return false in FINISHED phase");
        assertFalse(match.handleScoringCommand("intake", Constants.Field.kDefaultStartPose));
        assertFalse(match.handleScoringCommand("preload", Constants.Field.kDefaultStartPose));
        assertFalse(match.hasGamePiece(), "hasGamePiece must remain false when intake/preload rejected in FINISHED");
    }

    @Test
    void autonMidRunSelectionDoesNotCorruptActiveRoutineLabel() {
        SwerveSim swerve = new SwerveSim(Constants.Swerve.kDriveKinematics);
        MatchScoringEngine match = new MatchScoringEngine();
        AutonEngine auton = new AutonEngine();

        assertTrue(auton.selectRoutine(AutonEngine.kRoutineOnePieceScore));
        match.startAuton();
        auton.startSelected(swerve, match);
        assertEquals(AutonEngine.kRoutineOnePieceScore, auton.getActiveRoutineId());

        // Change /sim/auton/selected mid-run to "mobility"
        assertTrue(auton.selectRoutine(AutonEngine.kRoutineMobility));
        assertEquals(AutonEngine.kRoutineMobility, auton.getSelectedRoutineId());
        assertEquals(
            AutonEngine.kRoutineOnePieceScore,
            auton.getActiveRoutineId(),
            "Active routine ID must stay isolated from mid-run selection change"
        );

        // Finish running one-piece-score: must still score 7 pts (not mobility's 2 pts)
        for (int tick = 0; tick < 750; tick++) {
            ChassisSpeeds cmd = auton.step(swerve.getPose(), match, DT);
            swerve.drive(cmd.vxMetersPerSecond, cmd.vyMetersPerSecond, cmd.omegaRadiansPerSecond, true, DT);
            boolean ended = match.update(DT, swerve.getPose());
            if (ended) {
                auton.finish();
                break;
            }
        }
        assertEquals(7, match.getTotalScore());
        assertEquals("Complete", auton.getCurrentStepLabel(), "Standalone auton completion must preserve Complete");
        assertEquals(AutonEngine.kRoutineOnePieceScore, auton.getActiveRoutineId());

        // After stop(), active falls back to newly selected routine ("mobility")
        auton.stop();
        assertEquals(AutonEngine.kRoutineMobility, auton.getActiveRoutineId());
        assertEquals("Standby", auton.getCurrentStepLabel());
    }

    @Test
    void autonWaypointTimeoutAbortsCleanlyWithoutPhantomAction() {
        SwerveSim swerve = new SwerveSim(Constants.Swerve.kDriveKinematics);
        MatchScoringEngine match = new MatchScoringEngine();
        AutonEngine auton = new AutonEngine();

        // one-piece-score starts with DRIVE_TO("Align to Blue Speaker") -> SHOOT_SPEAKER
        auton.selectRoutine(AutonEngine.kRoutineOnePieceScore);
        match.startAuton();
        auton.startSelected(swerve, match);

        // Hold robot frozen far away from target for > 8.0 s so step 0 times out
        Pose2d stuckOffTarget = new Pose2d(8.0, 4.115, Rotation2d.fromDegrees(0.0));
        for (int tick = 0; tick < 420; tick++) {
            auton.step(stuckOffTarget, match, DT);
        }

        assertTrue(auton.isAborted(), "Timed-out DRIVE_TO must abort routine cleanly");
        assertTrue(auton.isCompleted(), "Aborted routine must stop running");
        assertFalse(auton.isRunning());
        assertTrue(auton.getCurrentStepLabel().startsWith("Aborted:"), "Got label: " + auton.getCurrentStepLabel());
        assertEquals(0, match.getSpeakerCount(), "Must NOT execute phantom SHOOT_SPEAKER after timeout");
        assertTrue(match.hasGamePiece(), "Preloaded Note must not be consumed on aborted routine");
    }

    @Test
    void autonHandlesPlusMinus180DegHeadingWraparoundCleanly() {
        SwerveSim swerve = new SwerveSim(Constants.Swerve.kDriveKinematics);
        MatchScoringEngine match = new MatchScoringEngine();
        AutonEngine auton = new AutonEngine();

        // one-piece-score targets 180.0 deg at (1.35, 4.115). Start at -170 deg (10 deg across +/-180 seam).
        auton.selectRoutine(AutonEngine.kRoutineOnePieceScore);
        match.startAuton();
        auton.startSelected(swerve, match);
        swerve.resetPose(new Pose2d(1.35, 4.115, Rotation2d.fromDegrees(-170.0)));

        ChassisSpeeds cmd = auton.step(swerve.getPose(), match, DT);
        // Shortest path from -170 deg to +180 deg is -10 deg (CW, negative omega), NOT +350 deg!
        assertTrue(cmd.omegaRadiansPerSecond < 0.0, "Shortest wraparound from -170 to 180 must turn CW (negative)");
        assertTrue(
            Math.abs(cmd.omegaRadiansPerSecond) < 1.5,
            "Small 10 deg error across +/-180 seam must produce small omega, got " + cmd.omegaRadiansPerSecond
        );
    }
}
