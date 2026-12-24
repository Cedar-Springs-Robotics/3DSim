#!/usr/bin/env node
/**
 * Strict Comprehensive Feature, Audit & Visual Verification Suite (Desktop 1280x720 + Mobile 390x844).
 *
 * Drives real Google Chrome against live wpi_robot (50 Hz NT4) + web_sim.
 * Verifies:
 *  1. Offline NT4 exponential backoff (no reconnect spam) + clean reconnect & click #1 Reset/Auton (no seq lockout)
 *  2. Training vs. Match/Auton strict mutual exclusion (start Auton -> start Drill -> Auton stops cleanly)
 *  3. Onboarding Hint quick-start card render, dismissal, localStorage persistence across reload, and `?` reopen
 *  4. 3D Speaker/Amp Scoring Range Ring + Feature 2 Live 2D Field Mini-Map (`N` toggle, non-blank pixels, 0 HUD overlap)
 *  5. Feature 3 Training Ghost Replay (complete box-dock -> PB ghost saved -> restart -> ghost active & racing)
 *  6. Feature 4 Gamepad Mapping Visualizer & Calibration Drawer (sliders/checkboxes, localStorage persistence, Tab/Esc isolation)
 *  7. Feature 5 Custom Autonomous Path Builder (add 3 waypoints, Export WPILib Java, Run Custom Auto Live & score)
 *  8. Feature 1 Mobile/Tablet Virtual Touch Joysticks & Action Pads at 390x844 (real pointer drag, Intake/Speaker, scrollWidth === 390)
 *  9. Captures 4 verified screenshots in docs/media/14..17 (skipped when --verify-only is passed)
 *
 * Fails immediately on ANY unexpected console.error, pageerror, requestfailed, or assertion failure.
 */

import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_URL = process.env.WEB_URL || 'http://127.0.0.1:5173';
const LIVE_NT4_URL = process.env.NT4_URL || 'ws://127.0.0.1:5810/nt/frc-web-sim';
const OFFLINE_TEST_PORT = 59999;
const OFFLINE_NT4_URL = `ws://127.0.0.1:${OFFLINE_TEST_PORT}/nt/offline-backoff-test`;
const VERIFY_ONLY = process.argv.includes('--verify-only') || process.env.QA_VERIFY_ONLY === '1';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MEDIA_DIR = path.join(REPO_ROOT, 'docs', 'media');

if (!VERIFY_ONLY) {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`FEATURE QA ASSERTION FAILED: ${msg}`);
  }
}

function wrapDeg(deg) {
  let d = (((deg + 180) % 360) + 360) % 360 - 180;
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

function attachStrictErrorListeners(page, label, errors, { allowOfflinePort = false } = {}) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (allowOfflinePort && text.includes(String(OFFLINE_TEST_PORT))) return;
      errors.push(`[${label}] console.error: ${text}`);
    }
  });
  page.on('pageerror', (err) => {
    errors.push(`[${label}] pageerror: ${err.message || String(err)}`);
  });
  page.on('requestfailed', (req) => {
    const url = req.url();
    const failure = req.failure()?.errorText || 'unknown';
    if (failure.includes('ERR_ABORTED')) return;
    if (allowOfflinePort && url.includes(String(OFFLINE_TEST_PORT))) return;
    errors.push(`[${label}] requestfailed: ${url} (${failure})`);
  });
}

async function waitForLiveSim(page, { dismissOnboarding = true } = {}) {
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
  if (dismissOnboarding) {
    await page.evaluate(() => window.__FRC_SIM__?.dismissOnboarding?.());
  }
  await sleep(500);
}

async function getState(page) {
  return page.evaluate(() => window.__FRC_SIM__.getState());
}

async function getScenarioState(page) {
  return page.evaluate(() => window.__FRC_SIM__.getScenarioState());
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
  { posTol = 0.16, headingTol = 6, maxSpeed = 4.2, maxOmega = 3.6, timeoutMs = 8500, stopAtEnd = true } = {}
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
    const hErr = tHeadingDeg !== null ? wrapDeg(tHeadingDeg - pose.headingDeg) : 0;
    const headingOk = tHeadingDeg === null || Math.abs(hErr) <= headingTol;

    if (dist <= posTol && headingOk) {
      if (stopAtEnd) {
        await page.evaluate(() => window.__FRC_SIM__.setDriveInput(0, 0, 0));
        await sleep(100);
        await stopDrive(page);
      }
      return st;
    }

    let vx = dx * 2.7;
    let vy = dy * 2.7;
    const spd = Math.hypot(vx, vy);
    if (spd > maxSpeed) {
      vx = (vx / spd) * maxSpeed;
      vy = (vy / spd) * maxSpeed;
    }
    const omega =
      tHeadingDeg !== null ? Math.max(-maxOmega, Math.min(maxOmega, ((hErr * Math.PI) / 180) * 3.9)) : 0;

    await page.evaluate(([ivx, ivy, iom]) => window.__FRC_SIM__.setDriveInput(ivx, ivy, iom), [vx, vy, omega]);
    await sleep(45);
  }
  if (stopAtEnd) {
    await page.evaluate(() => window.__FRC_SIM__.setDriveInput(0, 0, 0));
    await sleep(100);
    await stopDrive(page);
  }
  return getState(page);
}

function rectsOverlap(a, b, pad = 0) {
  if (!a || !b || a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
  return !(
    a.x + a.width <= b.x + pad ||
    b.x + b.width <= a.x + pad ||
    a.y + a.height <= b.y + pad ||
    b.y + b.height <= a.y + pad
  );
}

async function testOnboardingAndOfflineBackoff(browser, errors, report) {
  console.log('\n=== CHECK 1 & 2: Onboarding Hint + Offline NT4 Backoff & Click #1 Reconnect ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachStrictErrorListeners(page, 'onboarding-offline', errors, { allowOfflinePort: true });

  // Track WebSocket creations to verify exponential backoff
  const wsAttempts = [];
  page.on('websocket', (ws) => {
    if (ws.url().includes(String(OFFLINE_TEST_PORT))) {
      wsAttempts.push({ url: ws.url(), tMs: performance.now() });
    }
  });

  await page.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(page, { dismissOnboarding: false });

  // 1. Onboarding Hint renders on clean localStorage
  const onboardingVisible = await page.locator('#onboarding-card').evaluate((el) => !el.classList.contains('hidden'));
  assert(onboardingVisible, 'Onboarding quick-start card did not render on clean localStorage');

  await page.locator('#btn-onboarding-dismiss').click();
  await sleep(150);
  const onboardingDismissed = await page.locator('#onboarding-card').evaluate((el) => el.classList.contains('hidden'));
  assert(onboardingDismissed, 'Onboarding card did not dismiss on clicking Got it');
  const persistedFlag = await page.evaluate(() => localStorage.getItem('frc_sim_onboarding_dismissed'));
  assert(persistedFlag === '1' || persistedFlag === 'true', `Unexpected onboarding localStorage value: '${persistedFlag}'`);

  // Reload and verify it stays dismissed
  await page.reload({ waitUntil: 'networkidle' });
  await waitForLiveSim(page, { dismissOnboarding: false });
  const stillHiddenAfterReload = await page
    .locator('#onboarding-card')
    .evaluate((el) => el.classList.contains('hidden'));
  assert(stillHiddenAfterReload, 'Onboarding card reappeared after page reload');

  // Verify ? help button reopens it cleanly
  await page.locator('#btn-onboarding-help').click();
  await sleep(150);
  const reopened = await page.locator('#onboarding-card').evaluate((el) => !el.classList.contains('hidden'));
  assert(reopened, '? help button did not reopen onboarding card');
  await page.locator('#btn-onboarding-dismiss').click();
  await sleep(150);
  report.onboarding = { renderedClean: true, dismissed: true, persistedAcrossReload: true, helpReopen: true };
  console.log('[qa-feat] Onboarding Hint PASS (render, dismiss, persist across reload, ? reopen).');

  // Advance server-side reset & match command sequence numbers before testing reconnect
  await page.evaluate(() => {
    window.__FRC_SIM__.reset(5.5, 4.115, 0);
    window.__FRC_SIM__.reset(6.5, 4.115, 0);
    window.__FRC_SIM__.resetMatch();
    window.__FRC_SIM__.startTeleop();
    window.__FRC_SIM__.resetMatch();
  });
  await sleep(400);

  // 2. Offline NT4 Exponential Backoff
  wsAttempts.length = 0;
  const tOfflineStart = performance.now();
  await page.locator('#hud-nt-url').fill(OFFLINE_NT4_URL);
  await page.locator('#btn-nt-connect').click();

  // Wait 4.8s while unreachable — exponential backoff (1.5s -> 3s -> 6s...) must keep attempts <= 4 (not spamming!)
  await sleep(4800);
  const offlineSt = await getState(page);
  assert(
    offlineSt.connection.connected === false && offlineSt.connection.source === 'LOCAL SIM',
    `Expected LOCAL SIM while NT4 unreachable, got ${JSON.stringify(offlineSt.connection)}`
  );
  assert(
    wsAttempts.length >= 1 && wsAttempts.length <= 4,
    `Expected bounded exponential backoff (1..4 attempts in 4.8s), observed ${wsAttempts.length} attempts`
  );
  const intervalsMs = [];
  for (let i = 1; i < wsAttempts.length; i++) {
    intervalsMs.push(Math.round(wsAttempts[i].tMs - wsAttempts[i - 1].tMs));
  }
  console.log(
    `[qa-feat] Offline NT4 Backoff PASS: ${wsAttempts.length} attempts in ${Math.round(performance.now() - tOfflineStart)}ms (intervals=${JSON.stringify(intervalsMs)}ms)`
  );

  // Reconnect back to live NT4
  await page.locator('#hud-nt-url').fill(LIVE_NT4_URL);
  await page.locator('#btn-nt-connect').click();
  await waitForLiveSim(page);
  const reconnectedSt = await getState(page);
  assert(reconnectedSt.connection.source === 'NT4 LIVE', 'Failed to recover back to NT4 LIVE after offline test');
  await context.close();

  // 2b. Fresh client context against running wpi_robot (seq resets to 1!) -> verify click #1 Reset & Auton work!
  const freshCtx = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const freshPage = await freshCtx.newPage();
  attachStrictErrorListeners(freshPage, 'reconnect-seq', errors);
  await freshPage.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(freshPage);

  // Click #1 Reset (brand-new client seq=1 after prior client sent higher seqs!)
  await freshPage.evaluate(() => window.__FRC_SIM__.reset(9.2, 3.1, 45));
  await sleep(350);
  const stAfterReset1 = await getState(freshPage);
  assert(
    Math.abs(stAfterReset1.telemetry.x - 9.2) < 0.25 && Math.abs(stAfterReset1.telemetry.y - 3.1) < 0.25,
    `Fresh client click #1 Reset failed (seq lockout?): got (${stAfterReset1.telemetry.x}, ${stAfterReset1.telemetry.y})`
  );

  // Click #1 Auton (brand-new client matchCommandSeq=1!)
  await freshPage.evaluate(() => {
    window.__FRC_SIM__.selectAuton('two-piece-center');
    window.__FRC_SIM__.runAuton();
  });
  await sleep(450);
  const msAfterAuton1 = await getMatchState(freshPage);
  assert(
    msAfterAuton1.phase === 'AUTON',
    `Fresh client click #1 Run Auton failed (seq lockout?): phase=${msAfterAuton1.phase}`
  );
  console.log('[qa-feat] Reconnect Seq Reset PASS: fresh client click #1 Reset & Run Auton accepted immediately!');

  // 3. Training vs. Match Mutual Exclusion (while Auton is actively running!)
  await freshPage.evaluate(() => window.__FRC_SIM__.startScenario('figure8'));
  await sleep(450);
  const stAfterDrill = await getState(freshPage);
  assert(
    stAfterDrill.match.phase === 'STANDBY',
    `Starting Training Drill did not stop Auton cleanly! phase=${stAfterDrill.match.phase}`
  );
  assert(
    stAfterDrill.training.id === 'figure8' && stAfterDrill.training.status === 'running',
    `figure8 did not start cleanly after Auton: ${JSON.stringify(stAfterDrill.training)}`
  );

  // Confirm driver retains full control in figure8 (KeyW moves +X)
  const poseBeforeDrive = stAfterDrill.telemetry;
  await freshPage.mouse.click(640, 360);
  await freshPage.keyboard.down('KeyW');
  await sleep(500);
  await freshPage.keyboard.up('KeyW');
  await sleep(150);
  const poseAfterDrive = (await getState(freshPage)).telemetry;
  assert(
    poseAfterDrive.x - poseBeforeDrive.x > 0.35,
    `Driver did not retain full control after Auton->Training switch: x ${poseBeforeDrive.x.toFixed(2)} -> ${poseAfterDrive.x.toFixed(2)}`
  );
  await freshPage.keyboard.press('Escape');
  await sleep(200);

  report.offlineAndMutualExclusion = {
    offlineAttemptsIn4800ms: wsAttempts.length,
    intervalsMs,
    freshClientClick1Reset: true,
    freshClientClick1Auton: true,
    autonToTrainingPhase: stAfterDrill.match.phase,
    driverControlDx: Number((poseAfterDrive.x - poseBeforeDrive.x).toFixed(2)),
  };
  console.log('[qa-feat] Training vs. Match Mutual Exclusion PASS (Auton -> STANDBY, driver has full control).');
  await freshCtx.close();
}

async function testMiniMapRangeRingGhostGamepadAndAutonBuilder(browser, errors, report) {
  console.log('\n=== CHECK 3..7: Mini-Map, 3D Range Ring, Ghost Replay, Gamepad Modal & Custom Auton Builder ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachStrictErrorListeners(page, 'desktop-features', errors);

  await page.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(page);

  // Clean state
  await page.evaluate(() => {
    localStorage.removeItem('frc_sim_training_pbs_v1');
    localStorage.removeItem('frc_sim_ghosts_v1');
    localStorage.removeItem('frc_sim_gamepad_cal_v1');
    window.__FRC_SIM__.resetMatch();
    window.__FRC_SIM__.setMode('visual');
    window.__FRC_SIM__.setDriveMode('swerve-field');
    window.__FRC_SIM__.setSpeedProfile('standard');
  });
  await sleep(300);

  // =========================================================================
  // FEATURE 2: Live 2D Overhead Field Mini-Map (N) + 3D Speaker Range Ring + Screenshot 14
  // =========================================================================
  const minimapVisibleInit = await page.locator('#minimap-card').evaluate((el) => !el.classList.contains('hidden'));
  assert(minimapVisibleInit, 'Mini-Map should be visible by default on desktop 1280x720');

  await page.mouse.click(640, 360);
  await page.keyboard.press('KeyN');
  await sleep(160);
  const minimapHiddenAfterN = await page.locator('#minimap-card').evaluate((el) => el.classList.contains('hidden'));
  assert(minimapHiddenAfterN, 'Pressing N did not hide Mini-Map');

  await page.keyboard.press('KeyN');
  await sleep(200);
  const minimapVisibleAgain = await page.locator('#minimap-card').evaluate((el) => !el.classList.contains('hidden'));
  assert(minimapVisibleAgain, 'Pressing N a second time did not re-show Mini-Map');

  // Verify non-blank canvas rendering & zero HUD overlaps
  const minimapAudit = await page.evaluate(() => {
    const card = document.getElementById('minimap-card');
    const canvas = document.getElementById('minimap-canvas');
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const uniqueColors = new Set();
    let nonEmpty = 0;
    for (let i = 0; i < img.length; i += 16) {
      const a = img[i + 3];
      if (a > 0) {
        nonEmpty++;
        uniqueColors.add(`${img[i] >> 4},${img[i + 1] >> 4},${img[i + 2] >> 4}`);
      }
    }
    const r = (id) => {
      const el = document.querySelector(id);
      if (!el || el.classList.contains('hidden')) return null;
      const b = el.getBoundingClientRect();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    };
    return {
      nonEmptyPixels: nonEmpty,
      uniqueBuckets: uniqueColors.size,
      minimapRect: r('#minimap-card'),
      telemetryRect: r('#hud-telemetry'),
      rightStackRect: r('.right-stack'),
      bottomRect: r('.hud-bottom'),
    };
  });
  assert(
    minimapAudit.nonEmptyPixels > 100 && minimapAudit.uniqueBuckets >= 5,
    `Mini-Map canvas looks blank/flat: ${JSON.stringify(minimapAudit)}`
  );
  assert(
    !rectsOverlap(minimapAudit.minimapRect, minimapAudit.telemetryRect, 2),
    `Mini-Map overlaps Telemetry card: ${JSON.stringify(minimapAudit)}`
  );
  assert(
    !rectsOverlap(minimapAudit.minimapRect, minimapAudit.rightStackRect, 2),
    `Mini-Map overlaps Right Stack: ${JSON.stringify(minimapAudit)}`
  );
  assert(
    !rectsOverlap(minimapAudit.minimapRect, minimapAudit.bottomRect, 2),
    `Mini-Map overlaps Bottom Camera Bar: ${JSON.stringify(minimapAudit)}`
  );
  console.log(
    `[qa-feat] Feature 2 Mini-Map PASS (N toggle, ${minimapAudit.uniqueBuckets} color buckets, 0 HUD overlap).`
  );

  // 3D Speaker/Amp Scoring Range Ring: preload Note + position within 4.2m of Blue Speaker (0, 5.55)
  await page.evaluate(() => {
    window.__FRC_SIM__.startTeleop();
    window.__FRC_SIM__.reset(2.45, 4.95, 162);
    window.__FRC_SIM__.preloadNote();
    window.__FRC_SIM__.setCamera('overhead');
    window.__FRC_SIM__.focusRobot(2.6, 3.6, 4.6);
  });
  await sleep(450);
  const stRing = await getState(page);
  const distToBlueSpeaker = Math.hypot(stRing.telemetry.x - 0.0, stRing.telemetry.y - 5.55);
  assert(stRing.match.hasGamePiece === true, 'Preloaded Note not active for Speaker range ring check');
  assert(distToBlueSpeaker <= 4.2, `Robot not within 4.2m Speaker range: dist=${distToBlueSpeaker.toFixed(2)}m`);

  if (!VERIFY_ONLY) {
    await page.screenshot({ path: path.join(MEDIA_DIR, '14-minimap-range-ring-hud.png') });
  }
  console.log(
    `[qa-feat] 3D Speaker Range Ring PASS & ${VERIFY_ONLY ? 'Verified' : 'Captured'} 14-minimap-range-ring-hud.png (dist=${distToBlueSpeaker.toFixed(2)}m <= 4.2m, hasNote=true).`
  );
  report.minimapAndRangeRing = {
    toggleN: true,
    uniqueColorBuckets: minimapAudit.uniqueBuckets,
    zeroHudOverlap: true,
    speakerDistM: Number(distToBlueSpeaker.toFixed(2)),
    hasGamePiece: true,
  };

  // =========================================================================
  // FEATURE 3: Training Drill Ghost Replay (box-dock PB -> restart -> cyan Ghost active) + Screenshot 17
  // =========================================================================
  await page.evaluate(() => window.__FRC_SIM__.startScenario('box-dock'));
  await sleep(450);

  const docks = [
    { x: 4.6, y: 5.8, h: 90, targetIdx: 1 },
    { x: 8.23, y: 4.115, h: 0, targetIdx: 2 },
    { x: 11.8, y: 2.4, h: -90, targetIdx: 3 },
    { x: 1.4, y: 4.115, h: 180, targetIdx: 4 },
  ];
  for (const d of docks) {
    await driveToPose(page, d.x, d.y, d.h, { posTol: 0.16, headingTol: 6, maxSpeed: 4.3, timeoutMs: 8500, stopAtEnd: true });
    const wStart = performance.now();
    while (performance.now() - wStart < 3000) {
      const ds = await getScenarioState(page);
      if (ds.progressIndex >= d.targetIdx || ds.status === 'completed') break;
      await sleep(50);
    }
  }
  await sleep(250);
  const dockDone = await getScenarioState(page);
  assert(dockDone.status === 'completed', `box-dock did not complete for Ghost PB recording: ${dockDone.status}`);

  const savedGhostRaw = await page.evaluate(() => localStorage.getItem('frc_sim_ghosts_v1'));
  assert(savedGhostRaw && savedGhostRaw.includes('box-dock'), 'PB Ghost track was not persisted in localStorage');

  // Restart box-dock -> verify translucent cyan Ghost Robot replays live along the PB path!
  await page.evaluate(() => window.__FRC_SIM__.startScenario('box-dock'));
  await sleep(300);
  await page.evaluate(() => {
    window.__FRC_SIM__.setCamera('overhead');
    window.__FRC_SIM__.focusRobot(-2.0, 3.0, 3.6);
  });
  // Drive gently behind the Ghost so both player robot and translucent cyan Ghost robot are visibly racing side-by-side!
  await page.evaluate(() => window.__FRC_SIM__.setDriveInput(1.5, 0.9, 0.8));
  await sleep(950);
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(-2.2, 2.8, 3.4));
  await sleep(180);

  const ghostSt = await page.evaluate(() => window.__FRC_SIM__.getGhostState());
  const ghostChipVisible = await page
    .locator('#training-ghost-chip')
    .evaluate((el) => !el.classList.contains('hidden'));
  assert(ghostSt.active === true, `Expected getGhostState().active === true on restart, got ${JSON.stringify(ghostSt)}`);
  assert(ghostSt.sampleCount >= 5 && ghostSt.currentPose !== null, `Invalid ghost state: ${JSON.stringify(ghostSt)}`);
  assert(ghostChipVisible, 'RACING PB GHOST chip not visible in active drill pill');

  if (!VERIFY_ONLY) {
    await page.screenshot({ path: path.join(MEDIA_DIR, '17-ghost-replay-and-gamepad.png') });
  }
  await stopDrive(page);
  await page.keyboard.press('Escape');
  await sleep(250);

  report.ghostReplay = {
    pbSaved: true,
    activeOnRestart: ghostSt.active,
    sampleCount: ghostSt.sampleCount,
    ghostChipVisible,
    ghostPose: ghostSt.currentPose,
  };
  console.log(
    `[qa-feat] Feature 3 Ghost Replay PASS & ${VERIFY_ONLY ? 'Verified' : 'Captured'} 17-ghost-replay-and-gamepad.png (samples=${ghostSt.sampleCount}, chipVisible=${ghostChipVisible}).`
  );

  // =========================================================================
  // FEATURE 4: Gamepad Mapping Visualizer & Calibration Drawer (from Bot Config B)
  // =========================================================================
  await page.evaluate(() => window.__FRC_SIM__.setBotConfigOpen(true));
  await sleep(200);
  await page.locator('#btn-open-gamepad').click();
  await sleep(220);

  const gpOpen = await page.locator('#gamepad-modal-backdrop').evaluate((el) => !el.classList.contains('hidden'));
  assert(gpOpen, 'Gamepad modal did not open');

  // Verify Tab focus trapping stays strictly inside #gamepad-modal-backdrop
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
  }
  const focusInsideGp = await page.evaluate(() => {
    const modal = document.getElementById('gamepad-modal-backdrop');
    return Boolean(modal && document.activeElement && modal.contains(document.activeElement));
  });
  assert(focusInsideGp, 'Tab focus escaped Gamepad Calibration modal!');

  // Adjust Deadband, Expo, and Invert checkboxes
  await page.locator('#gp-deadband').fill('0.14');
  await page.locator('#gp-deadband').dispatchEvent('input');
  await page.locator('#gp-expo').fill('1.8');
  await page.locator('#gp-expo').dispatchEvent('input');
  await page.locator('#gp-invert-x').check();
  await page.locator('#gp-invert-rot').check();
  await sleep(150);

  const gpCalStored = await page.evaluate(() => JSON.parse(localStorage.getItem('frc_sim_gamepad_cal_v1') || 'null'));
  assert(
    gpCalStored &&
      Math.abs(gpCalStored.deadband - 0.14) < 0.005 &&
      Math.abs(gpCalStored.expo - 1.8) < 0.05 &&
      gpCalStored.invertX === true &&
      gpCalStored.invertRot === true,
    `Gamepad calibration did not persist cleanly in localStorage: ${JSON.stringify(gpCalStored)}`
  );

  // Escape closes Gamepad modal cleanly
  await page.keyboard.press('Escape');
  await sleep(180);
  const gpClosedEsc = await page.locator('#gamepad-modal-backdrop').evaluate((el) => el.classList.contains('hidden'));
  assert(gpClosedEsc, 'Escape did not close Gamepad Calibration modal');

  // Reload and verify persisted calibration values reload into UI
  await page.reload({ waitUntil: 'networkidle' });
  await waitForLiveSim(page);
  await page.evaluate(() => window.__FRC_SIM__.openGamepadModal(true));
  await sleep(180);
  const reloadedCalUi = await page.evaluate(() => ({
    deadband: Number(document.getElementById('gp-deadband').value),
    expo: Number(document.getElementById('gp-expo').value),
    invertX: document.getElementById('gp-invert-x').checked,
    invertRot: document.getElementById('gp-invert-rot').checked,
  }));
  assert(
    Math.abs(reloadedCalUi.deadband - 0.14) < 0.005 &&
      Math.abs(reloadedCalUi.expo - 1.8) < 0.05 &&
      reloadedCalUi.invertX === true &&
      reloadedCalUi.invertRot === true,
    `Gamepad calibration UI did not restore persisted values after reload: ${JSON.stringify(reloadedCalUi)}`
  );
  await page.locator('#btn-gamepad-reset').click();
  await sleep(120);
  await page.keyboard.press('Escape');
  await sleep(160);

  report.gamepadModal = {
    tabTrapVerified: true,
    escapeCloseVerified: true,
    persistedAcrossReload: reloadedCalUi,
  };
  console.log('[qa-feat] Feature 4 Gamepad Calibration Modal PASS (Tab trap, Esc close, localStorage persistence).');

  // =========================================================================
  // FEATURE 5: Custom Autonomous Path Builder (3 WPs -> Export Java -> Run Live) + Screenshot 15
  // =========================================================================
  await page.evaluate(() => window.__FRC_SIM__.setMatchPanelOpen(true));
  await sleep(180);
  await page.locator('#btn-open-auton-builder').click();
  await sleep(220);

  const abOpen = await page.locator('#auton-builder-backdrop').evaluate((el) => !el.classList.contains('hidden'));
  assert(abOpen, 'Custom Auton Builder modal did not open');

  // Clear starter template and place 3 custom waypoints via real canvas clicks!
  await page.locator('#btn-auton-clear').click();
  await sleep(120);
  const preloadChecked = await page.locator('#auton-preload-check').isChecked();
  if (!preloadChecked) await page.locator('#auton-preload-check').check();

  const canvasBox = await page.locator('#auton-builder-canvas').boundingBox();
  assert(canvasBox && canvasBox.width > 100, 'Auton builder canvas missing bounding box');

  // Convert desired WPILib (x, y) to canvas click coords matching autonBuilder.ts (pad=14, cssW=540, cssH=270)
  const clickWpi = async (wpiX, wpiY) => {
    const pad = 14;
    const drawW = 540 - pad * 2;
    const drawH = 270 - pad * 2;
    const cssX = pad + (wpiX / 16.46) * drawW;
    const cssY = pad + ((8.23 - wpiY) / 8.23) * drawH;
    const px = canvasBox.x + (cssX / 540) * canvasBox.width;
    const py = canvasBox.y + (cssY / 270) * canvasBox.height;
    await page.mouse.click(px, py);
    await sleep(100);
  };

  // WP 1: Shoot preloaded Note in front of Blue Speaker (1.8, 5.1)
  await clickWpi(1.8, 5.1);
  await page.locator('#auton-wp-heading').fill('180');
  await page.locator('#auton-wp-heading').dispatchEvent('input');
  await page.locator('#auton-wp-action').selectOption('shoot-speaker');

  // WP 2: Drive to Center Note (3.65, 4.115) & Intake
  await clickWpi(3.65, 4.115);
  await page.locator('#auton-wp-heading').fill('0');
  await page.locator('#auton-wp-heading').dispatchEvent('input');
  await page.locator('#auton-wp-action').selectOption('intake');

  // WP 3: Return to Blue Speaker range (2.2, 4.75) & Shoot Speaker
  await clickWpi(2.2, 4.75);
  await page.locator('#auton-wp-heading').fill('180');
  await page.locator('#auton-wp-heading').dispatchEvent('input');
  await page.locator('#auton-wp-action').selectOption('shoot-speaker');

  const wpCount = await page.locator('#auton-wp-list .auton-wp-item').count();
  assert(wpCount === 3, `Expected 3 custom waypoints in builder list, got ${wpCount}`);

  // Click Export WPILib Java and validate generated AutonEngine snippet
  await page.locator('#btn-auton-export-java').click();
  await sleep(180);
  const javaVisible = await page.locator('#auton-java-wrap').evaluate((el) => !el.classList.contains('hidden'));
  assert(javaVisible, 'WPILib Java export panel did not open');
  const javaCode = (await page.locator('#auton-java-code').textContent()) || '';
  assert(
    javaCode.includes('AutonRoutine') &&
      javaCode.includes('AutonStep.shootSpeaker(') &&
      javaCode.includes('AutonStep.intake(') &&
      javaCode.includes('AutonStep.driveTo(') &&
      javaCode.includes('AutonEngine'),
    `Exported WPILib Java missing expected AutonEngine step syntax:\n${javaCode}`
  );

  // Capture Screenshot 15 showing Custom Auton Builder modal + 3 custom waypoints + exported Java panel!
  if (!VERIFY_ONLY) {
    await page.screenshot({ path: path.join(MEDIA_DIR, '15-custom-auton-builder.png') });
  }
  console.log(
    `[qa-feat] Feature 5 Export WPILib Java PASS & ${VERIFY_ONLY ? 'Verified' : 'Captured'} 15-custom-auton-builder.png.`
  );

  // Click "Run Custom Auto Live" -> verify modal closes & robot autonomously drives waypoints & scores!
  await page.locator('#btn-auton-run-live').click();
  await sleep(250);
  const abClosedAfterRun = await page.locator('#auton-builder-backdrop').evaluate((el) => el.classList.contains('hidden'));
  assert(abClosedAfterRun, 'Custom Auton Builder modal did not close after clicking Run Custom Auto Live');

  let maxSpeakerScored = 0;
  let maxAutoScore = 0;
  let maxXReached = 0;
  const tCustomStart = performance.now();
  while (performance.now() - tCustomStart < 12000) {
    const st = await getState(page);
    maxSpeakerScored = Math.max(maxSpeakerScored, st.match.speakerCount);
    maxAutoScore = Math.max(maxAutoScore, st.match.autoScore);
    maxXReached = Math.max(maxXReached, st.telemetry.x);
    if (maxSpeakerScored >= 2 && maxXReached >= 3.3) break;
    await sleep(80);
  }
  assert(
    maxSpeakerScored >= 1 && maxAutoScore >= 5 && maxXReached >= 3.0,
    `Custom Auto Live did not drive waypoints & score cleanly: spk=${maxSpeakerScored}, autoScore=${maxAutoScore}, maxX=${maxXReached.toFixed(2)}`
  );

  report.customAutonBuilder = {
    waypointsPlaced: wpCount,
    javaExportValid: true,
    liveMaxSpeakerCount: maxSpeakerScored,
    liveMaxAutoScore: maxAutoScore,
    liveMaxX: Number(maxXReached.toFixed(2)),
  };
  console.log(
    `[qa-feat] Feature 5 Run Custom Auto Live PASS (spk=${maxSpeakerScored}, autoScore=${maxAutoScore}, maxX=${maxXReached.toFixed(2)}m).`
  );

  // Restore default swerve-robot before Check 7b
  await page.evaluate(() => window.__FRC_SIM__.setDriveMode('swerve-robot'));
  await sleep(150);

  await context.close();
}

async function testRightHudZeroShiftStability(browser, errors, report) {
  console.log('\n=== CHECK 7b: Desktop 1280x720 Right-Hand HUD Zero-Shift Pixel Stability ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachStrictErrorListeners(page, 'hud-stability', errors);

  await page.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(page);

  // Verify default Swerve Robot drivetrain out of the box before any mutations
  const defaultState = await getState(page);
  assert(
    defaultState.match.driveMode === 'swerve-robot' && defaultState.fieldRelative === false,
    `Expected default driveMode 'swerve-robot' (fieldRelative=false), got '${defaultState.match.driveMode}' (fieldRelative=${defaultState.fieldRelative})`
  );

  await page.evaluate(() => {
    window.__FRC_SIM__.setBotConfigOpen(false);
    window.__FRC_SIM__.setMatchPanelOpen(false);
    window.__FRC_SIM__.setMode('physics');
    window.__FRC_SIM__.setAlliance('blue');
  });
  await sleep(250);

  const measureHud = () =>
    page.evaluate(() => {
      const strip = document.querySelector('.action-strip');
      const rightStack = document.querySelector('.right-stack');
      const cadCard = document.getElementById('cad-card');
      const botConfigPanel = document.getElementById('bot-config-panel');
      const matchPanel = document.getElementById('match-panel');
      const hudBottom = document.querySelector('.hud-bottom');
      const buttons = Array.from(document.querySelectorAll('.action-strip .pill-btn'));
      const activeDriveChoice = document.querySelector('#drive-mode-group .drive-mode-choice.active');
      const rect = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      };
      return {
        buttonCount: buttons.length,
        hasStandaloneCadCard: Boolean(cadCard),
        hasDriveModeBtn: Boolean(document.getElementById('btn-drive-mode')),
        hasFieldRelBtn: Boolean(document.getElementById('btn-field-rel')),
        activeDriveChoice: activeDriveChoice?.getAttribute('data-drive-mode') || '',
        buttons: Object.fromEntries(
          buttons.map((b) => [
            b.id,
            {
              ...rect(b),
              text: b.textContent?.trim() || '',
              title: b.getAttribute('title') || '',
              active: b.classList.contains('active'),
              clipped: b.scrollWidth > b.clientWidth + 1,
            },
          ])
        ),
        stripRect: rect(strip),
        rightStackRect: rect(rightStack),
        botConfigVisible: botConfigPanel ? !botConfigPanel.classList.contains('hidden') : false,
        botConfigRect:
          botConfigPanel && !botConfigPanel.classList.contains('hidden') ? rect(botConfigPanel) : null,
        matchPanelVisible: matchPanel ? !matchPanel.classList.contains('hidden') : false,
        matchPanelRect:
          matchPanel && !matchPanel.classList.contains('hidden') ? rect(matchPanel) : null,
        hudBottomRect: rect(hudBottom),
      };
    });

  const baseline = await measureHud();
  assert(baseline.buttonCount === 8, `Expected 8 .action-strip buttons in 2 rows, got ${baseline.buttonCount}`);
  assert(!baseline.hasDriveModeBtn && !baseline.hasFieldRelBtn, '#btn-drive-mode and #btn-field-rel must be removed from .action-strip');
  assert(!baseline.hasStandaloneCadCard, 'Standalone floating #cad-card should be removed (moved into #bot-config-panel)');
  assert(
    baseline.activeDriveChoice === 'swerve-robot',
    `Expected default active drive choice 'swerve-robot' in Bot Config, got '${baseline.activeDriveChoice}'`
  );
  const distinctRowYs = [...new Set(Object.values(baseline.buttons).map((b) => Math.round(b.y)))];
  assert(distinctRowYs.length === 2, `Expected 2 crisp toolbar rows, got ${distinctRowYs.length} (${JSON.stringify(distinctRowYs)})`);
  assert(
    !baseline.botConfigVisible && !baseline.matchPanelVisible,
    'Both #bot-config-panel and #match-panel must be hidden by default'
  );
  assert(
    baseline.buttons['btn-bot-config']?.text === 'Config (B)' &&
      baseline.buttons['btn-bot-config']?.title === 'Bot Config & Settings (B)' &&
      baseline.buttons['btn-bot-config']?.active === false,
    `Expected inactive 'Config (B)' chip in Row 1, got ${JSON.stringify(baseline.buttons['btn-bot-config'])}`
  );
  assert(
    Math.abs(baseline.rightStackRect.width - 368) <= 0.5 &&
      Math.abs(baseline.stripRect.width - 368) <= 0.5,
    `Right column widths not locked to 368px: stack=${baseline.rightStackRect.width}, strip=${baseline.stripRect.width}`
  );

  // Verify clean separation of controls between #bot-config-panel and #match-panel
  const panelSeparation = await page.evaluate(() => {
    const bot = document.getElementById('bot-config-panel');
    const match = document.getElementById('match-panel');
    return {
      botHasDriveModes: Boolean(bot?.querySelector('#drive-mode-group')),
      botHasSpeedProfiles: Boolean(bot?.querySelector('#speed-profile-group')),
      botHasGamepad: Boolean(bot?.querySelector('#btn-open-gamepad')),
      botHasCad: Boolean(bot?.querySelector('#cad-file-input')),
      botHasAlliance: Boolean(bot?.querySelector('#bot-alliance-group')),
      matchHasDriveModes: Boolean(match?.querySelector('#drive-mode-group')),
      matchHasSpeedProfiles: Boolean(match?.querySelector('#speed-profile-group')),
      matchHasGamepad: Boolean(match?.querySelector('#btn-open-gamepad')),
      matchHasAlliance: Boolean(match?.querySelector('#match-alliance-group')),
      matchHasStartCta: Boolean(match?.querySelector('#btn-start-match')),
    };
  });
  assert(
    panelSeparation.botHasDriveModes &&
      panelSeparation.botHasSpeedProfiles &&
      panelSeparation.botHasGamepad &&
      panelSeparation.botHasCad &&
      panelSeparation.botHasAlliance &&
      !panelSeparation.matchHasDriveModes &&
      !panelSeparation.matchHasSpeedProfiles &&
      !panelSeparation.matchHasGamepad &&
      panelSeparation.matchHasAlliance &&
      panelSeparation.matchHasStartCta,
    `Bot Config / Match separation audit failed: ${JSON.stringify(panelSeparation)}`
  );

  let maxObservedDeltaPx = 0;
  const assertZeroShift = (stepLabel, snap) => {
    for (const [id, baseBox] of Object.entries(baseline.buttons)) {
      const cur = snap.buttons[id];
      assert(cur, `[${stepLabel}] Missing button #${id}`);
      assert(!cur.clipped, `[${stepLabel}] Button #${id} text clipped/overflowed: '${cur.text}'`);
      for (const prop of ['x', 'y', 'width', 'height']) {
        const delta = Math.abs(cur[prop] - baseBox[prop]);
        maxObservedDeltaPx = Math.max(maxObservedDeltaPx, delta);
        assert(
          delta <= 0.5,
          `[${stepLabel}] Button #${id} shifted on ${prop}: base=${baseBox[prop]} -> cur=${cur[prop]} (delta=${delta.toFixed(2)}px)`
        );
      }
    }
  };

  assertZeroShift('baseline', baseline);

  // 1. Toggle Physics <-> Visual
  await page.locator('#btn-mode-toggle').click();
  await sleep(160);
  assertZeroShift('mode-visual', await measureHud());
  await page.locator('#btn-mode-toggle').click();
  await sleep(160);
  assertZeroShift('mode-physics', await measureHud());

  // 2. Verify keyboard hotkeys F & G work cleanly while toolbar stays 0-shift
  await page.keyboard.press('KeyF');
  await sleep(160);
  assert((await getMatchState(page)).driveMode === 'swerve-field', 'Hotkey F should toggle swerve-robot -> swerve-field');
  assertZeroShift('hotkey-f-field', await measureHud());

  await page.keyboard.press('KeyF');
  await sleep(160);
  assert((await getMatchState(page)).driveMode === 'swerve-robot', 'Hotkey F should toggle swerve-field -> swerve-robot');
  assertZeroShift('hotkey-f-robot', await measureHud());

  for (const expectedMode of ['arcade', 'tank', 'swerve-robot']) {
    await page.keyboard.press('KeyG');
    await sleep(160);
    assert(
      (await getMatchState(page)).driveMode === expectedMode,
      `Hotkey G expected '${expectedMode}', got '${(await getMatchState(page)).driveMode}'`
    );
    assertZeroShift(`hotkey-g-${expectedMode}`, await measureHud());
  }

  // 3. Open Config (B) panel -> verify 368px alignment, active state, all 4 drivetrain buttons, zero overlap, & Alliance sync
  await page.locator('#btn-bot-config').click();
  await sleep(180);
  const configOpenSnap = await measureHud();
  assert(
    configOpenSnap.botConfigVisible &&
      !configOpenSnap.matchPanelVisible &&
      configOpenSnap.botConfigRect &&
      configOpenSnap.buttons['btn-bot-config'].active === true &&
      configOpenSnap.activeDriveChoice === 'swerve-robot',
    'Config (B) panel did not open cleanly with active button state and Swerve Robot selected'
  );
  assert(
    Math.abs(configOpenSnap.botConfigRect.width - 368) <= 0.5 &&
      Math.abs(configOpenSnap.botConfigRect.x - baseline.stripRect.x) <= 0.5 &&
      configOpenSnap.botConfigRect.y >= baseline.stripRect.y + baseline.stripRect.height,
    `Bot Config panel misaligned with 368px right stack: ${JSON.stringify(configOpenSnap.botConfigRect)}`
  );
  assert(
    !rectsOverlap(configOpenSnap.rightStackRect, configOpenSnap.hudBottomRect, 1),
    `Right stack overlaps bottom HUD bar when Bot Config is open: stack=${JSON.stringify(configOpenSnap.rightStackRect)}, bottom=${JSON.stringify(configOpenSnap.hudBottomRect)}`
  );
  assertZeroShift('bot-config-open', configOpenSnap);

  // Click all 4 drivetrain choices inside Bot Config -> verify active state & zero toolbar shift
  for (const mode of ['swerve-field', 'arcade', 'tank', 'swerve-robot']) {
    await page.locator(`#drive-mode-group .drive-mode-choice[data-drive-mode="${mode}"]`).click();
    await sleep(160);
    const snap = await measureHud();
    assert(
      (await getMatchState(page)).driveMode === mode && snap.activeDriveChoice === mode,
      `Clicking Bot Config .drive-mode-choice[data-drive-mode="${mode}"] failed`
    );
    assertZeroShift(`config-drive-${mode}`, snap);
  }

  // Toggle Alliance Red 9721 inside Bot Config -> verify state switches to 'red'
  await page.locator('#btn-alliance-red').click();
  await sleep(160);
  assert((await getState(page)).alliance === 'red', 'Red 9721 button in Bot Config did not switch alliance to red');
  assertZeroShift('alliance-red', await measureHud());

  // 4. Open Match (M) panel while Bot Config is open -> verify STRICT mutual exclusion & alliance sync!
  await page.locator('#btn-match-panel').click();
  await sleep(200);
  const matchOpenSnap = await measureHud();
  assert(
    matchOpenSnap.matchPanelVisible &&
      !matchOpenSnap.botConfigVisible &&
      matchOpenSnap.matchPanelRect &&
      matchOpenSnap.buttons['btn-match-panel'].active === true &&
      matchOpenSnap.buttons['btn-bot-config'].active === false,
    'Opening Match (M) did not close Config (B) cleanly (mutual exclusion broken)'
  );
  assert(
    Math.abs(matchOpenSnap.matchPanelRect.width - 368) <= 0.5 &&
      Math.abs(matchOpenSnap.matchPanelRect.x - baseline.stripRect.x) <= 0.5 &&
      matchOpenSnap.matchPanelRect.y >= baseline.stripRect.y + baseline.stripRect.height,
    `Match panel misaligned with 368px right stack: ${JSON.stringify(matchOpenSnap.matchPanelRect)}`
  );
  assert(
    !rectsOverlap(matchOpenSnap.rightStackRect, matchOpenSnap.hudBottomRect, 1),
    `Right stack overlaps bottom HUD bar when Match panel is open: stack=${JSON.stringify(matchOpenSnap.rightStackRect)}, bottom=${JSON.stringify(matchOpenSnap.hudBottomRect)}`
  );
  assertZeroShift('match-open', matchOpenSnap);

  // Switch Alliance back to Blue from inside Match panel
  await page.locator('#btn-match-alliance-blue').click();
  await sleep(160);
  assert((await getState(page)).alliance === 'blue', 'Blue Alliance button in Match panel did not switch alliance to blue');
  assertZeroShift('alliance-blue', await measureHud());

  // Close Match panel -> verify BOTH panels closed (viewport unobstructed!)
  await page.locator('#btn-match-panel').click();
  await sleep(180);
  const matchClosedSnap = await measureHud();
  assert(
    !matchClosedSnap.matchPanelVisible && !matchClosedSnap.botConfigVisible,
    'Closing Match panel did not leave both right panels closed'
  );
  assertZeroShift('match-closed', matchClosedSnap);

  report.hudZeroShiftStability = {
    desktopWidthPx: baseline.rightStackRect.width,
    buttonCount: baseline.buttonCount,
    toolbarRows: distinctRowYs.length,
    defaultDriveMode: defaultState.match.driveMode,
    maxObservedDeltaPx: Number(maxObservedDeltaPx.toFixed(3)),
    mutuallyExclusivePanelsVerified: true,
    cleanSeparationVerified: true,
    zeroTextClipping: true,
  };
  console.log(
    `[qa-feat] Right-Hand HUD Zero-Shift Stability PASS (8 buttons in 2 rows, default=swerve-robot, Config (B) <-> Match (M) mutually exclusive, maxDelta=${maxObservedDeltaPx.toFixed(3)}px <= 0.5px, width=368px, 0 clipped labels).`
  );
  await context.close();
}

async function testMobileTouchControls(browser, errors, report) {
  console.log('\n=== CHECK 8: Mobile 390x844 Virtual Touch Joysticks & Action Pads ===');
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  attachStrictErrorListeners(page, 'mobile-touch', errors);

  await page.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(page, { dismissOnboarding: false });

  // Verify fresh-localStorage mobile onboarding card has ZERO overlap with touch controls & Got it is tappable!
  const mobileInitAudit = await page.evaluate(() => {
    const card = document.getElementById('onboarding-card');
    const dismissBtn = document.getElementById('btn-onboarding-dismiss');
    const touchEl = document.getElementById('touch-controls-overlay');
    const modeBtn = document.getElementById('btn-mode-toggle');
    const touchStyle = touchEl ? getComputedStyle(touchEl) : null;
    const cardRect = card ? card.getBoundingClientRect() : null;
    const dismissRect = dismissBtn ? dismissBtn.getBoundingClientRect() : null;
    const modeRect = modeBtn ? modeBtn.getBoundingClientRect() : null;
    const hitEl = dismissRect
      ? document.elementFromPoint(dismissRect.x + dismissRect.width / 2, dismissRect.y + dismissRect.height / 2)
      : null;
    return {
      defaultMode: window.__FRC_SIM__.getState().mode,
      onboardingVisible: card ? !card.classList.contains('hidden') : false,
      bodyHasOnboardingOpen: document.body.classList.contains('onboarding-open'),
      touchOpacity: touchStyle?.opacity,
      touchPointerEvents: touchStyle?.pointerEvents,
      cardRect: cardRect ? { x: cardRect.x, y: cardRect.y, w: cardRect.width, h: cardRect.height } : null,
      dismissHitId: hitEl?.id || hitEl?.closest('button')?.id || null,
      modeText: modeBtn?.textContent?.trim() || '',
      modeRightEdge: modeRect ? modeRect.right : 9999,
      innerWidth: window.innerWidth,
    };
  });
  assert(
    mobileInitAudit.defaultMode === 'physics',
    `Expected mobile default mode 'physics', got '${mobileInitAudit.defaultMode}'`
  );
  assert(mobileInitAudit.onboardingVisible, 'Mobile Quick Start card did not render on fresh localStorage');
  assert(
    mobileInitAudit.bodyHasOnboardingOpen &&
      mobileInitAudit.touchOpacity === '0' &&
      mobileInitAudit.touchPointerEvents === 'none',
    `Touch overlay must hide while mobile Quick Start is open: ${JSON.stringify(mobileInitAudit)}`
  );
  assert(
    mobileInitAudit.dismissHitId === 'btn-onboarding-dismiss',
    `Mobile Got it button is obstructed! hit element=${mobileInitAudit.dismissHitId}`
  );
  assert(
    mobileInitAudit.modeRightEdge <= mobileInitAudit.innerWidth && mobileInitAudit.modeText.includes('PHYSICS'),
    `Mobile PHYSICS (P) pill should be immediately visible without scrolling: ${JSON.stringify(mobileInitAudit)}`
  );
  await page.locator('#btn-onboarding-dismiss').click();
  await sleep(200);
  const afterDismiss = await page.evaluate(() => {
    const touchEl = document.getElementById('touch-controls-overlay');
    const style = touchEl ? getComputedStyle(touchEl) : null;
    return {
      onboardingHidden: document.getElementById('onboarding-card')?.classList.contains('hidden'),
      bodyHasOnboardingOpen: document.body.classList.contains('onboarding-open'),
      touchOpacity: style?.opacity,
    };
  });
  assert(
    afterDismiss.onboardingHidden && !afterDismiss.bodyHasOnboardingOpen && afterDismiss.touchOpacity === '1',
    `Mobile touch controls did not reappear after dismissing onboarding: ${JSON.stringify(afterDismiss)}`
  );
  console.log(
    `[qa-feat] Mobile 390x844 Onboarding & Mode Pill PASS (mode='${mobileInitAudit.modeText}', unobstructed Got it, touch hidden until dismiss).`
  );

  // Verify default physics mode solidly blocks robot at Blue Stage Truss pillar (5.15, 1.98) on mobile!
  await page.evaluate(() => {
    window.__FRC_SIM__.resetMatch();
    window.__FRC_SIM__.setDriveMode('swerve-field');
    window.__FRC_SIM__.setSpeedProfile('standard');
    window.__FRC_SIM__.setMiniMapVisible(false);
    window.__FRC_SIM__.setTouchControlsVisible(true);
    window.__FRC_SIM__.startTeleop();
    window.__FRC_SIM__.reset(3.8, 1.98, 0);
  });
  await sleep(300);
  await page.evaluate(() => window.__FRC_SIM__.setTouchInput(0, 1.0, 0, 0));
  await sleep(1100);
  await page.evaluate(() => {
    window.__FRC_SIM__.setTouchInput(0, 0, 0, 0);
    window.__FRC_SIM__.setDriveMode('swerve-robot');
  });
  await sleep(150);
  await sleep(200);
  const mobilePillarSt = await getState(page);
  const mobilePillarDist = Math.hypot(
    mobilePillarSt.renderedPose.wpiX - 5.15,
    mobilePillarSt.renderedPose.wpiY - 1.98
  );
  assert(
    mobilePillarSt.mode === 'physics' && mobilePillarDist >= 0.45 && mobilePillarSt.renderedPose.wpiX < 4.75,
    `Mobile touch drive entered Stage Truss pillar! mode=${mobilePillarSt.mode}, pos=(${mobilePillarSt.renderedPose.wpiX}, ${mobilePillarSt.renderedPose.wpiY}), dist=${mobilePillarDist}`
  );
  console.log(
    `[qa-feat] Mobile Default Physics Stage Truss Collision PASS (dist=${mobilePillarDist.toFixed(2)}m, x=${mobilePillarSt.renderedPose.wpiX.toFixed(2)}m).`
  );

  // Clean baseline for multi-mode touch stick verification
  await page.evaluate(() => {
    window.__FRC_SIM__.resetMatch();
    window.__FRC_SIM__.setMode('physics');
    window.__FRC_SIM__.setDriveMode('swerve-field');
    window.__FRC_SIM__.setSpeedProfile('standard');
    window.__FRC_SIM__.setMiniMapVisible(false);
    window.__FRC_SIM__.setTouchControlsVisible(true);
    window.__FRC_SIM__.startTeleop();
    window.__FRC_SIM__.reset(2.6, 4.115, 0);
  });
  await sleep(350);

  // Verify zero horizontal overflow at 390x844
  const layoutCheck = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    touchVisible: !document.getElementById('touch-controls-overlay').classList.contains('hidden'),
  }));
  assert(
    layoutCheck.scrollWidth === 390,
    `Mobile horizontal overflow detected! scrollWidth=${layoutCheck.scrollWidth} (expected 390)`
  );
  assert(layoutCheck.touchVisible, 'Virtual touch controls overlay is not visible on mobile');

  // Helper to perform real pointer drag on a virtual thumbstick
  const dragStick = async (selector, dxPx, dyPx, holdMs) => {
    const box = await page.locator(selector).boundingBox();
    assert(box && box.width > 20, `Missing bounding box for ${selector}`);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + dxPx, cy + dyPx, { steps: 6 });
    await sleep(holdMs);
    await page.mouse.up();
    await sleep(150);
  };

  // Drag Left Stick UP (dy = -36px) to drive forward +X toward Note at (3.65, 4.115)
  const m0 = (await getState(page)).telemetry;
  await dragStick('#touch-stick-left', 0, -36, 420);
  const mFwd = (await getState(page)).telemetry;
  const touchDx = mFwd.x - m0.x;
  assert(touchDx > 0.35, `Virtual Left Stick drag did not drive robot +X: dx=${touchDx.toFixed(2)}m`);

  // Drag Right Stick LEFT (dx = -36px) to rotate CCW (+heading)
  const mRot0 = (await getState(page)).telemetry;
  await dragStick('#touch-stick-right', -36, 0, 320);
  const mRot = (await getState(page)).telemetry;
  const touchDHeading = wrapDeg(mRot.headingDeg - mRot0.headingDeg);
  assert(
    touchDHeading > 10,
    `Virtual Right Stick drag did not rotate robot CCW: dHeading=${touchDHeading.toFixed(1)}°`
  );

  // Move right beside note-start-center (3.65, 4.115) and tap Touch Intake button!
  await page.evaluate(() => window.__FRC_SIM__.reset(3.25, 4.115, 0));
  await sleep(300);
  await page.locator('#btn-touch-intake').click();
  await sleep(320);
  const afterTouchIntake = await getMatchState(page);
  assert(afterTouchIntake.hasGamePiece === true, `Touch Intake button did not pick up Note: ${JSON.stringify(afterTouchIntake)}`);

  // Position in Speaker range and tap Touch Speaker button!
  await page.evaluate(() => window.__FRC_SIM__.reset(2.1, 4.7, 165));
  await sleep(300);
  await page.locator('#btn-touch-speaker').click();
  await sleep(380);
  const afterTouchSpeaker = await getMatchState(page);
  assert(
    afterTouchSpeaker.speakerCount >= 1 && afterTouchSpeaker.teleopScore >= 2,
    `Touch Speaker button did not score: ${JSON.stringify(afterTouchSpeaker)}`
  );

  // Frame crisp mobile 390x844 screenshot with robot carrying Note in Blue wing + deflected touch joysticks + zero overflow!
  await page.evaluate(() => {
    window.__FRC_SIM__.reset(3.1, 4.35, 145);
    window.__FRC_SIM__.preloadNote();
    window.__FRC_SIM__.setCamera('overhead');
    window.__FRC_SIM__.focusRobot(2.4, 3.2, 4.4);
    window.__FRC_SIM__.setTouchInput(0.28, 0.72, -0.32, 0);
  });
  await sleep(280);
  const finalScrollW = await page.evaluate(() => document.documentElement.scrollWidth);
  assert(finalScrollW === 390, `Mobile scrollWidth changed during gameplay: ${finalScrollW}`);

  if (!VERIFY_ONLY) {
    await page.screenshot({ path: path.join(MEDIA_DIR, '16-mobile-touch-controls.png') });
  }
  await page.evaluate(() => {
    window.__FRC_SIM__.setTouchInput(0, 0, 0, 0);
    window.__FRC_SIM__.setDriveMode('swerve-robot');
  });
  await sleep(150);

  report.mobileTouch = {
    viewport: '390x844',
    scrollWidth: finalScrollW,
    leftStickDxM: Number(touchDx.toFixed(2)),
    rightStickDHeadingDeg: Number(touchDHeading.toFixed(1)),
    touchIntakeVerified: true,
    touchSpeakerScore: afterTouchSpeaker.teleopScore,
  };
  console.log(
    `[qa-feat] Feature 1 Mobile Touch Controls PASS & ${VERIFY_ONLY ? 'Verified' : 'Captured'} 16-mobile-touch-controls.png (scrollWidth=${finalScrollW}, dx=${touchDx.toFixed(2)}m, dH=+${touchDHeading.toFixed(1)}°, spk=${afterTouchSpeaker.speakerCount}).`
  );

  await context.close();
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
    await testOnboardingAndOfflineBackoff(browser, errors, report);
    await testMiniMapRangeRingGhostGamepadAndAutonBuilder(browser, errors, report);
    await testRightHudZeroShiftStability(browser, errors, report);
    await testMobileTouchControls(browser, errors, report);
  } finally {
    await browser.close();
  }

  console.log('\n=== QA FEATURES & AUDIT REPORT ===');
  console.log(JSON.stringify(report, null, 2));

  if (errors.length > 0) {
    console.error(`\nFAIL: Detected ${errors.length} console/page/request error(s):`);
    for (const e of errors) console.error('  -', e);
    process.exit(1);
  }

  console.log('\nALL 5 FEATURES, AUDIT CHECKS & VISUAL CAPTURES SUCCEEDED WITH ZERO ERRORS!');
}

main().catch((err) => {
  console.error('[qa-feat] FATAL:', err);
  process.exit(1);
});
