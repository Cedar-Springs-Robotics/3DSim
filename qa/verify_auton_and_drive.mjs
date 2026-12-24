#!/usr/bin/env node
/**
 * Strict Browser QA, Live 50 Hz NT4 Multi-Drive, Autonomous & Match Scoring Verification,
 * Screenshot & Demo Video Capture Suite.
 *
 * Drives real Google Chrome (Apple Metal WebGL2) against live wpi_robot (50 Hz NT4) + web_sim.
 * Verifies:
 *  - All 4 Drive Modes (swerve-field, swerve-robot, arcade, tank) + 0°-locked differential wheels
 *  - Speed Profiles (rookie 2.5 m/s vs turbo 5.5 m/s) capping live NT4 velocity
 *  - Live WPILib Autonomous Routines (two-piece-center >= 12 pts, amp-side-auto ampCount >= 1)
 *  - Live Teleop Intake (Z), Shoot Speaker (X, +2), Score Amp (C, +1) + 3D visuals
 *  - 3 crisp 1280x720 screenshots + 1 live 10-15s H.264 MP4 & GIF demo clip
 *
 * Fails immediately on ANY console.error, pageerror, requestfailed, or assertion failure.
 */

import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_URL = process.env.WEB_URL || 'http://127.0.0.1:5173';
const VERIFY_ONLY = process.argv.includes('--verify-only') || process.env.QA_VERIFY_ONLY === '1';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MEDIA_DIR = path.join(REPO_ROOT, 'docs', 'media');
const RAW_VIDEO_DIR = path.join(REPO_ROOT, 'qa', 'videos-raw');
const KEYFRAME_DIR = path.join(REPO_ROOT, 'qa', 'keyframes');

if (!VERIFY_ONLY) {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  fs.mkdirSync(RAW_VIDEO_DIR, { recursive: true });
  fs.mkdirSync(KEYFRAME_DIR, { recursive: true });
}

function cleanupTempDirs() {
  if (process.env.QA_KEEP_TEMP === '1') return;
  for (const dir of [RAW_VIDEO_DIR, KEYFRAME_DIR]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`QA ASSERTION FAILED: ${msg}`);
  }
}

function wrapDeg(deg) {
  let d = (((deg + 180) % 360) + 360) % 360 - 180;
  if (d <= -180) d += 360;
  return d;
}

/**
 * Signed angle distance to 0° (or 180° modulo wheel inversion, though arcade/tank lock to 0°).
 */
function absZeroDegErr(deg) {
  return Math.abs(wrapDeg(deg));
}

function getChromeArgs() {
  const angleArgs =
    process.platform === 'darwin'
      ? ['--use-gl=angle', '--use-angle=metal']
      : ['--use-gl=angle', '--use-angle=swiftshader'];
  return [
    ...angleArgs,
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required',
  ];
}

function launchChrome() {
  const launchOpts = {
    headless: true,
    args: getChromeArgs(),
  };
  if (process.platform === 'darwin' || process.env.QA_CHROME_CHANNEL) {
    launchOpts.channel = process.env.QA_CHROME_CHANNEL || 'chrome';
  }
  return chromium.launch(launchOpts);
}

function attachStrictErrorListeners(page, label, errors) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`[${label}] console.error: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => {
    errors.push(`[${label}] pageerror: ${err.message || String(err)}`);
  });
  page.on('requestfailed', (req) => {
    const url = req.url();
    const failure = req.failure()?.errorText || 'unknown';
    if (failure.includes('ERR_ABORTED')) return;
    errors.push(`[${label}] requestfailed: ${url} (${failure})`);
  });
}

async function waitForLiveSim(page) {
  await page.waitForFunction(
    () => {
      const hook = window.__FRC_SIM__;
      if (!hook) return false;
      const st = hook.getState();
      return (
        st &&
        st.connection.connected === true &&
        st.connection.source === 'NT4 LIVE' &&
        st.connection.telemetryHz >= 25
      );
    },
    null,
    { timeout: 20000 }
  );
  await page.evaluate(() => window.__FRC_SIM__?.dismissOnboarding?.());
  await sleep(600);
  await page.mouse.click(640, 360);
}

async function getState(page) {
  return page.evaluate(() => window.__FRC_SIM__.getState());
}

async function getMatchState(page) {
  return page.evaluate(() => window.__FRC_SIM__.getMatchState());
}

async function stopDrive(page) {
  await page.evaluate(() => window.__FRC_SIM__.clearDriveInput());
}

async function driveToPose(
  page,
  tx,
  ty,
  tHeadingDeg = null,
  {
    posTol = 0.22,
    headingTol = 8,
    maxSpeed = 3.8,
    maxOmega = 3.4,
    timeoutMs = 7000,
    stopAtEnd = true,
  } = {}
) {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    const st = await getState(page);
    const pose =
      st.mode === 'physics'
        ? st.renderedPose
        : { wpiX: st.telemetry.x, wpiY: st.telemetry.y, headingDeg: st.telemetry.headingDeg };

    const dx = tx - pose.wpiX;
    const dy = ty - pose.wpiY;
    const dist = Math.hypot(dx, dy);

    let hErr = 0;
    if (tHeadingDeg !== null) {
      hErr = wrapDeg(tHeadingDeg - pose.headingDeg);
    }

    const headingOk = tHeadingDeg === null || Math.abs(hErr) <= headingTol;
    if (dist <= posTol && headingOk) {
      if (stopAtEnd) {
        await page.evaluate(() => window.__FRC_SIM__.setDriveInput(0, 0, 0));
        await sleep(120);
        await stopDrive(page);
      }
      return st;
    }

    const kpPos = 2.6;
    let vx = dx * kpPos;
    let vy = dy * kpPos;
    const spd = Math.hypot(vx, vy);
    if (spd > maxSpeed) {
      vx = (vx / spd) * maxSpeed;
      vy = (vy / spd) * maxSpeed;
    }

    let omega = 0;
    if (tHeadingDeg !== null) {
      omega = Math.max(-maxOmega, Math.min(maxOmega, ((hErr * Math.PI) / 180) * 3.8));
    }

    await page.evaluate(
      ([ivx, ivy, iom]) => window.__FRC_SIM__.setDriveInput(ivx, ivy, iom),
      [vx, vy, omega]
    );
    await sleep(45);
  }
  if (stopAtEnd) {
    await page.evaluate(() => window.__FRC_SIM__.setDriveInput(0, 0, 0));
    await sleep(100);
    await stopDrive(page);
  }
  return getState(page);
}

function transcodeVideo(webmPath, baseName, trimStartSec = 0.5) {
  const mp4Path = path.join(MEDIA_DIR, `${baseName}.mp4`);
  const gifPath = path.join(MEDIA_DIR, `${baseName}.gif`);
  const palettePath = path.join(RAW_VIDEO_DIR, `${baseName}-palette.png`);

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-ss',
      trimStartSec.toFixed(2),
      '-i',
      webmPath,
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-an',
      mp4Path,
    ],
    { stdio: 'pipe' }
  );

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      mp4Path,
      '-vf',
      'fps=12,scale=800:-1:flags=lanczos,palettegen=stats_mode=diff',
      palettePath,
    ],
    { stdio: 'pipe' }
  );

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      mp4Path,
      '-i',
      palettePath,
      '-lavfi',
      'fps=12,scale=800:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3',
      gifPath,
    ],
    { stdio: 'pipe' }
  );

  const probeRaw = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height,r_frame_rate,nb_frames,duration:format=duration,size',
      '-of',
      'json',
      mp4Path,
    ],
    { encoding: 'utf8' }
  );
  const probe = JSON.parse(probeRaw);

  const dur = Number(probe.format?.duration || 12);
  const timestamps = [
    Math.min(0.8, dur * 0.06),
    dur * 0.25,
    dur * 0.48,
    dur * 0.72,
    Math.max(0.8, dur - 0.8),
  ];
  const keyframes = [];
  timestamps.forEach((ts, idx) => {
    const kfPath = path.join(KEYFRAME_DIR, `${baseName}-kf${idx + 1}.png`);
    execFileSync(
      'ffmpeg',
      ['-y', '-ss', ts.toFixed(2), '-i', mp4Path, '-frames:v', '1', kfPath],
      { stdio: 'pipe' }
    );
    keyframes.push(kfPath);
  });

  return {
    mp4Path,
    mp4Bytes: fs.statSync(mp4Path).size,
    gifPath,
    gifBytes: fs.statSync(gifPath).size,
    probe,
    keyframes,
  };
}

async function runVerificationAndScreenshots(browser, errors, report) {
  console.log('\n=== PASS A: Live 50 Hz NT4 Multi-Drive, Auton & Match Scoring Verification ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachStrictErrorListeners(page, 'auton-drive-qa', errors);

  await page.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(page);

  // Clean baseline — verify default driveMode is swerve-robot before mutating
  const bootState = await getState(page);
  assert(
    bootState.match.driveMode === 'swerve-robot' && bootState.fieldRelative === false,
    `Expected default driveMode 'swerve-robot' (fieldRelative=false), got '${bootState.match.driveMode}' (fieldRelative=${bootState.fieldRelative})`
  );

  await page.evaluate(() => {
    window.__FRC_SIM__.resetMatch();
    window.__FRC_SIM__.setMode('visual');
    window.__FRC_SIM__.setDriveMode('swerve-robot');
    window.__FRC_SIM__.setSpeedProfile('standard');
    window.__FRC_SIM__.reset(2.0, 4.115, 0);
  });
  await sleep(350);

  const initSt = await getState(page);
  assert(initSt.connection.source === 'NT4 LIVE', `Expected NT4 LIVE, got ${initSt.connection.source}`);
  assert(initSt.connection.telemetryHz >= 35, `Expected telemetryHz >= 35, got ${initSt.connection.telemetryHz}`);
  const connBadge = (await page.locator('#hud-conn-badge').textContent())?.trim() || '';
  assert(connBadge.startsWith('NT4 LIVE'), `Expected HUD badge NT4 LIVE, got '${connBadge}'`);
  report.nt4 = { source: initSt.connection.source, hz: initSt.connection.telemetryHz, fps: initSt.fps };
  console.log(`[qa] Connected live: ${connBadge} (${initSt.fps} FPS)`);

  // =========================================================================
  // 1. MULTI-DRIVE MODES: Orthogonal Drive Type (G) + Reference Frame (F) + Bot Config selector + dynamic legend
  // =========================================================================
  const removedToolbarButtons = await page.evaluate(() => ({
    hasDriveModeBtn: Boolean(document.getElementById('btn-drive-mode')),
    hasFieldRelBtn: Boolean(document.getElementById('btn-field-rel')),
  }));
  assert(
    !removedToolbarButtons.hasDriveModeBtn && !removedToolbarButtons.hasFieldRelBtn,
    `#btn-drive-mode and #btn-field-rel must be removed from top toolbar: ${JSON.stringify(removedToolbarButtons)}`
  );

  const readActiveConfigDriveMode = () =>
    page.evaluate(() => {
      const active = document.querySelector('#drive-mode-group .drive-mode-choice.active');
      return active?.getAttribute('data-drive-mode') || '';
    });

  // Initial state: swerve-robot selected inside Bot Config
  assert(
    (await readActiveConfigDriveMode()) === 'swerve-robot',
    `Expected Bot Config active drive mode 'swerve-robot', got '${await readActiveConfigDriveMode()}'`
  );

  // Press F in Swerve -> swerve-field
  await page.keyboard.press('KeyF');
  await sleep(220);
  assert((await getMatchState(page)).driveMode === 'swerve-field', 'Hotkey F in Swerve should toggle to swerve-field');
  assert((await readActiveConfigDriveMode()) === 'swerve-field', 'Bot Config did not highlight swerve-field');

  // Press F again -> back to swerve-robot
  await page.keyboard.press('KeyF');
  await sleep(220);
  assert((await getMatchState(page)).driveMode === 'swerve-robot', 'Hotkey F should toggle back to swerve-robot');
  assert((await readActiveConfigDriveMode()) === 'swerve-robot', 'Bot Config did not highlight swerve-robot');

  // Press G -> arcade, then verify F does NOT exit Arcade
  await page.keyboard.press('KeyG');
  await sleep(260);
  assert((await getMatchState(page)).driveMode === 'arcade', `Hotkey G from swerve-robot expected 'arcade'`);
  assert((await readActiveConfigDriveMode()) === 'arcade', 'Bot Config did not highlight arcade');
  await page.keyboard.press('KeyF');
  await sleep(160);
  assert((await getMatchState(page)).driveMode === 'arcade', 'Hotkey F must NOT hijack user out of Arcade');

  // Press G -> tank, verify legend + verify F does NOT exit Tank
  await page.keyboard.press('KeyG');
  await sleep(260);
  assert((await getMatchState(page)).driveMode === 'tank', `Hotkey G from arcade expected 'tank'`);
  assert((await readActiveConfigDriveMode()) === 'tank', 'Bot Config did not highlight tank');
  const tankLegendText = (await page.locator('#controls-hint').textContent())?.trim() || '';
  assert(
    tankLegendText.toLowerCase().includes('left') && tankLegendText.toLowerCase().includes('right'),
    `Tank mode controls legend did not update cleanly: '${tankLegendText}'`
  );
  await page.keyboard.press('KeyF');
  await sleep(160);
  assert((await getMatchState(page)).driveMode === 'tank', 'Hotkey F must NOT hijack user out of Tank');

  // Press G -> returns to remembered swerve-robot
  await page.keyboard.press('KeyG');
  await sleep(260);
  assert(
    (await getMatchState(page)).driveMode === 'swerve-robot',
    'Hotkey G from tank should return to remembered swerve-robot'
  );
  assert((await readActiveConfigDriveMode()) === 'swerve-robot', 'Bot Config did not highlight returned swerve-robot');

  // Press F -> swerve-field, then verify G cycles arcade -> tank -> swerve-field
  await page.keyboard.press('KeyF');
  await sleep(220);
  assert((await getMatchState(page)).driveMode === 'swerve-field', 'Hotkey F should switch to swerve-field');
  const expectedCycle = ['arcade', 'tank', 'swerve-field'];
  const observedCycle = [];
  for (const exp of expectedCycle) {
    await page.keyboard.press('KeyG');
    await sleep(260);
    const ms = await getMatchState(page);
    observedCycle.push(ms.driveMode);
    assert(ms.driveMode === exp, `Hotkey G expected '${exp}', got '${ms.driveMode}'`);
  }
  console.log(`[qa] Orthogonal Drive Type (G: ${observedCycle.join(' -> ')}) & Reference Frame (F) verified cleanly.`);

  // Open Match Panel via M hotkey & verify clean open, then open Bot Config via B hotkey (mutually exclusive!)
  await page.keyboard.press('KeyM');
  await sleep(220);
  const matchPanelVisible = await page.locator('#match-panel').evaluate((el) => !el.classList.contains('hidden'));
  assert(matchPanelVisible, 'Pressing M did not open FRC Match panel');

  await page.keyboard.press('KeyB');
  await sleep(220);
  const botConfigVisible = await page.locator('#bot-config-panel').evaluate((el) => !el.classList.contains('hidden'));
  const matchClosedByConfig = await page.locator('#match-panel').evaluate((el) => el.classList.contains('hidden'));
  assert(botConfigVisible && matchClosedByConfig, 'Pressing B did not open Bot Config panel and close Match panel');

  // =========================================================================
  // 2. ARCADE DRIVE LIVE ON wpi_robot (0°-locked modules + differential speed)
  // =========================================================================
  await page.locator('#drive-mode-group [data-drive-mode="arcade"]').click();
  await page.evaluate(() => {
    window.__FRC_SIM__.setSpeedProfile('standard');
    window.__FRC_SIM__.reset(3.5, 4.115, 0);
  });
  await sleep(300);
  assert((await getMatchState(page)).driveMode === 'arcade', 'Failed to switch to arcade via HUD button');

  const arcadeStart = (await getState(page)).telemetry;
  await page.evaluate(() => window.__FRC_SIM__.setArcadeInput(0.75, 0.5));
  await sleep(220); // let NT4 round-trip settle

  let arcadeMaxSteerErr = 0;
  let arcadeMaxDiffSpeed = 0;
  let arcadeSamples = 0;
  for (let i = 0; i < 10; i++) {
    const st = await getState(page);
    const angles = st.telemetry.modules.map((m) => m.angleDeg);
    const speeds = st.telemetry.modules.map((m) => m.speedMps);
    for (const a of angles) {
      arcadeMaxSteerErr = Math.max(arcadeMaxSteerErr, absZeroDegErr(a));
    }
    const leftDiff = Math.abs(speeds[0] - speeds[2]); // FL vs BL
    const rightDiff = Math.abs(speeds[1] - speeds[3]); // FR vs BR
    assert(leftDiff < 0.25 && rightDiff < 0.25, `Arcade left/right track mismatch: speeds=${JSON.stringify(speeds)}`);
    arcadeMaxDiffSpeed = Math.max(arcadeMaxDiffSpeed, Math.abs(speeds[0] - speeds[1]));
    arcadeSamples++;
    await sleep(80);
  }
  const arcadeEnd = (await getState(page)).telemetry;
  await stopDrive(page);
  await sleep(200);

  const arcadeDist = Math.hypot(arcadeEnd.x - arcadeStart.x, arcadeEnd.y - arcadeStart.y);
  const arcadeHeadingDelta = Math.abs(wrapDeg(arcadeEnd.headingDeg - arcadeStart.headingDeg));
  assert(arcadeMaxSteerErr < 2.0, `Arcade mode steer angles exceeded 2°: maxErr=${arcadeMaxSteerErr.toFixed(2)}°`);
  assert(arcadeMaxDiffSpeed > 0.3, `Arcade mode did not generate differential speeds: maxDiff=${arcadeMaxDiffSpeed.toFixed(2)} m/s`);
  assert(arcadeDist > 0.45 && arcadeHeadingDelta > 12, `Arcade did not move+rotate cleanly: dist=${arcadeDist.toFixed(2)}m, dHeading=${arcadeHeadingDelta.toFixed(1)}°`);

  report.arcade = {
    samples: arcadeSamples,
    maxSteerErrDeg: Number(arcadeMaxSteerErr.toFixed(3)),
    maxDiffSpeedMps: Number(arcadeMaxDiffSpeed.toFixed(2)),
    displacementM: Number(arcadeDist.toFixed(2)),
    headingDeltaDeg: Number(arcadeHeadingDelta.toFixed(1)),
  };
  console.log(
    `[qa] Arcade Drive PASS: maxSteerErr=${arcadeMaxSteerErr.toFixed(2)}°, diffSpeed=${arcadeMaxDiffSpeed.toFixed(2)} m/s, dist=${arcadeDist.toFixed(2)}m, dHeading=${arcadeHeadingDelta.toFixed(1)}°`
  );

  // =========================================================================
  // 3. TANK DRIVE LIVE ON wpi_robot (0°-locked modules + spin in place) + Screenshot 11
  // =========================================================================
  await page.locator('#drive-mode-group [data-drive-mode="tank"]').click();
  await page.evaluate(() => {
    window.__FRC_SIM__.setSpeedProfile('standard');
    window.__FRC_SIM__.reset(4.5, 4.115, 0);
    window.__FRC_SIM__.setCamera('overhead');
    window.__FRC_SIM__.focusRobot(-2.0, 2.5, 2.7);
  });
  await sleep(300);
  assert((await getMatchState(page)).driveMode === 'tank', 'Failed to switch to tank via HUD button');

  const tankStart = (await getState(page)).telemetry;
  await page.evaluate(() => window.__FRC_SIM__.setTankInput(0.8, -0.8));
  await sleep(220);

  let tankMaxSteerErr = 0;
  let tankBestLeftMps = 0;
  let tankBestRightMps = 0;
  let tankShotTaken = false;
  let cumulativeTankSpin = 0;
  let prevTankHeading = tankStart.headingDeg;
  for (let i = 0; i < 11; i++) {
    const st = await getState(page);
    const angles = st.telemetry.modules.map((m) => m.angleDeg);
    const speeds = st.telemetry.modules.map((m) => m.speedMps);
    for (const a of angles) {
      tankMaxSteerErr = Math.max(tankMaxSteerErr, absZeroDegErr(a));
    }
    tankBestLeftMps = Math.max(tankBestLeftMps, (speeds[0] + speeds[2]) * 0.5);
    tankBestRightMps = Math.min(tankBestRightMps, (speeds[1] + speeds[3]) * 0.5);
    cumulativeTankSpin += Math.abs(wrapDeg(st.telemetry.headingDeg - prevTankHeading));
    prevTankHeading = st.telemetry.headingDeg;

    if (!tankShotTaken && i === 4) {
      // Mid-spin with 0°-locked differential wheels visible + Match/Drive panel open!
      if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '11-drive-modes-tank-arcade.png') });
      tankShotTaken = true;
      console.log(
        `[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 11-drive-modes-tank-arcade.png (FL=${speeds[0].toFixed(1)}, FR=${speeds[1].toFixed(1)} m/s, angles=${angles.map((a) => a.toFixed(1)).join(',')})`
      );
    }
    await sleep(80);
  }
  const tankEnd = (await getState(page)).telemetry;
  await stopDrive(page);
  await sleep(200);

  const tankDrift = Math.hypot(tankEnd.x - tankStart.x, tankEnd.y - tankStart.y);
  assert(tankShotTaken, 'Failed to capture 11-drive-modes-tank-arcade.png');
  assert(tankMaxSteerErr < 2.0, `Tank mode steer angles exceeded 2°: maxErr=${tankMaxSteerErr.toFixed(2)}°`);
  // Standard profile caps differential spin omega at 5.5 rad/s -> max |vTrack| = 0.5 * 5.5 * 0.698 = 1.92 m/s
  assert(
    tankBestLeftMps > 1.5 && tankBestRightMps < -1.5,
    `Tank differential speeds invalid: vL=${tankBestLeftMps.toFixed(2)}, vR=${tankBestRightMps.toFixed(2)}`
  );
  assert(
    cumulativeTankSpin > 45 && tankDrift < 0.3,
    `Tank spin-in-place failed: spin=${cumulativeTankSpin.toFixed(1)}°, drift=${tankDrift.toFixed(2)}m`
  );

  report.tank = {
    maxSteerErrDeg: Number(tankMaxSteerErr.toFixed(3)),
    leftTrackMps: Number(tankBestLeftMps.toFixed(2)),
    rightTrackMps: Number(tankBestRightMps.toFixed(2)),
    cumulativeSpinDeg: Number(cumulativeTankSpin.toFixed(1)),
    centerDriftM: Number(tankDrift.toFixed(3)),
  };
  console.log(
    `[qa] Tank Drive PASS: maxSteerErr=${tankMaxSteerErr.toFixed(2)}°, vL=${tankBestLeftMps.toFixed(2)}, vR=${tankBestRightMps.toFixed(2)}, spin=${cumulativeTankSpin.toFixed(1)}°, drift=${tankDrift.toFixed(3)}m`
  );

  // =========================================================================
  // 4. SPEED PROFILES LIVE (rookie 2.5 m/s vs turbo 5.5 m/s)
  // =========================================================================
  await page.evaluate(() => {
    window.__FRC_SIM__.setDriveMode('swerve-field');
    window.__FRC_SIM__.setBotConfigOpen(false);
    window.__FRC_SIM__.setMatchPanelOpen(false);
  });
  await sleep(200);

  async function measurePeakSpeed(profile) {
    await page.evaluate((p) => {
      window.__FRC_SIM__.setSpeedProfile(p);
      window.__FRC_SIM__.reset(2.0, 4.115, 0);
    }, profile);
    await sleep(300);
    assert((await getMatchState(page)).speedProfile === profile, `SpeedProfile did not switch to ${profile}`);
    await page.evaluate(() => window.__FRC_SIM__.setDriveInput(6.5, 0, 0));
    let peak = 0;
    for (let i = 0; i < 14; i++) {
      await sleep(75);
      const t = (await getState(page)).telemetry;
      peak = Math.max(peak, Math.hypot(t.vx, t.vy));
    }
    await stopDrive(page);
    await sleep(220);
    return peak;
  }

  const rookiePeak = await measurePeakSpeed('rookie');
  const turboPeak = await measurePeakSpeed('turbo');
  assert(
    rookiePeak >= 1.9 && rookiePeak <= 2.75,
    `Rookie profile speed out of expected cap (~2.5 m/s): peak=${rookiePeak.toFixed(2)} m/s`
  );
  assert(
    turboPeak >= 4.7 && turboPeak <= 5.75,
    `Turbo profile speed out of expected cap (~5.5 m/s): peak=${turboPeak.toFixed(2)} m/s`
  );
  assert(
    turboPeak - rookiePeak >= 2.2,
    `Turbo vs Rookie difference too small: rookie=${rookiePeak.toFixed(2)}, turbo=${turboPeak.toFixed(2)}`
  );
  await page.evaluate(() => window.__FRC_SIM__.setSpeedProfile('standard'));

  report.speedProfiles = {
    rookiePeakMps: Number(rookiePeak.toFixed(2)),
    turboPeakMps: Number(turboPeak.toFixed(2)),
  };
  console.log(`[qa] Speed Profiles PASS: rookie peak=${rookiePeak.toFixed(2)} m/s, turbo peak=${turboPeak.toFixed(2)} m/s`);

  // =========================================================================
  // 5. LIVE WPILib AUTONOMOUS: two-piece-center (12 pts) + Screenshot 12
  // =========================================================================
  await page.evaluate(() => {
    window.__FRC_SIM__.resetMatch();
    window.__FRC_SIM__.selectAuton('two-piece-center');
    window.__FRC_SIM__.setMatchPanelOpen(false);
    window.__FRC_SIM__.setCamera('overhead');
  });
  await sleep(250);

  await page.evaluate(() => window.__FRC_SIM__.runAuton());
  await sleep(260);
  // Pre-frame unobstructed view showing ENTIRE glowing Blue Speaker hood, robot, and Center Note
  await page.evaluate(() => {
    window.__FRC_SIM__.setCamera('overhead');
    window.__FRC_SIM__.focusRobot(3.4, 3.3, 5.6);
  });

  const tAutoStart = performance.now();
  let sawAutonPhase = false;
  let firstTimeRemaining = null;
  let minTimeRemaining = 99;
  let sawWheelAnim = false;
  let sawPreloadScored = false;
  let sawSecondIntake = false;
  let sawSecondShot = false;
  let autonShotCaptured = false;
  let finalAutonState = null;

  while (performance.now() - tAutoStart < 17000) {
    const st = await getState(page);
    const ms = st.match;
    finalAutonState = ms;

    if (ms.phase === 'AUTON') {
      sawAutonPhase = true;
      if (firstTimeRemaining === null) firstTimeRemaining = ms.timeRemaining;
      minTimeRemaining = Math.min(minTimeRemaining, ms.timeRemaining);
    }

    const maxWheelSpd = Math.max(...st.telemetry.modules.map((m) => Math.abs(m.speedMps)));
    if (maxWheelSpd > 0.5) sawWheelAnim = true;

    if (ms.speakerCount >= 1 && ms.autoScore >= 5) {
      sawPreloadScored = true;
    }
    if (sawPreloadScored && ms.hasGamePiece) {
      sawSecondIntake = true;
      // Capture right as the robot drives back carrying the 2nd orange Note toward the glowing Blue Speaker (unobstructed!)
      if (!autonShotCaptured && st.telemetry.x < 3.15 && maxWheelSpd > 1.0) {
        if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '12-auton-two-piece-scoring.png') });
        autonShotCaptured = true;
        console.log(
          `[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 12-auton-two-piece-scoring.png (phase=${ms.phase}, t=${ms.timeRemaining.toFixed(1)}s, score=${ms.totalScore}, spk=${ms.speakerCount}, carryingNote=true, x=${st.telemetry.x.toFixed(2)})`
        );
      }
    }
    if (ms.speakerCount >= 2 && ms.autoScore >= 10) {
      if (!sawSecondShot) {
        sawSecondShot = true;
        if (!autonShotCaptured) {
          await sleep(160);
          if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '12-auton-two-piece-scoring.png') });
          autonShotCaptured = true;
        }
      }
    }

    if (ms.totalScore >= 12 && ms.leaveBonus && ms.speakerCount >= 2) {
      break;
    }
    if (ms.phase === 'FINISHED') {
      break;
    }
    await sleep(75);
  }

  assert(sawAutonPhase, 'two-piece-center never entered AUTON phase');
  assert(
    firstTimeRemaining !== null && firstTimeRemaining - minTimeRemaining >= 3.0,
    `AUTON countdown did not tick cleanly: first=${firstTimeRemaining}, min=${minTimeRemaining}`
  );
  assert(sawWheelAnim, 'Swerve wheels did not animate during AUTON');
  assert(sawPreloadScored, 'Preload (+5) was not scored in two-piece-center');
  assert(sawSecondIntake, 'Center Note intake (hasGamePiece=true) was not observed in two-piece-center');
  assert(sawSecondShot && autonShotCaptured, '2nd Note shot or screenshot 12 not captured');
  assert(
    finalAutonState.totalScore >= 12 && finalAutonState.leaveBonus && finalAutonState.speakerCount >= 2,
    `two-piece-center failed to reach >= 12 pts: ${JSON.stringify(finalAutonState)}`
  );

  report.twoPieceCenterAuton = {
    phaseVerified: true,
    clockTickSec: Number((firstTimeRemaining - minTimeRemaining).toFixed(2)),
    totalScore: finalAutonState.totalScore,
    autoScore: finalAutonState.autoScore,
    speakerCount: finalAutonState.speakerCount,
    leaveBonus: finalAutonState.leaveBonus,
    sawSecondIntake,
  };
  console.log(
    `[qa] two-piece-center PASS: score=${finalAutonState.totalScore} (auto=${finalAutonState.autoScore}, spk=${finalAutonState.speakerCount}, leave=${finalAutonState.leaveBonus})`
  );

  // =========================================================================
  // 6. SMOKE-VERIFY amp-side-auto (scores into Blue Amp: ampCount >= 1)
  // =========================================================================
  await page.evaluate(() => {
    window.__FRC_SIM__.resetMatch();
    window.__FRC_SIM__.selectAuton('amp-side-auto');
  });
  await sleep(250);
  await page.evaluate(() => window.__FRC_SIM__.runAuton());

  const tAmpAutoStart = performance.now();
  let ampAutoState = null;
  while (performance.now() - tAmpAutoStart < 15000) {
    ampAutoState = await getMatchState(page);
    if (ampAutoState.ampCount >= 1 && ampAutoState.autoScore >= 2) break;
    await sleep(100);
  }
  assert(
    ampAutoState && ampAutoState.ampCount >= 1,
    `amp-side-auto failed to score into Blue Amp: ${JSON.stringify(ampAutoState)}`
  );
  report.ampSideAuton = {
    ampCount: ampAutoState.ampCount,
    autoScore: ampAutoState.autoScore,
    phase: ampAutoState.phase,
    autonStep: ampAutoState.autonStep,
  };
  console.log(
    `[qa] amp-side-auto PASS: ampCount=${ampAutoState.ampCount}, autoScore=${ampAutoState.autoScore}, step='${ampAutoState.autonStep}'`
  );

  // =========================================================================
  // 7. TELEOP INTAKE (Z) -> SHOOT SPEAKER (X, +2) -> INTAKE (Z) -> SCORE AMP (C, +1) + Screenshot 13
  // =========================================================================
  await page.evaluate(() => {
    window.__FRC_SIM__.resetMatch();
    window.__FRC_SIM__.setMode('visual');
    window.__FRC_SIM__.setDriveMode('swerve-field');
    window.__FRC_SIM__.setSpeedProfile('standard');
    window.__FRC_SIM__.reset(2.2, 4.115, 0);
  });
  await sleep(320);
  await page.evaluate(() => window.__FRC_SIM__.startTeleop());
  await sleep(300);

  const teleInit = await getMatchState(page);
  assert(teleInit.phase === 'TELEOP', `Expected TELEOP phase, got ${teleInit.phase}`);
  assert(teleInit.hasGamePiece === false, `Expected empty robot at TELEOP start, got hasGamePiece=true`);

  // Drive next to note-start-center at (3.65, 4.115) and press Z to Intake
  await driveToPose(page, 3.25, 4.115, 0, { posTol: 0.25, maxSpeed: 3.8, stopAtEnd: true });
  await page.keyboard.press('KeyZ');
  await sleep(320);
  const afterIntake1 = await getMatchState(page);
  assert(afterIntake1.hasGamePiece === true, `Teleop Intake (Z) did not pick up Note: ${JSON.stringify(afterIntake1)}`);
  console.log('[qa] Teleop Intake #1 (Z) PASS: hasGamePiece=true');

  // Drive near Blue Speaker (1.85, 4.115, 180°) and press X to Shoot Speaker (+2)
  await driveToPose(page, 1.85, 4.115, 180, { posTol: 0.25, headingTol: 10, maxSpeed: 3.8, stopAtEnd: true });
  await page.keyboard.press('KeyX');
  await sleep(420);
  const afterSpeaker = await getMatchState(page);
  assert(
    afterSpeaker.speakerCount === 1 && afterSpeaker.teleopScore === 2 && afterSpeaker.hasGamePiece === false,
    `Teleop Shoot Speaker (X) failed: ${JSON.stringify(afterSpeaker)}`
  );
  console.log(
    `[qa] Teleop Shoot Speaker (X) PASS: spk=${afterSpeaker.speakerCount}, teleopScore=${afterSpeaker.teleopScore}, total=${afterSpeaker.totalScore}`
  );

  // Drive next to note-start-left at (4.25, 4.78) and press Z to Intake 2nd Note
  await driveToPose(page, 3.95, 4.78, 30, { posTol: 0.25, maxSpeed: 3.8, stopAtEnd: true });
  await page.keyboard.press('KeyZ');
  await sleep(320);
  const afterIntake2 = await getMatchState(page);
  assert(afterIntake2.hasGamePiece === true, `Teleop Intake #2 (Z) did not pick up Note: ${JSON.stringify(afterIntake2)}`);
  console.log('[qa] Teleop Intake #2 (Z) PASS: hasGamePiece=true');

  // Drive to Blue Amp (2.4, 7.1, 90°) — within 2.0 m of Blue Amp (2.4, 8.23)
  await driveToPose(page, 2.4, 7.1, 90, { posTol: 0.25, headingTol: 12, maxSpeed: 3.8, stopAtEnd: true });

  // Frame unobstructed angle IN FRONT of Blue Stage truss (wx < 4.7) showing BOTH glowing Blue Speaker hood AND Blue Amp pocket + robot + Match Scoreboard!
  await page.evaluate(() => {
    window.__FRC_SIM__.setCamera('overhead');
    window.__FRC_SIM__.focusRobot(1.65, 2.55, 4.35);
  });
  await sleep(220);

  // Press C to Score Amp (+1), capture Screenshot 13 right during the 3D flying Note arc & toast!
  await page.keyboard.press('KeyC');
  await sleep(210);
  if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '13-speaker-amp-match-score.png') });
  await sleep(290);

  const afterAmp = await getMatchState(page);
  assert(
    afterAmp.ampCount === 1 && afterAmp.teleopScore === 3 && afterAmp.totalScore === 3 && afterAmp.hasGamePiece === false,
    `Teleop Score Amp (C) failed: ${JSON.stringify(afterAmp)}`
  );
  console.log(
    `[qa] Teleop Score Amp (C) PASS & Captured 13-speaker-amp-match-score.png (amp=${afterAmp.ampCount}, spk=${afterAmp.speakerCount}, teleopScore=${afterAmp.teleopScore})`
  );

  report.teleopScoring = {
    intake1Verified: true,
    speakerCount: afterAmp.speakerCount,
    intake2Verified: true,
    ampCount: afterAmp.ampCount,
    teleopScore: afterAmp.teleopScore,
    totalScore: afterAmp.totalScore,
  };

  // Restore clean default swerve-robot mode on server
  await page.evaluate(() => window.__FRC_SIM__.setDriveMode('swerve-robot'));
  await sleep(150);

  await context.close();
}

async function recordAutonAndScoringDemoVideo(browser, errors, report) {
  console.log('\n=== PASS B: Recording demo-auton-and-scoring (10-15s MP4 + GIF) ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    recordVideo: { dir: RAW_VIDEO_DIR, size: { width: 1280, height: 720 } },
  });
  const tCreate = performance.now();
  const page = await context.newPage();
  attachStrictErrorListeners(page, 'video-auton-scoring', errors);

  await page.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(page);

  await page.evaluate(() => {
    window.__FRC_SIM__.resetMatch();
    window.__FRC_SIM__.setMode('visual');
    window.__FRC_SIM__.setSpeedProfile('standard');
    window.__FRC_SIM__.selectAuton('two-piece-center');
    window.__FRC_SIM__.setDriveMode('tank');
    window.__FRC_SIM__.reset(3.2, 4.115, 0);
    window.__FRC_SIM__.setBotConfigOpen(true);
    window.__FRC_SIM__.setCamera('overhead');
    window.__FRC_SIM__.focusRobot(-2.0, 2.5, 2.7);
  });
  // Allow any previous HUD toast from PASS A to fade cleanly before trimming start of demo clip
  await sleep(2600);

  const trimStartSec = Math.max(0.2, (performance.now() - tCreate) / 1000);

  // Scene 1 (~2.9s): Tank differential spin-in-place (0°-locked wheels) -> switch to Full Swerve (G)
  await page.evaluate(() => window.__FRC_SIM__.setTankInput(0.85, -0.85));
  await sleep(1750);
  await stopDrive(page);
  await page.keyboard.press('KeyG'); // tank -> swerve-field
  await sleep(850);
  await page.evaluate(() => {
    window.__FRC_SIM__.setBotConfigOpen(false);
    window.__FRC_SIM__.setMatchPanelOpen(false);
    window.__FRC_SIM__.selectAuton('two-piece-center');
  });
  await sleep(300);

  // Scene 2 (~6.5s): Launch 2-Piece Center Auto -> Preload (+5) -> Intake Center Note -> 2nd Shot (+5) -> Leave (+2)
  await page.evaluate(() => window.__FRC_SIM__.runAuton());
  await sleep(180);
  await page.evaluate(() => {
    window.__FRC_SIM__.setCamera('overhead');
    window.__FRC_SIM__.focusRobot(3.4, 3.3, 5.6);
  });

  const tAuto = performance.now();
  while (performance.now() - tAuto < 10500) {
    const ms = await getMatchState(page);
    if (ms.totalScore >= 12 && ms.leaveBonus && ms.speakerCount >= 2) {
      // Let viewer admire the 2nd Note flying into the glowing Blue Speaker + exit drive
      await sleep(1650);
      break;
    }
    await sleep(80);
  }

  // Scene 3 (~2.8s): Teleop Amp Scoring — unobstructed view of Blue Amp + Blue Speaker, score into Amp (C)
  await page.evaluate(() => {
    window.__FRC_SIM__.startTeleop();
    window.__FRC_SIM__.reset(2.4, 6.75, 90);
    window.__FRC_SIM__.preloadNote();
    window.__FRC_SIM__.setCamera('overhead');
    window.__FRC_SIM__.focusRobot(1.65, 2.55, 4.35);
  });
  await sleep(650);
  await driveToPose(page, 2.4, 7.2, 90, { posTol: 0.2, headingTol: 10, maxSpeed: 3.4, timeoutMs: 950, stopAtEnd: true });
  await page.keyboard.press('KeyC');
  await sleep(1250);

  const videoPath = await page.video().path();
  await context.close();

  const meta = transcodeVideo(videoPath, 'demo-auton-and-scoring', trimStartSec);
  const durSec = Number(meta.probe.format.duration);
  console.log(
    `[qa] Encoded demo-auton-and-scoring: MP4=${(meta.mp4Bytes / 1024).toFixed(0)}KB (${durSec.toFixed(1)}s), GIF=${(meta.gifBytes / 1024).toFixed(0)}KB`
  );
  report.videoDemo = {
    mp4Bytes: meta.mp4Bytes,
    gifBytes: meta.gifBytes,
    durationSec: Number(durSec.toFixed(2)),
    codec: meta.probe.streams[0].codec_name,
    width: meta.probe.streams[0].width,
    height: meta.probe.streams[0].height,
    keyframes: meta.keyframes,
  };
}

async function main() {
  const errors = [];
  const report = {
    webUrl: WEB_URL,
    verifyOnly: VERIFY_ONLY,
    consoleOrPageErrors: errors,
  };
  const browser = await launchChrome();
  try {
    await runVerificationAndScreenshots(browser, errors, report);
    if (!VERIFY_ONLY) {
      await recordAutonAndScoringDemoVideo(browser, errors, report);
    } else {
      console.log('\n[qa] --verify-only enabled: skipping video re-encoding & media overwrites.');
    }
  } finally {
    await browser.close();
    cleanupTempDirs();
  }

  console.log('\n=== QA AUTON & DRIVE REPORT ===');
  console.log(JSON.stringify(report, null, 2));

  if (errors.length > 0) {
    console.error(`\nFAIL: Detected ${errors.length} console/page/request error(s):`);
    for (const e of errors) console.error('  -', e);
    process.exit(1);
  }

  console.log('\nALL MULTI-DRIVE, AUTON, SCORING, SCREENSHOTS & DEMO VIDEO SUCCEEDED WITH ZERO ERRORS!');
}

main().catch((err) => {
  console.error('[qa] FATAL:', err);
  process.exit(1);
});
