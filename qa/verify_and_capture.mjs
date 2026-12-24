#!/usr/bin/env node
/**
 * Strict Browser QA, Functional Verification, Screenshot & Demo Video Capture Suite.
 *
 * Drives real Google Chrome (Apple Metal WebGL2) against live wpi_robot (50 Hz NT4) + web_sim.
 * Fails immediately on ANY console error, uncaught pageerror, failed asset request, or assertion failure.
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
const SAMPLE_GLB = path.join(REPO_ROOT, 'docs', 'assets', 'sample-maxswerve-cad.glb');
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

function wrapDeg(deg) {
  let d = (((deg + 180) % 360) + 360) % 360 - 180;
  if (d <= -180) d += 360;
  return d;
}

function wrapRad(rad) {
  const twoPi = Math.PI * 2;
  let r = (((rad + Math.PI) % twoPi) + twoPi) % twoPi - Math.PI;
  if (r <= -Math.PI) r += twoPi;
  return r;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`QA ASSERTION FAILED: ${msg}`);
  }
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
    // Ignore aborted websocket on page close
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
    { timeout: 15000 }
  );
  // Dismiss optional onboarding hint so legacy checks focus cleanly on canvas
  await page.evaluate(() => window.__FRC_SIM__?.dismissOnboarding?.());
  // Let telemetry Hz settle for 600ms
  await sleep(600);
  // Make sure canvas has focus for keyboard events
  await page.mouse.click(640, 360);
}

async function getState(page) {
  return page.evaluate(() => window.__FRC_SIM__.getState());
}

async function holdKeys(page, keys, durationMs) {
  for (const k of keys) await page.keyboard.down(k);
  await sleep(durationMs);
  for (const k of keys) await page.keyboard.up(k);
}

function transcodeVideo(webmPath, baseName, trimStartSec = 0.8) {
  const mp4Path = path.join(MEDIA_DIR, `${baseName}.mp4`);
  const gifPath = path.join(MEDIA_DIR, `${baseName}.gif`);
  const palettePath = path.join(RAW_VIDEO_DIR, `${baseName}-palette.png`);

  // Convert to crisp H.264 MP4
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

  // Convert to high-quality lightweight GIF preview (800px wide, 12fps, 2-pass palette)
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

  // Verify with ffprobe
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

  // Extract 3 keyframes (start, middle, end) for visual inspection
  const dur = Number(probe.format?.duration || 8);
  const timestamps = [0.8, dur * 0.5, Math.max(0.9, dur - 1.0)];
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

async function runFunctionalAndScreenshots(browser, errors, report) {
  console.log('\n=== PASS A: Functional Verification & 1280x720 Screenshots ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  attachStrictErrorListeners(page, 'functional', errors);

  await page.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(page);

  const initState = await getState(page);
  console.log(
    `[qa] Connected: source=${initState.connection.source}, hz=${initState.connection.telemetryHz.toFixed(1)}, fps=${initState.fps}`
  );
  assert(initState.connection.source === 'NT4 LIVE', `Expected NT4 LIVE, got ${initState.connection.source}`);
  assert(
    initState.connection.telemetryHz >= 35,
    `Expected browser NT4 telemetry >= 35 Hz, got ${initState.connection.telemetryHz}`
  );
  const badgeText = (await page.locator('#hud-conn-badge').textContent())?.trim();
  assert(
    badgeText && badgeText.startsWith('NT4 LIVE'),
    `Expected HUD badge starting with 'NT4 LIVE', got '${badgeText}'`
  );
  report.nt4Browser = {
    source: initState.connection.source,
    telemetryHz: Number(initState.connection.telemetryHz.toFixed(1)),
    fps: initState.fps,
  };

  // 1. Verify all 8 cameras via real keyboard hotkeys
  const camKeys = [
    ['Digit1', 'red-left'],
    ['Digit2', 'red-center'],
    ['Digit3', 'red-right'],
    ['Digit4', 'blue-left'],
    ['Digit5', 'blue-center'],
    ['Digit6', 'blue-right'],
    ['KeyR', 'robot'],
    ['Digit0', 'overhead'],
  ];
  for (const [key, expectedCam] of camKeys) {
    await page.keyboard.press(key);
    await sleep(120);
    const st = await getState(page);
    assert(st.camera === expectedCam, `Key ${key} expected camera '${expectedCam}', got '${st.camera}'`);
  }
  console.log('[qa] All 8 cameras (1-6, R, 0) verified via keyboard hotkeys.');
  report.camerasVerified = camKeys.map(([, c]) => c);

  // 2. Verify live keyboard driving & coordinate signs end-to-end
  await page.keyboard.press('Backspace');
  await sleep(300);
  const s0 = await getState(page);
  assert(Math.abs(s0.telemetry.x - 2.0) < 0.1 && Math.abs(s0.telemetry.y - 4.115) < 0.1, 'Reset failed');

  // Forward (+X / +threeX)
  await holdKeys(page, ['KeyW'], 700);
  await sleep(150);
  const sFwd = await getState(page);
  assert(sFwd.telemetry.x - s0.telemetry.x > 0.5, `KeyW did not move +X: ${s0.telemetry.x} -> ${sFwd.telemetry.x}`);
  assert(
    sFwd.renderedPose.threeX - s0.renderedPose.threeX > 0.5,
    `KeyW did not move +threeX (toward Red wall)`
  );
  console.log(
    `[qa] Keyboard W (+vx -> +X) PASS: wpiX ${s0.telemetry.x.toFixed(2)} -> ${sFwd.telemetry.x.toFixed(2)}`
  );

  // Strafe left (+Y / -threeZ)
  await page.keyboard.press('Backspace');
  await sleep(300);
  const sStr0 = await getState(page);
  await holdKeys(page, ['KeyA'], 700);
  await sleep(150);
  const sStr = await getState(page);
  assert(sStr.telemetry.y - sStr0.telemetry.y > 0.5, `KeyA did not strafe +Y: ${sStr0.telemetry.y} -> ${sStr.telemetry.y}`);
  assert(sStr.renderedPose.threeZ - sStr0.renderedPose.threeZ < -0.5, `KeyA did not move -threeZ (left)`);
  console.log(
    `[qa] Keyboard A (+vy -> +Y) PASS: wpiY ${sStr0.telemetry.y.toFixed(2)} -> ${sStr.telemetry.y.toFixed(2)}`
  );

  // Spin CCW (+heading / +threeYawRad) — hold 350ms + shortest angular delta to avoid +180° wraparound false failure
  await page.keyboard.press('Backspace');
  await sleep(300);
  const sRot0 = await getState(page);
  await holdKeys(page, ['KeyQ'], 350);
  await sleep(150);
  const sRot = await getState(page);
  const dHeadingDeg = wrapDeg(sRot.telemetry.headingDeg - sRot0.telemetry.headingDeg);
  const dYawRad = wrapRad(sRot.renderedPose.threeYawRad - sRot0.renderedPose.threeYawRad);
  assert(
    dHeadingDeg > 20,
    `KeyQ did not rotate CCW: ${sRot0.telemetry.headingDeg.toFixed(1)}° -> ${sRot.telemetry.headingDeg.toFixed(1)}° (delta=${dHeadingDeg.toFixed(1)}°)`
  );
  assert(
    dYawRad > 0.3,
    `KeyQ did not increase threeYawRad: ${sRot0.renderedPose.threeYawRad.toFixed(2)} -> ${sRot.renderedPose.threeYawRad.toFixed(2)} (delta=${dYawRad.toFixed(2)})`
  );
  console.log(
    `[qa] Keyboard Q (+omega -> +heading CCW) PASS: heading ${sRot0.telemetry.headingDeg.toFixed(1)}° -> ${sRot.telemetry.headingDeg.toFixed(1)}° (delta=+${dHeadingDeg.toFixed(1)}°)`
  );
  report.keyboardDriving = {
    forwardDx: +(sFwd.telemetry.x - s0.telemetry.x).toFixed(2),
    strafeDy: +(sStr.telemetry.y - sStr0.telemetry.y).toFixed(2),
    spinDHeadingDeg: +dHeadingDeg.toFixed(1),
  };

  // 3. Screenshot 01: Overhead/3-quarter view of field + robot driving with visibly angled swerve wheels
  await page.evaluate(() => window.__FRC_SIM__.reset(6.6, 3.2, 0));
  await sleep(350);
  await page.keyboard.press('Digit0');
  await page.keyboard.down('KeyW');
  await page.keyboard.down('KeyA');
  await sleep(450);
  // Frame robot nicely in open midfield while actively driving diagonally so swerve wheels are steered ~45°
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(-2.0, 2.1, 2.3));
  await sleep(180);
  const stShot1 = await getState(page);
  assert(
    stShot1.renderedPose.wpiX > 6.6 && stShot1.renderedPose.wpiX < 10.5 && stShot1.renderedPose.wpiY > 3.2 && stShot1.renderedPose.wpiY < 7.5,
    `Shot 01 robot out of expected midfield bounds: (${stShot1.renderedPose.wpiX}, ${stShot1.renderedPose.wpiY})`
  );
  const shot1Path = path.join(MEDIA_DIR, '01-overhead-field-robot.png');
  if (!VERIFY_ONLY) await page.screenshot({ path: shot1Path });
  await page.keyboard.up('KeyW');
  await page.keyboard.up('KeyA');
  console.log(
    `[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 01-overhead-field-robot.png (pose=${stShot1.telemetry.x.toFixed(2)},${stShot1.telemetry.y.toFixed(2)}, mod0=${stShot1.telemetry.modules[0].angleDeg.toFixed(1)}° @ ${stShot1.telemetry.modules[0].speedMps.toFixed(1)} m/s)`
  );

  // 4. Screenshot 02: Red Alliance Station POV (key 2) looking downfield at robot
  await page.evaluate(() => window.__FRC_SIM__.reset(10.8, 4.115, 22));
  await sleep(400);
  const stShot2 = await getState(page);
  assert(
    Math.abs(stShot2.telemetry.x - 10.8) < 0.25 && Math.abs(stShot2.telemetry.y - 4.115) < 0.25,
    `Shot 02 reset(10.8, 4.115, 22) did not apply! got (${stShot2.telemetry.x}, ${stShot2.telemetry.y})`
  );
  await page.keyboard.press('Digit2');
  await sleep(300);
  assert((await getState(page)).camera === 'red-center', 'Camera should be red-center');
  if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '02-alliance-red-pov.png') });
  console.log(`[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 02-alliance-red-pov.png`);

  // 5. Screenshot 03: Blue Alliance Station POV (key 5) looking downfield at robot
  await page.evaluate(() => window.__FRC_SIM__.reset(5.2, 4.115, -18));
  await sleep(350);
  await page.keyboard.press('Digit5');
  await sleep(300);
  assert((await getState(page)).camera === 'blue-center', 'Camera should be blue-center');
  if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '03-alliance-blue-pov.png') });
  console.log(`[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 03-alliance-blue-pov.png`);

  // 6. Screenshot 04: Robot-Mounted First-Person POV (key R)
  await page.evaluate(() => window.__FRC_SIM__.reset(2.3, 4.115, 4));
  await sleep(350);
  await page.keyboard.press('KeyR');
  await sleep(300);
  assert((await getState(page)).camera === 'robot', 'Camera should be robot');
  if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '04-robot-mounted-pov.png') });
  console.log(`[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 04-robot-mounted-pov.png`);

  // 7. Default Physics-Interaction Mode Verification (NO toggle needed!): push 5 kg game piece + Stage Truss pillar + field wall + Screenshot 06
  await page.keyboard.press('Digit0');
  await page.keyboard.press('Backspace');
  await sleep(350);
  const stPhys0 = await getState(page);
  assert(stPhys0.mode === 'physics', `Expected physics mode by default, got ${stPhys0.mode}`);
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(-2.2, 2.2, 2.7));
  await sleep(200);

  // Drive into the 5 kg orange Note at wx=3.65, wy=4.115
  await holdKeys(page, ['KeyW'], 1300);
  await sleep(250);
  const stPhysHit = await getState(page);
  const maxPhysDisp = Math.max(...stPhysHit.gamePieces.map((p) => p.displacementFromSpawn));
  const hitPiece = stPhysHit.gamePieces.reduce((a, b) =>
    b.displacementFromSpawn > a.displacementFromSpawn ? b : a
  );
  console.log(
    `[qa] Physics game-piece collision (default mode): ${hitPiece.id} (${hitPiece.massKg}kg) displaced ${maxPhysDisp.toFixed(2)}m (robot wpiX=${stPhysHit.renderedPose.wpiX.toFixed(2)}m)`
  );
  assert(
    maxPhysDisp > 0.35,
    `Physics mode did not visibly move 5 kg game piece! maxDisp=${maxPhysDisp}`
  );

  // Reframe around robot + displaced game piece from unobstructed front-quarter angle
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(2.4, 2.1, 2.4));
  await sleep(250);
  if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '06-physics-collision.png') });
  console.log(`[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 06-physics-collision.png`);

  // Verify Blue Stage Truss pillar (5.15, 1.98) physically blocks robot in default Physics Mode!
  await page.evaluate(() => window.__FRC_SIM__.reset(3.8, 1.98, 0));
  await sleep(350);
  await holdKeys(page, ['KeyW'], 1300);
  await sleep(200);
  const stPillar = await getState(page);
  const distToPillar = Math.hypot(
    stPillar.renderedPose.wpiX - 5.15,
    stPillar.renderedPose.wpiY - 1.98
  );
  console.log(
    `[qa] Physics Stage Truss pillar stop check: telemetry.x=${stPillar.telemetry.x.toFixed(2)}m, rendered=(${stPillar.renderedPose.wpiX.toFixed(2)}, ${stPillar.renderedPose.wpiY.toFixed(2)}), distToPillar=${distToPillar.toFixed(2)}m`
  );
  assert(
    distToPillar >= 0.45 && stPillar.renderedPose.wpiX < 4.75,
    `Robot entered Blue Stage Truss pillar in default Physics mode! rendered=(${stPillar.renderedPose.wpiX}, ${stPillar.renderedPose.wpiY}), dist=${distToPillar}`
  );

  // Verify field wall stops robot in default Physics Mode!
  await page.evaluate(() => window.__FRC_SIM__.reset(1.1, 4.115, 0));
  await sleep(350);
  await holdKeys(page, ['KeyS'], 1400);
  await sleep(200);
  const stWall = await getState(page);
  console.log(
    `[qa] Physics wall stop check: telemetry.x=${stWall.telemetry.x.toFixed(2)}m, renderedPose.wpiX=${stWall.renderedPose.wpiX.toFixed(2)}m`
  );
  assert(
    stWall.renderedPose.wpiX >= 0.30,
    `Robot passed through Blue field wall in Physics mode! renderedPose.wpiX=${stWall.renderedPose.wpiX}`
  );
  assert(
    stWall.telemetry.x < stWall.renderedPose.wpiX - 0.25,
    `Expected WPILib telemetry to push past wall while Rapier3D blocks robot: telemetry.x=${stWall.telemetry.x}, rendered=${stWall.renderedPose.wpiX}`
  );
  report.physicsMode = {
    defaultMode: stPhys0.mode,
    hitPieceId: hitPiece.id,
    hitPieceMassKg: hitPiece.massKg,
    pieceDisplacementM: +maxPhysDisp.toFixed(2),
    stagePillarDistM: +distToPillar.toFixed(2),
    wallTelemetryX: +stWall.telemetry.x.toFixed(2),
    wallBlockedRenderedX: +stWall.renderedPose.wpiX.toFixed(2),
  };

  // 8. Toggle to Visual-Only Mode (Key P): robot passes cleanly through 5 kg game piece without moving it
  await page.keyboard.press('Backspace');
  await sleep(350);
  await page.keyboard.press('KeyP');
  await sleep(200);
  const stVis0 = await getState(page);
  assert(stVis0.mode === 'visual', `Expected visual mode after pressing P, got ${stVis0.mode}`);
  await holdKeys(page, ['KeyW'], 1350);
  await sleep(200);
  const stVis1 = await getState(page);
  const maxVisDisp = Math.max(...stVis1.gamePieces.map((p) => p.displacementFromSpawn));
  console.log(
    `[qa] Visual-Only pass-through (after P toggle): robot wpiX=${stVis1.renderedPose.wpiX.toFixed(2)}m, maxPieceDisplacement=${maxVisDisp.toFixed(4)}m`
  );
  assert(stVis1.renderedPose.wpiX > 4.2, `Robot did not pass through Note position (3.65m): wpiX=${stVis1.renderedPose.wpiX}`);
  assert(maxVisDisp < 0.08, `Game pieces moved in Visual-Only mode! maxDisp=${maxVisDisp}`);
  report.visualModePassThrough = { robotWpiX: +stVis1.renderedPose.wpiX.toFixed(2), maxPieceDisp: +maxVisDisp.toFixed(4) };

  // Switch back to Physics via HUD button to verify UI button toggle works too
  await page.locator('#btn-mode-toggle').click();
  await sleep(150);
  assert((await getState(page)).mode === 'physics', 'HUD mode toggle button did not switch back to physics');

  // 9. CAD .glb Import via real <input type="file"> + Screenshot 05
  await page.evaluate(() => window.__FRC_SIM__.reset(3.2, 4.115, -25));
  await sleep(350);
  await page.locator('#cad-file-input').setInputFiles(SAMPLE_GLB);
  await page.waitForFunction(
    () => {
      const st = window.__FRC_SIM__.getState();
      return st.cad.loaded === true && st.cad.fileName === 'sample-maxswerve-cad.glb';
    },
    null,
    { timeout: 10000 }
  );
  await sleep(400);
  const stCad = await getState(page);
  const cadStatusText = (await page.locator('#cad-status').textContent())?.trim();
  console.log(`[qa] Loaded GLB CAD via file input: ${stCad.cad.fileName} (HUD: '${cadStatusText}')`);

  // Frame tight hero close-up of imported CAD robot on the MAXSwerve drivetrain
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(1.35, 0.95, 1.35));
  await sleep(300);
  if (!VERIFY_ONLY) await page.screenshot({ path: path.join(MEDIA_DIR, '05-cad-glb-imported.png') });
  console.log(`[qa] ${VERIFY_ONLY ? 'Verified' : 'Captured'} 05-cad-glb-imported.png`);

  // Verify CAD reset button inside Bot Config (B) panel
  await page.keyboard.press('KeyB');
  await sleep(180);
  await page.locator('#btn-cad-reset').click();
  await sleep(200);
  assert((await getState(page)).cad.loaded === false, 'CAD Reset button did not restore default robot');
  await page.keyboard.press('KeyB');
  await sleep(150);
  report.cadImport = { fileName: stCad.cad.fileName, hudStatus: cadStatusText, resetWorks: true };

  await context.close();
}

async function recordDrivingPovVideo(browser, errors, report) {
  console.log('\n=== PASS B: Recording demo-driving-pov (MP4 + GIF) ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    recordVideo: { dir: RAW_VIDEO_DIR, size: { width: 1280, height: 720 } },
  });
  const tCreate = performance.now();
  const page = await context.newPage();
  attachStrictErrorListeners(page, 'video-driving', errors);

  await page.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(page);
  // Start in open midfield (wx=6.2, wy=3.4) so robot & 4 swerve modules stay prominently inside the arena the entire clip
  await page.evaluate(() => window.__FRC_SIM__.reset(6.2, 3.4, 0));
  await sleep(300);
  await page.keyboard.press('Digit0');
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(-2.4, 2.5, 3.0));
  await sleep(350);

  const trimStartSec = Math.max(0.2, (performance.now() - tCreate) / 1000);

  // 0.0 - 2.4s: Overhead 3/4 view — diagonal drive + CCW spin in midfield showing 4 steering/spinning swerve modules
  await page.keyboard.down('KeyW');
  await page.keyboard.down('KeyA');
  await sleep(650);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyQ');
  await page.keyboard.down('KeyS');
  await sleep(650);
  await page.keyboard.up('KeyS');
  await sleep(500);
  await page.keyboard.up('KeyQ');
  await sleep(250);

  // 2.4 - 4.8s: Blue Center Alliance POV (5) — robot drives across Blue wing / midfield
  await page.evaluate(() => window.__FRC_SIM__.reset(5.0, 3.3, 0));
  await sleep(180);
  await page.keyboard.press('Digit5');
  await sleep(200);
  await page.keyboard.down('KeyW');
  await page.keyboard.down('KeyA');
  await sleep(750);
  await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyD');
  await page.keyboard.down('KeyQ');
  await sleep(800);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyQ');
  await sleep(250);

  // 4.8 - 7.2s: Red Center Alliance POV (2) — robot maneuvers in Red wing facing Red stations
  await page.evaluate(() => window.__FRC_SIM__.reset(10.8, 3.2, 15));
  await sleep(180);
  await page.keyboard.press('Digit2');
  await sleep(200);
  await page.keyboard.down('KeyA');
  await page.keyboard.down('KeyQ');
  await sleep(850);
  await page.keyboard.up('KeyQ');
  await page.keyboard.down('KeyS');
  await sleep(650);
  await page.keyboard.up('KeyA');
  await page.keyboard.up('KeyS');
  await sleep(250);

  // 7.2 - 9.4s: Robot-Mounted First-Person POV (R) — smooth forward sweep downfield toward center Notes & Red wall
  await page.evaluate(() => window.__FRC_SIM__.reset(2.4, 4.115, 0));
  await sleep(180);
  await page.keyboard.press('KeyR');
  await sleep(200);
  await page.keyboard.down('KeyW');
  await sleep(700);
  await page.keyboard.down('KeyQ');
  await sleep(800);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('KeyQ');
  await sleep(200);

  // 9.4 - 10.6s: Overhead 3/4 hero finish in midfield
  await page.keyboard.press('Digit0');
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(-2.3, 2.3, 2.7));
  await page.keyboard.down('KeyE');
  await sleep(700);
  await page.keyboard.up('KeyE');
  await sleep(300);

  const videoPath = await page.video().path();
  await context.close();

  const meta = transcodeVideo(videoPath, 'demo-driving-pov', trimStartSec);
  console.log(
    `[qa] Encoded demo-driving-pov: MP4=${(meta.mp4Bytes / 1024).toFixed(0)}KB (${Number(meta.probe.format.duration).toFixed(1)}s), GIF=${(meta.gifBytes / 1024).toFixed(0)}KB`
  );
  report.videoDriving = {
    mp4Bytes: meta.mp4Bytes,
    gifBytes: meta.gifBytes,
    durationSec: Number(Number(meta.probe.format.duration).toFixed(2)),
    codec: meta.probe.streams[0].codec_name,
    width: meta.probe.streams[0].width,
    height: meta.probe.streams[0].height,
    keyframes: meta.keyframes,
  };
}

async function recordPhysicsVsVisualVideo(browser, errors, report) {
  console.log('\n=== PASS C: Recording demo-physics-vs-visual (MP4 + GIF) ===');
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    recordVideo: { dir: RAW_VIDEO_DIR, size: { width: 1280, height: 720 } },
  });
  const tCreate = performance.now();
  const page = await context.newPage();
  attachStrictErrorListeners(page, 'video-physics', errors);

  await page.goto(WEB_URL, { waitUntil: 'networkidle' });
  await waitForLiveSim(page);
  await page.evaluate(() => window.__FRC_SIM__.setMode('visual'));
  await page.keyboard.press('Backspace');
  await sleep(300);
  await page.keyboard.press('Digit0');
  // Wide elevated 3/4 view framing Blue zone spawn (2.0), Notes (3.65-4.25), and midfield collision zone (6.5)
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(2.0, 3.6, 4.6));
  await sleep(350);

  const trimStartSec = Math.max(0.2, (performance.now() - tCreate) / 1000);

  // Phase 1 (0.0 - 2.6s): VISUAL ONLY — drive straight through the 5 kg orange Note undisturbed!
  await sleep(400);
  await holdKeys(page, ['KeyW'], 1150);
  await sleep(550);

  // Phase 2 (2.6 - 3.7s): Reset + Toggle PHYSICS mode (Key P)
  await page.keyboard.press('Backspace');
  await sleep(350);
  await page.keyboard.press('KeyP');
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(2.0, 3.6, 4.6));
  await sleep(450);

  // Phase 3 (3.7 - 6.8s): PHYSICS MODE — plow into 5 kg orange Note & scatter game pieces!
  await page.keyboard.down('KeyW');
  await sleep(1150);
  await page.keyboard.down('KeyD');
  await sleep(650);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('KeyD');
  await sleep(550);

  // Phase 4 (6.8 - 9.8s): Drive firmly into the Blue alliance perimeter wall and get physically blocked!
  await page.evaluate(() => window.__FRC_SIM__.reset(1.5, 4.115, 0));
  await sleep(250);
  await page.evaluate(() => window.__FRC_SIM__.focusRobot(2.2, 2.3, 2.8));
  await sleep(250);
  await holdKeys(page, ['KeyS'], 1400);
  await sleep(600);

  const videoPath = await page.video().path();
  await context.close();

  const meta = transcodeVideo(videoPath, 'demo-physics-vs-visual', trimStartSec);
  console.log(
    `[qa] Encoded demo-physics-vs-visual: MP4=${(meta.mp4Bytes / 1024).toFixed(0)}KB (${Number(meta.probe.format.duration).toFixed(1)}s), GIF=${(meta.gifBytes / 1024).toFixed(0)}KB`
  );
  report.videoPhysics = {
    mp4Bytes: meta.mp4Bytes,
    gifBytes: meta.gifBytes,
    durationSec: Number(Number(meta.probe.format.duration).toFixed(2)),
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
    await runFunctionalAndScreenshots(browser, errors, report);
    if (!VERIFY_ONLY) {
      await recordDrivingPovVideo(browser, errors, report);
      await recordPhysicsVsVisualVideo(browser, errors, report);
    } else {
      console.log('\n[qa] --verify-only enabled: skipping video re-encoding & media overwrites.');
    }
  } finally {
    await browser.close();
    cleanupTempDirs();
  }

  console.log('\n=== QA BROWSER REPORT ===');
  console.log(JSON.stringify(report, null, 2));

  if (errors.length > 0) {
    console.error(`\nFAIL: Detected ${errors.length} console/page/request error(s):`);
    for (const e of errors) console.error('  -', e);
    process.exit(1);
  }

  console.log('\nALL BROWSER FUNCTIONAL CHECKS, SCREENSHOTS & DEMO VIDEOS SUCCEEDED WITH ZERO ERRORS!');
}

main().catch((err) => {
  console.error('[qa] FATAL:', err);
  process.exit(1);
});
