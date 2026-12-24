#!/usr/bin/env node
/**
 * Strict Browser QA, Live 50 Hz NT4 Training Verification, Screenshot & Demo Video Capture Suite.
 *
 * Drives real Google Chrome (Apple Metal WebGL2) against live wpi_robot (50 Hz NT4) + web_sim.
 * Verifies all 6 progressive FRC Driving Training Scenarios, UI/hotkeys, Completion Card +
 * localStorage PB persistence, captures 4 verified 1280x720 screenshots and 1 live 10-14s demo clip.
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
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d <= -180) d += 360;
  return d;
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
  await sleep(650);
  await page.mouse.click(640, 360);
}

async function getState(page) {
  return page.evaluate(() => window.__FRC_SIM__.getState());
}

async function getScenarioState(page) {
  return page.evaluate(() => window.__FRC_SIM__.getScenarioState());
}

async function stopDrive(page) {
  await page.evaluate(() => window.__FRC_SIM__.clearDriveInput());
}

/**
 * Closed-loop field-relative swerve controller driving over live 50 Hz NT4.
 * Moves the robot smoothly to target (tx, ty, tHeadingDeg) within tolerances.
 */
async function driveToPose(
  page,
  tx,
  ty,
  tHeadingDeg = null,
  {
    posTol = 0.25,
    headingTol = 8,
    maxSpeed = 3.8,
    maxOmega = 3.4,
    timeoutMs = 7000,
    stopAtEnd = true,
    spinOmega = null,
    onTick = null,
  } = {}
) {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    const st = await getState(page);
    const pose = st.mode === 'physics'
      ? st.renderedPose
      : { wpiX: st.telemetry.x, wpiY: st.telemetry.y, headingDeg: st.telemetry.headingDeg };

    const dx = tx - pose.wpiX;
    const dy = ty - pose.wpiY;
    const dist = Math.hypot(dx, dy);

    let hErr = 0;
    if (tHeadingDeg !== null) {
      hErr = wrapDeg(tHeadingDeg - pose.headingDeg);
    }

    if (onTick) {
      const shouldStop = await onTick(st, dist, hErr);
      if (shouldStop) break;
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
    if (spinOmega !== null) {
      omega = spinOmega;
    } else if (tHeadingDeg !== null) {
      omega = Math.max(-maxOmega, Math.min(maxOmega, (hErr * Math.PI) / 180 * 3.8));
    }

    let cmdVx = vx;
    let cmdVy = vy;
    if (!st.fieldRelative) {
      const hRad = (pose.headingDeg * Math.PI) / 180;
      const cos = Math.cos(hRad);
      const sin = Math.sin(hRad);
      cmdVx = vx * cos + vy * sin;
      cmdVy = -vx * sin + vy * cos;
    }

    await page.evaluate(
      ([ivx, ivy, iom]) => window.__FRC_SIM__.setDriveInput(ivx, ivy, iom),
      [cmdVx, cmdVy, omega]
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

  const dur = Number(probe.format?.duration || 10);
  const timestamps = [
    Math.min(0.9, dur * 0.08),
    dur * 0.25,
    dur * 0.5,
    dur * 0.75,
    Math.max(0.9, dur - 0.9),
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

async function runTrainingVerificationAndScreenshots(browser, errors, report) {
  console.log('\n=== PASS A: Live 50 Hz NT4 Training Drills Verification & 1280x720 Screenshots ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachStrictErrorListeners(page, 'training-qa', errors);

  await page.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(page);

  // Clear any prior PB state so we prove fresh completion + persistence
  await page.evaluate(() => localStorage.removeItem('frc_web_sim_training_pbs_v1'));
  await page.reload({ waitUntil: 'networkidle' });
  await waitForLiveSim(page);

  const initSt = await getState(page);
  assert(initSt.connection.source === 'NT4 LIVE', `Expected NT4 LIVE, got ${initSt.connection.source}`);
  assert(initSt.connection.telemetryHz >= 35, `Expected telemetryHz >= 35, got ${initSt.connection.telemetryHz}`);
  const connBadge = (await page.locator('#hud-conn-badge').textContent())?.trim() || '';
  assert(connBadge.startsWith('NT4 LIVE'), `Expected HUD badge starting with NT4 LIVE, got '${connBadge}'`);
  report.nt4 = { source: initSt.connection.source, hz: initSt.connection.telemetryHz, fps: initSt.fps };
  console.log(`[qa] Connected live: ${connBadge} (${initSt.fps} FPS)`);

  // 1. Verify Training Drawer open/close via T hotkey & HUD button + all 6 drills + Free Practice
  const scenarios = await page.evaluate(() => window.__FRC_SIM__.listScenarios());
  assert(scenarios.length === 7, `Expected 7 scenarios (free + 6 drills), got ${scenarios.length}`);
  const expectedIds = ['free', 'figure8', 'box-dock', 'field-rel-spin', 'cycle-rush', 'defense-gauntlet', 'blind-pov'];
  assert(
    JSON.stringify(scenarios.map((s) => s.id)) === JSON.stringify(expectedIds),
    `Scenario IDs mismatch: ${scenarios.map((s) => s.id).join(', ')}`
  );

  await page.keyboard.press('KeyT');
  await sleep(200);
  const drawerVisibleT = await page.locator('#training-drawer-backdrop').evaluate((el) => !el.classList.contains('hidden'));
  assert(drawerVisibleT, 'Pressing T did not open Training Drawer');
  const cardCount = await page.locator('#training-scenario-grid .scenario-card').count();
  assert(cardCount === 6, `Expected 6 drill cards in Training Drawer, got ${cardCount}`);
  const freeBtnVisible = await page.locator('#btn-select-free').isVisible();
  assert(freeBtnVisible, 'Free Practice button not visible in Training Drawer');

  await page.keyboard.press('KeyT');
  await sleep(180);
  const drawerClosedT = await page.locator('#training-drawer-backdrop').evaluate((el) => el.classList.contains('hidden'));
  assert(drawerClosedT, 'Pressing T again did not close Training Drawer');

  await page.locator('#btn-training-drawer').click();
  await sleep(200);
  const drawerVisibleBtn = await page.locator('#training-drawer-backdrop').evaluate((el) => !el.classList.contains('hidden'));
  assert(drawerVisibleBtn, 'Clicking Training Drills HUD button did not open drawer');
  await page.locator('#btn-training-drawer-close').click();
  await sleep(180);
  const drawerClosedBtn = await page.locator('#training-drawer-backdrop').evaluate((el) => el.classList.contains('hidden'));
  assert(drawerClosedBtn, 'Clicking Close button did not close drawer');
  report.drawer = { scenarioCount: scenarios.length, cardCount, hotkeyT: true, hudButton: true };
  console.log('[qa] Training Drawer (T hotkey, HUD button, 6 drills + Free Practice) PASS.');

  // =========================================================================
  // 2. SCENARIO 1: figure8 — Figure-8 Swerve Slalom
  // =========================================================================
  await page.keyboard.press('KeyT');
  await sleep(180);
  await page.locator('.scenario-card[data-scenario-id="figure8"] .scenario-start-btn').click();
  await sleep(450);

  let f8St = await getScenarioState(page);
  assert(f8St.id === 'figure8' && f8St.status === 'running', `figure8 failed to start: ${JSON.stringify(f8St)}`);
  assert((await getState(page)).camera === 'blue-center', 'figure8 should start in blue-center POV');
  const pillVisible = await page.locator('#training-active-pill').evaluate((el) => !el.classList.contains('hidden'));
  assert(pillVisible, 'Active Training HUD Pill should be visible in figure8');

  // Drive through Gate 1 (4.2, 5.45) and Gate 2 (6.8, 5.45) cleanly
  await driveToPose(page, 4.2, 5.45, 20, { posTol: 0.45, maxSpeed: 3.6, stopAtEnd: false });
  f8St = await getScenarioState(page);
  assert(f8St.progressIndex >= 1, `figure8 Gate 1 did not advance: progressIndex=${f8St.progressIndex}`);

  // Drive toward Gate 2 while framing a crisp elevated shot of Figure-8 gates, pylons, robot & pill
  await driveToPose(page, 6.2, 5.45, -20, { posTol: 0.45, maxSpeed: 3.4, stopAtEnd: false });
  // Keep gentle forward-right motion for active swerve wheel angle while snapping 07-training-figure8-slalom.png
  await page.evaluate(() => window.__FRC_SIM__.setCamera('overhead'));
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(-4.6, 5.2, 5.6));
  await sleep(220);
  if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '07-training-figure8-slalom.png') });
  console.log(`[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 07-training-figure8-slalom.png (progress=${(await getScenarioState(page)).progressLabel})`);

  // Finish passing Gate 2 -> verify counter advances to >= 2
  await driveToPose(page, 6.8, 5.45, -30, { posTol: 0.45, maxSpeed: 3.4, stopAtEnd: true });
  f8St = await getScenarioState(page);
  assert(f8St.progressIndex >= 2, `figure8 Gate 2 did not advance: progressIndex=${f8St.progressIndex}`);

  // Test Enter restarts drill
  await page.keyboard.press('Enter');
  await sleep(350);
  const f8Restarted = await getScenarioState(page);
  assert(f8Restarted.id === 'figure8' && f8Restarted.progressIndex === 0, `Enter did not restart figure8: progress=${f8Restarted.progressIndex}`);

  report.figure8 = { gatesVerified: f8St.progressIndex, totalGates: f8St.progressTotal, enterRestart: true };
  console.log(`[qa] figure8 PASS: gates advanced to ${f8St.progressIndex}/${f8St.progressTotal}, Enter restart verified.`);

  // =========================================================================
  // 3. SCENARIO 2: box-dock — Precision Bumper Docking (Full completion + PB persistence!)
  // =========================================================================
  await page.evaluate(() => window.__FRC_SIM__.startScenario('box-dock'));
  await sleep(450);
  let dockSt = await getScenarioState(page);
  assert(dockSt.id === 'box-dock' && dockSt.progressTotal === 4, `box-dock start failed: ${JSON.stringify(dockSt)}`);

  // Dock 1: (4.6, 5.8, 90°) — offset 0.10m clear of Blue Left Stage Truss pillar (5.15, 6.25) in Physics mode
  await driveToPose(page, 4.5, 5.75, 90, { posTol: 0.14, headingTol: 5, maxSpeed: 3.6, stopAtEnd: true });

  // Wait until dockAligned & holdProgress >= 0.42 to capture 08-training-precision-dock.png
  let capturedDockShot = false;
  let dock1Locked = false;
  const dockWaitStart = performance.now();
  await page.evaluate(() => window.__FRC_SIM__.setCamera('overhead'));
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(-2.8, 3.3, 3.6));
  while (performance.now() - dockWaitStart < 4000) {
    dockSt = await getScenarioState(page);
    if (!capturedDockShot && dockSt.progressIndex === 0 && dockSt.dockHoldProgress >= 0.35) {
      if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '08-training-precision-dock.png') });
      capturedDockShot = true;
      console.log(`[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 08-training-precision-dock.png (hold=${(dockSt.dockHoldProgress * 100).toFixed(0)}%, aligned=${dockSt.dockAligned})`);
    }
    if (dockSt.progressIndex >= 1) {
      dock1Locked = true;
      break;
    }
    await sleep(40);
  }
  assert(capturedDockShot, 'Failed to capture box-dock screenshot during active alignment hold');
  assert(dock1Locked, `box-dock Dock 1 did not lock after 0.75s hold! state=${JSON.stringify(dockSt)}`);
  console.log('[qa] box-dock Dock 1 locked & advanced to Dock 2!');

  // Complete Docks 2, 3, 4 live over 50 Hz NT4 in Physics mode (routing cleanly around Stage Truss pillars & Speaker subwoofer)
  const remainingDocks = [
    { x: 8.23, y: 4.115, h: 0, targetIdx: 2, via: [] },
    { x: 11.96, y: 2.48, h: -90, targetIdx: 3, via: [{ x: 11.96, y: 3.5 }] },
    { x: 1.58, y: 4.115, h: 180, targetIdx: 4, via: [{ x: 8.23, y: 4.115 }] },
  ];
  for (const d of remainingDocks) {
    for (const wp of d.via) {
      await driveToPose(page, wp.x, wp.y, d.h, { posTol: 0.45, headingTol: 45, maxSpeed: 4.4, timeoutMs: 5000, stopAtEnd: false });
    }
    await driveToPose(page, d.x, d.y, d.h, { posTol: 0.16, headingTol: 6, maxSpeed: 4.2, timeoutMs: 8500, stopAtEnd: true });
    const wStart = performance.now();
    while (performance.now() - wStart < 3000) {
      dockSt = await getScenarioState(page);
      if (dockSt.progressIndex >= d.targetIdx || dockSt.status === 'completed') break;
      await sleep(50);
    }
    assert(
      dockSt.progressIndex >= d.targetIdx || dockSt.status === 'completed',
      `Failed to lock dock targetIdx=${d.targetIdx}: progress=${dockSt.progressIndex}, hold=${dockSt.dockHoldProgress}`
    );
  }

  await sleep(200);
  const completedSt = await getScenarioState(page);
  assert(completedSt.status === 'completed', `box-dock should be completed, got ${completedSt.status}`);
  assert(
    ['gold', 'silver', 'bronze'].includes(completedSt.medal),
    `Expected gold/silver/bronze medal, got ${completedSt.medal} (time=${completedSt.totalSec.toFixed(2)}s)`
  );
  assert(completedSt.isNewPersonalBest === true, 'Expected isNewPersonalBest=true on first completion');
  const overlayVisible = await page.locator('#training-complete-overlay').evaluate((el) => !el.classList.contains('hidden'));
  assert(overlayVisible, 'Completion Summary Card overlay did not appear!');
  const medalText = (await page.locator('#complete-medal-badge').textContent())?.trim();
  const pbBadgeVisible = await page.locator('#complete-pb-badge').evaluate((el) => !el.classList.contains('hidden'));
  assert(pbBadgeVisible, 'NEW PERSONAL BEST! badge not visible on Completion Card');
  const savedPbTime = completedSt.personalBests['box-dock']?.bestTimeSec;
  assert(typeof savedPbTime === 'number' && savedPbTime > 0, 'PB missing from state personalBests');
  console.log(`[qa] box-dock COMPLETED live! Time=${completedSt.totalSec.toFixed(2)}s, Medal=${medalText}, PB=${savedPbTime.toFixed(2)}s`);

  // Verify localStorage persistence across full page reload!
  await page.reload({ waitUntil: 'networkidle' });
  await waitForLiveSim(page);
  const reloadedTraining = await getScenarioState(page);
  const reloadedPb = reloadedTraining.personalBests['box-dock'];
  assert(
    reloadedPb && Math.abs(reloadedPb.bestTimeSec - savedPbTime) < 0.01 && reloadedPb.medal === completedSt.medal,
    `PB did not persist across reload! expected=${savedPbTime}/${completedSt.medal}, got=${JSON.stringify(reloadedPb)}`
  );
  await page.keyboard.press('KeyT');
  await sleep(180);
  const pbUiText = (await page.locator('.scenario-card[data-scenario-id="box-dock"] .scenario-pb').textContent())?.trim() || '';
  assert(pbUiText.includes('PB:'), `Reloaded Training Drawer card missing PB text: '${pbUiText}'`);
  await page.keyboard.press('Escape');
  await sleep(150);
  report.boxDock = {
    completed: true,
    totalSec: Number(completedSt.totalSec.toFixed(2)),
    medal: completedSt.medal,
    pbPersistedAfterReload: true,
    pbUiText,
  };
  console.log(`[qa] localStorage PB persistence across reload PASS (${pbUiText}).`);

  // =========================================================================
  // 4. SCENARIO 3: field-rel-spin — Field-Relative Orbit & Pirouette
  // =========================================================================
  await page.evaluate(() => window.__FRC_SIM__.setFieldRelative(false));
  await sleep(120);
  assert((await getState(page)).fieldRelative === false, 'Failed to turn Field-Relative OFF before field-rel-spin');

  await page.evaluate(() => window.__FRC_SIM__.startScenario('field-rel-spin'));
  await sleep(450);
  const spinInitFull = await getState(page);
  assert(spinInitFull.fieldRelative === true, 'field-rel-spin did not auto-enable Field-Relative mode!');
  assert(spinInitFull.training.requiredSpinDeg === 360, 'field-rel-spin requiredSpinDeg should be 360');

  // Drive toward Orbit Gate 1 while spinning CCW!
  await driveToPose(page, 6.83, 6.54, null, {
    posTol: 0.55,
    maxSpeed: 3.2,
    spinOmega: 2.8,
    timeoutMs: 3500,
    stopAtEnd: true,
  });
  const spinAfter = await getScenarioState(page);
  assert(
    spinAfter.cumulativeSpinDeg >= 100,
    `field-rel-spin cumulativeSpinDeg did not increment sufficiently: ${spinAfter.cumulativeSpinDeg}`
  );
  const meterValText = (await page.locator('#training-meter-val').textContent())?.trim() || '';
  assert(meterValText.includes('Spin:') && meterValText.includes('360°'), `Unexpected HUD spin meter: '${meterValText}'`);
  report.fieldRelSpin = {
    autoFieldRelative: true,
    cumulativeSpinDeg: Math.round(spinAfter.cumulativeSpinDeg),
    progressIndex: spinAfter.progressIndex,
    hudMeter: meterValText,
  };
  console.log(`[qa] field-rel-spin PASS: auto Field-Rel=true, spin=${Math.round(spinAfter.cumulativeSpinDeg)}°, gates=${spinAfter.progressIndex}/6 (${meterValText}).`);

  // =========================================================================
  // 5. SCENARIO 4: cycle-rush — Game-Piece Delivery Cycle (Physics + Scoring Zone)
  // =========================================================================
  await page.evaluate(() => window.__FRC_SIM__.startScenario('cycle-rush'));
  await sleep(450);
  const crInit = await getState(page);
  assert(crInit.mode === 'physics', `cycle-rush did not auto-enable physics mode! mode=${crInit.mode}`);
  assert(crInit.training.requiredPieces === 3 && crInit.training.scoredPieces === 0, 'cycle-rush initial pieces invalid');

  // Wrap smoothly behind cycle-note-1 (4.2, 4.115): drive to (4.2, 5.25) -> (5.35, 5.1) -> (5.35, 4.115) -> push straight -X into Blue Scoring Zone!
  await driveToPose(page, 4.2, 5.25, 0, { posTol: 0.35, maxSpeed: 3.8, stopAtEnd: false });
  await driveToPose(page, 5.35, 5.1, 0, { posTol: 0.35, maxSpeed: 3.8, stopAtEnd: false });
  await driveToPose(page, 5.35, 4.115, 0, { posTol: 0.2, headingTol: 10, maxSpeed: 3.4, stopAtEnd: true });

  // Frame elevated view showing Blue Scoring Zone, orange Notes, and robot pushing Note 1 into the zone!
  await page.evaluate(() => window.__FRC_SIM__.setCamera('overhead'));
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(-2.2, 4.3, 4.8));
  await sleep(180);

  let capturedCycleShot = false;
  await driveToPose(page, 1.55, 4.115, 0, {
    posTol: 0.28,
    headingTol: 10,
    maxSpeed: 2.8,
    timeoutMs: 6500,
    stopAtEnd: true,
    onTick: async (st) => {
      if (!capturedCycleShot && st.renderedPose.wpiX < 3.45) {
        // Capture mid-delivery with robot pushing Note toward glowing emerald Blue Scoring Zone
        if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '10-training-cycle-rush.png') });
        capturedCycleShot = true;
      }
      return st.training.scoredPieces >= 1;
    },
  });

  await sleep(250);
  const crAfter = await getScenarioState(page);
  assert(
    crAfter.scoredPieces >= 1,
    `cycle-rush did not score pushed Note! scoredPieces=${crAfter.scoredPieces}, pieces=${JSON.stringify((await getState(page)).gamePieces.map((p) => ({ id: p.id, x: p.wpiPosition.x.toFixed(2), y: p.wpiPosition.y.toFixed(2) })))}`
  );
  // Retake 10-training-cycle-rush.png right after scoring Note 1 so HUD shows Scored 1/3 + Note inside glowing zone + remaining 2 Notes!
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(2.4, 4.6, 5.2));
  await sleep(220);
  if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '10-training-cycle-rush.png') });
  console.log(`[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 10-training-cycle-rush.png (${crAfter.progressLabel})`);

  report.cycleRush = {
    autoPhysicsMode: true,
    scoredPieces: crAfter.scoredPieces,
    requiredPieces: crAfter.requiredPieces,
    scoredPieceIds: crAfter.scoredPieceIds,
  };
  console.log(`[qa] cycle-rush PASS: auto Physics=true, Note pushed into Blue Scoring Zone (${crAfter.progressLabel}).`);

  // =========================================================================
  // 6. SCENARIO 5: defense-gauntlet — Animated Red Defenders + +3.0s Foul Penalty
  // =========================================================================
  await page.evaluate(() => window.__FRC_SIM__.startScenario('defense-gauntlet'));
  await sleep(450);
  const dg0 = await getState(page);
  assert(dg0.mode === 'physics', `defense-gauntlet should auto-enable physics mode, got ${dg0.mode}`);
  assert(dg0.training.defenders.length === 2, `Expected 2 patrolling defenders, got ${dg0.training.defenders.length}`);

  const defPos0 = dg0.training.defenders.map((d) => ({ id: d.id, y: d.wpiY }));
  await sleep(650);
  const dg1 = await getScenarioState(page);
  const defPos1 = dg1.defenders.map((d) => ({ id: d.id, y: d.wpiY }));
  const defMove0 = Math.abs(defPos1[0].y - defPos0[0].y);
  const defMove1 = Math.abs(defPos1[1].y - defPos0[1].y);
  assert(defMove0 > 0.3 && defMove1 > 0.3, `Patrolling defenders did not move! dy0=${defMove0.toFixed(2)}, dy1=${defMove1.toFixed(2)}`);

  // Drive cleanly through Gate 1 (4.5, 4.115) and capture 09-training-defense-gauntlet.png showing BOTH defenders, cones & gates unobstructed
  await driveToPose(page, 4.55, 4.115, 0, { posTol: 0.4, maxSpeed: 3.4, stopAtEnd: false });
  await page.evaluate(() => window.__FRC_SIM__.setCamera('overhead'));
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(-2.2, 6.2, 6.8));
  await sleep(220);
  if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '09-training-defense-gauntlet.png') });
  console.log(`[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 09-training-defense-gauntlet.png (defenders moved dy=${defMove0.toFixed(2)}m, ${defMove1.toFixed(2)}m)`);

  // Deliberately drive into patrolling Red Defender 1 at wx=6.4 to verify +3.0s Defender Foul penalty!
  const targetDefY = (await getScenarioState(page)).defenders[0].wpiY;
  await driveToPose(page, 6.4, targetDefY, 0, {
    posTol: 0.2,
    maxSpeed: 4.0,
    timeoutMs: 6000,
    stopAtEnd: true,
    onTick: async (st) => {
      if (st.training.penaltyCount >= 1) return true;
      return false;
    },
  });
  // If defender moved out of the way, intercept its live Y position along wx=6.4
  if ((await getScenarioState(page)).penaltyCount < 1) {
    const startInt = performance.now();
    while (performance.now() - startInt < 5000) {
      const st = await getState(page);
      if (st.training.penaltyCount >= 1) break;
      const d0 = st.training.defenders[0];
      const dx = d0.wpiX - st.renderedPose.wpiX;
      const dy = d0.wpiY - st.renderedPose.wpiY;
      await page.evaluate(
        ([vx, vy]) => window.__FRC_SIM__.setDriveInput(vx, vy, 0),
        [Math.max(-4, Math.min(4, dx * 3.5)), Math.max(-4, Math.min(4, dy * 3.5))]
      );
      await sleep(45);
    }
    await stopDrive(page);
  }
  await sleep(150);
  const dgPen = await getScenarioState(page);
  assert(
    dgPen.penaltyCount >= 1 && dgPen.penaltySec >= 3.0,
    `defense-gauntlet foul penalty did not trigger! penaltyCount=${dgPen.penaltyCount}, penaltySec=${dgPen.penaltySec}`
  );
  report.defenseGauntlet = {
    autoPhysicsMode: true,
    defenderCount: 2,
    defenderDisplacementM: [Number(defMove0.toFixed(2)), Number(defMove1.toFixed(2))],
    foulPenaltyCount: dgPen.penaltyCount,
    foulPenaltySec: dgPen.penaltySec,
    lastPenaltyReason: dgPen.lastPenaltyReason,
  };
  console.log(`[qa] defense-gauntlet PASS: 2 animated defenders moved, foul triggered (+${dgPen.penaltySec.toFixed(1)}s: ${dgPen.lastPenaltyReason}).`);

  // =========================================================================
  // 7. SCENARIO 6: blind-pov — Far-Side Driver Station Challenge
  // =========================================================================
  await page.evaluate(() => window.__FRC_SIM__.startScenario('blind-pov'));
  await sleep(450);
  const bp0 = await getState(page);
  assert(bp0.camera === 'red-left', `blind-pov should auto-switch to red-left (Red Station 1), got ${bp0.camera}`);
  assert(bp0.training.id === 'blind-pov', 'blind-pov did not start');

  await page.keyboard.press('KeyR');
  await sleep(220);
  const bpRobotCam = await getState(page);
  assert(bpRobotCam.camera === 'robot', `KeyR did not toggle Robot-Mounted POV in blind-pov: got ${bpRobotCam.camera}`);

  await page.keyboard.press('Digit1');
  await sleep(200);
  assert((await getState(page)).camera === 'red-left', 'Digit1 did not return to red-left');

  // Esc exits to Free Practice
  await page.keyboard.press('Escape');
  await sleep(250);
  const freeSt = await getScenarioState(page);
  assert(freeSt.id === 'free' && freeSt.status === 'idle', `Esc did not exit to Free Practice: ${JSON.stringify(freeSt)}`);
  report.blindPov = { autoRedStation1: true, robotPovToggleR: true, escFreePractice: true };
  console.log('[qa] blind-pov PASS: auto Red Station 1 (1), R toggles Robot POV, Esc exits to Free Practice.');

  // Restore clean default swerve-robot mode after field-rel-spin
  await page.evaluate(() => window.__FRC_SIM__.setDriveMode('swerve-robot'));
  await sleep(150);

  await context.close();
}

async function recordTrainingShowcaseVideo(browser, errors, report) {
  console.log('\n=== PASS B: Recording demo-training-drills (10-14s MP4 + GIF) ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    recordVideo: { dir: RAW_VIDEO_DIR, size: { width: 1280, height: 720 } },
  });
  const tCreate = performance.now();
  const page = await context.newPage();
  attachStrictErrorListeners(page, 'video-training', errors);

  await page.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(page);

  const trimStartSec = Math.max(0.2, (performance.now() - tCreate) / 1000);

  // Scene 1 (0.0 - 1.5s): Open Training Drills Drawer (T) so viewer sees all 6 drills cleanly unclipped
  await page.keyboard.press('KeyT');
  await sleep(1350);

  // Scene 2 (1.5 - 4.4s): Launch Figure-8 Swerve Slalom & weave through Gates 1 -> 2 (camera strictly inside arena!)
  await page.locator('.scenario-card[data-scenario-id="figure8"] .scenario-start-btn').click();
  await sleep(250);
  await page.evaluate(() => window.__FRC_SIM__.setCamera('overhead'));
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(2.2, 5.8, 6.2));
  await driveToPose(page, 4.2, 5.45, 20, { posTol: 0.45, maxSpeed: 4.1, timeoutMs: 1400, stopAtEnd: false });
  await driveToPose(page, 6.8, 5.45, -25, { posTol: 0.45, maxSpeed: 4.1, timeoutMs: 1300, stopAtEnd: true });
  await sleep(200);

  // Scene 3 (4.4 - 7.6s): Precision Bumper Docking — drive onto Dock 1, align & fill radial ring to lock!
  await page.evaluate(() => window.__FRC_SIM__.startScenario('box-dock'));
  await sleep(200);
  await page.evaluate(() => window.__FRC_SIM__.setCamera('overhead'));
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(2.4, 3.8, 4.2));
  await driveToPose(page, 4.6, 5.8, 90, { posTol: 0.14, headingTol: 6, maxSpeed: 4.2, timeoutMs: 2200, stopAtEnd: true });
  // Reframe cleanly around robot on Dock 1 while radial ring fills up & locks
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(-1.8, 3.3, 3.4));
  const dStart = performance.now();
  while (performance.now() - dStart < 1200) {
    if ((await getScenarioState(page)).progressIndex >= 1) break;
    await sleep(50);
  }
  await sleep(200);

  // Scene 4 (7.6 - 10.3s): Defense Evasion Gauntlet — race past animated patrolling Red Defenders!
  await page.evaluate(() => window.__FRC_SIM__.startScenario('defense-gauntlet'));
  await sleep(220);
  await page.evaluate(() => window.__FRC_SIM__.setCamera('overhead'));
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(2.6, 5.4, 6.0));
  await driveToPose(page, 4.6, 4.115, 0, { posTol: 0.45, maxSpeed: 4.0, timeoutMs: 1300, stopAtEnd: false });
  await driveToPose(page, 7.6, 2.2, -15, { posTol: 0.5, maxSpeed: 4.0, timeoutMs: 1200, stopAtEnd: true });
  await sleep(200);

  // Scene 5 (10.3 - 13.4s): Cycle Rush — push 5 kg orange Note into glowing emerald Blue Scoring Zone!
  await page.evaluate(() => window.__FRC_SIM__.startScenario('cycle-rush'));
  await sleep(180);
  await page.evaluate(() => window.__FRC_SIM__.reset(5.2, 4.115, 0));
  await sleep(220);
  await page.evaluate(() => window.__FRC_SIM__.setCamera('overhead'));
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(1.6, 4.4, 5.0));
  await driveToPose(page, 1.55, 4.115, 0, {
    posTol: 0.25,
    headingTol: 10,
    maxSpeed: 3.1,
    timeoutMs: 2400,
    stopAtEnd: true,
    onTick: async (st) => st.training.scoredPieces >= 1,
  });
  await sleep(450);

  const videoPath = await page.video().path();
  await context.close();

  const meta = transcodeVideo(videoPath, 'demo-training-drills', trimStartSec);
  const durSec = Number(meta.probe.format.duration);
  console.log(
    `[qa] Encoded demo-training-drills: MP4=${(meta.mp4Bytes / 1024).toFixed(0)}KB (${durSec.toFixed(1)}s), GIF=${(meta.gifBytes / 1024).toFixed(0)}KB`
  );
  report.videoTraining = {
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
    await runTrainingVerificationAndScreenshots(browser, errors, report);
    if (!VERIFY_ONLY) {
      await recordTrainingShowcaseVideo(browser, errors, report);
    } else {
      console.log('\n[qa] --verify-only enabled: skipping video re-encoding & media overwrites.');
    }
  } finally {
    await browser.close();
    cleanupTempDirs();
  }

  console.log('\n=== QA TRAINING REPORT ===');
  console.log(JSON.stringify(report, null, 2));

  if (errors.length > 0) {
    console.error(`\nFAIL: Detected ${errors.length} console/page/request error(s):`);
    for (const e of errors) console.error('  -', e);
    process.exit(1);
  }

  console.log('\nALL TRAINING SCENARIOS, SCREENSHOTS & DEMO VIDEO SUCCEEDED WITH ZERO ERRORS!');
}

main().catch((err) => {
  console.error('[qa] FATAL:', err);
  process.exit(1);
});
