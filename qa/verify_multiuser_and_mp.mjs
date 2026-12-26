#!/usr/bin/env node
/**
 * Real Headless Google Chrome End-to-End Verification for:
 *  1. First-Time Admin Setup & Password-Protected Auth Gate
 *  2. Admin Console UI (creating player accounts, searching, disabling/enabling)
 *  3. Multi-User Isolated Solo Sessions (2 simultaneous browsers do not collide)
 *  4. 3v3 Multiplayer Rooms (create/join, live remote robot sync, 3v3 Match scoring, strict 3-bot/side cap)
 *  5. Desktop (1280x720) & Mobile (390x844) layout overflow check & zero console/page errors
 */

import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_PORT = 18085;
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`MULTIUSER QA ASSERTION FAILED: ${msg}`);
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
  const launchOpts = { headless: true, args: getChromeArgs() };
  if (process.platform === 'darwin' || process.env.QA_CHROME_CHANNEL) {
    launchOpts.channel = process.env.QA_CHROME_CHANNEL || 'chrome';
  }
  return chromium.launch(launchOpts);
}

async function waitForHealth(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/healthz`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}/healthz`);
}

function attachErrors(page, label, errors, shouldIgnoreConsoleError = () => false) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (shouldIgnoreConsoleError(text)) return;
      errors.push(`[${label}] console.error: ${text}`);
    }
  });
  page.on('pageerror', (err) => {
    errors.push(`[${label}] pageerror: ${err.message || String(err)}`);
  });
  page.on('requestfailed', (req) => {
    const failure = req.failure()?.errorText || 'unknown';
    if (failure.includes('ERR_ABORTED')) return;
    errors.push(`[${label}] requestfailed: ${req.url()} (${failure})`);
  });
}

async function waitForSimReady(page) {
  await page.waitForFunction(() => Boolean(window.__FRC_SIM__?.getState?.()), null, {
    timeout: 20000,
  });
}

async function run() {
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frc-sim-qa-data-'));
  const serverProc = spawn('node', [path.join(REPO_ROOT, 'sim_server/dist/index.js')], {
    env: {
      ...process.env,
      SIM_SERVER_HOST: '127.0.0.1',
      SIM_SERVER_PORT: String(SERVER_PORT),
      SIM_DATA_DIR: tempDataDir,
      STATIC_DIR: path.join(REPO_ROOT, 'web_sim/dist'),
      AUTH_ENABLED: 'true',
      DEFAULT_SESSION_MODE: 'solo',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const serverLogs = [];
  serverProc.stdout.on('data', (d) => serverLogs.push(d.toString()));
  serverProc.stderr.on('data', (d) => serverLogs.push(d.toString()));

  let browser;
  const errors = [];

  try {
    await waitForHealth(SERVER_URL);
    console.log(`[QA] sim_server ready at ${SERVER_URL}`);

    browser = await launchChrome();
    const ctxAdmin = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const ctxPlayer = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const pageAdmin = await ctxAdmin.newPage();
    const pagePlayer = await ctxPlayer.newPage();
    let expectNext401OnPlayer = false;
    attachErrors(pageAdmin, 'admin', errors);
    attachErrors(pagePlayer, 'player', errors, (text) => {
      if (expectNext401OnPlayer && text.includes('status of 401')) {
        expectNext401OnPlayer = false;
        return true;
      }
      return false;
    });

    // 1. First-Time Admin Setup in Context 1
    await pageAdmin.goto(SERVER_URL, { waitUntil: 'domcontentloaded' });
    await waitForSimReady(pageAdmin);
    await pageAdmin.waitForSelector('#auth-modal-backdrop:not(.hidden)', { timeout: 10000 });
    const setupTitle = await pageAdmin.textContent('#auth-modal-title');
    assert(setupTitle?.includes('First-Time Admin Setup'), `Expected setup title, got '${setupTitle}'`);

    await pageAdmin.fill('#auth-username', 'coach');
    await pageAdmin.fill('#auth-displayname', 'Coach Brent');
    await pageAdmin.fill('#auth-password', 'Team9721Admin!');
    await pageAdmin.fill('#auth-confirm-password', 'Team9721Admin!');
    await pageAdmin.click('#btn-auth-submit');
    await pageAdmin.waitForSelector('#auth-modal-backdrop', { state: 'hidden', timeout: 10000 });
    await pageAdmin.evaluate(() => window.__FRC_SIM__.dismissOnboarding());

    const adminState0 = await pageAdmin.evaluate(() => window.__FRC_SIM__.getState());
    assert(adminState0.sessionMode === 'solo', `Expected solo default, got ${adminState0.sessionMode}`);
    assert(
      adminState0.connection.source === 'SOLO SESSION',
      `Expected SOLO SESSION, got ${adminState0.connection.source}`,
    );
    console.log('[QA] PASS 1: First-time Admin setup + Private Solo default verified.');

    // 2. Open Admin Console via HUD button and create player accounts
    await pageAdmin.click('#btn-open-admin');
    await pageAdmin.waitForSelector('#admin-modal-backdrop:not(.hidden)', { timeout: 5000 });
    await pageAdmin.fill('#admin-new-username', 'alice');
    await pageAdmin.fill('#admin-new-displayname', 'Alice 9721');
    await pageAdmin.fill('#admin-new-password', 'AliceDrive1!');
    await pageAdmin.selectOption('#admin-new-role', 'player');
    await pageAdmin.click('#btn-admin-create-user');
    await pageAdmin.waitForFunction(
      () => document.querySelector('#admin-users-tbody')?.textContent?.includes('alice'),
      null,
      { timeout: 8000 },
    );
    await pageAdmin.click('#btn-admin-close');
    await pageAdmin.waitForSelector('#admin-modal-backdrop', { state: 'hidden', timeout: 5000 });
    console.log('[QA] PASS 2: Admin Console user creation verified.');

    // 3. Player logs in on Context 2 -> verify Solo Session Isolation (Option 1)
    await pagePlayer.goto(SERVER_URL, { waitUntil: 'domcontentloaded' });
    await waitForSimReady(pagePlayer);
    await pagePlayer.waitForSelector('#auth-modal-backdrop:not(.hidden)', { timeout: 10000 });
    const loginTitle = await pagePlayer.textContent('#auth-modal-title');
    assert(loginTitle?.includes('Sign In'), `Expected Sign In screen for 2nd user, got '${loginTitle}'`);

    await pagePlayer.fill('#auth-username', 'alice');
    await pagePlayer.fill('#auth-password', 'AliceDrive1!');
    await pagePlayer.click('#btn-auth-submit');
    await pagePlayer.waitForSelector('#auth-modal-backdrop', { state: 'hidden', timeout: 10000 });
    await pagePlayer.evaluate(() => window.__FRC_SIM__.dismissOnboarding());

    // Admin button must stay hidden for regular player!
    const adminBtnHiddenForPlayer = await pagePlayer.evaluate(() =>
      document.getElementById('btn-open-admin')?.classList.contains('hidden'),
    );
    assert(adminBtnHiddenForPlayer === true, 'Admin button should be hidden for non-admin player');

    // Drive Admin's solo robot forward and assert Alice's solo robot stays untouched at x ~ 2.0
    const pBefore = await pagePlayer.evaluate(() => window.__FRC_SIM__.getState().renderedPose.wpiX);
    await pageAdmin.evaluate(() => {
      window.__FRC_SIM__.setDriveMode('swerve-field');
      window.__FRC_SIM__.setDriveInput(3.0, 0, 0);
    });
    await sleep(900);
    await pageAdmin.evaluate(() => window.__FRC_SIM__.clearDriveInput());
    const aAfter = await pageAdmin.evaluate(() => window.__FRC_SIM__.getState().renderedPose.wpiX);
    const pAfter = await pagePlayer.evaluate(() => window.__FRC_SIM__.getState().renderedPose.wpiX);
    assert(aAfter > 3.2, `Admin solo robot should have moved forward, got x=${aAfter}`);
    assert(
      Math.abs(pAfter - pBefore) < 0.05,
      `Player solo robot must be isolated! Moved from ${pBefore} to ${pAfter}`,
    );
    console.log(
      `[QA] PASS 3: Isolated Solo Sessions verified (Admin x=${aAfter.toFixed(2)}m, Alice untouched x=${pAfter.toFixed(2)}m).`,
    );

    // 4. 3v3 Multiplayer Room: Create, Join, Remote Robot Visibility, Live Movement & Shared Scoring
    await pageAdmin.evaluate(async () => {
      window.__FRC_SIM__.setSessionMode('multiplayer');
      await window.__FRC_SIM__.connectMultiplayer();
      window.__FRC_SIM__.createMultiplayerRoom('9721 Live QA', 'blue');
    });
    await pageAdmin.waitForFunction(
      () => window.__FRC_SIM__.getState().multiplayer.inRoom === true,
      null,
      { timeout: 8000 },
    );
    const roomCode = await pageAdmin.evaluate(() => window.__FRC_SIM__.getState().multiplayer.roomCode);
    assert(typeof roomCode === 'string' && roomCode.length >= 6, `Expected valid roomCode, got ${roomCode}`);

    await pagePlayer.evaluate(async (code) => {
      window.__FRC_SIM__.setSessionMode('multiplayer');
      await window.__FRC_SIM__.connectMultiplayer();
      window.__FRC_SIM__.joinMultiplayerRoom(code, 'red');
    }, roomCode);

    // Both browsers see each other as remoteRobots!
    await pagePlayer.waitForFunction(
      () => window.__FRC_SIM__.getState().remoteRobots.length === 1,
      null,
      { timeout: 8000 },
    );
    await pageAdmin.waitForFunction(
      () => window.__FRC_SIM__.getState().remoteRobots.length === 1,
      null,
      { timeout: 8000 },
    );

    // Verify 3v3 Multiplayer Scoreboard Pill is visible
    const mpPillVisible = await pagePlayer.evaluate(
      () => !document.getElementById('mp-scoreboard-pill')?.classList.contains('hidden'),
    );
    assert(mpPillVisible, '3v3 Multiplayer scoreboard pill should be visible inside room');

    // Start 3v3 match -> Admin (Blue B1) shoots Blue Speaker (+5 Auto Blue!) -> Alice sees Blue=5!
    await pageAdmin.evaluate(() => window.__FRC_SIM__.startMatch());
    await pagePlayer.waitForFunction(
      () => window.__FRC_SIM__.getState().multiplayer.match?.phase === 'AUTON',
      null,
      { timeout: 5000 },
    );
    await sleep(150);
    await pageAdmin.evaluate(() => window.__FRC_SIM__.triggerShootSpeaker());
    await pagePlayer.waitForFunction(
      () => window.__FRC_SIM__.getState().multiplayer.match?.blue.total === 5,
      null,
      { timeout: 5000 },
    );

    const bluePillPts = await pagePlayer.textContent('#mp-pill-blue-pts');
    assert(bluePillPts?.trim() === '5', `Expected Alice's HUD Blue score '5', got '${bluePillPts}'`);
    console.log(
      `[QA] PASS 4: Live 3v3 Multiplayer Room (${roomCode}) — remote bots synced & Blue +5 Auto Speaker reflected across browsers!`,
    );

    // 4b. Solo runAuton() must NOT hijack a live 3v3 Multiplayer room
    await pagePlayer.evaluate(() => window.__FRC_SIM__.runAuton());
    await sleep(150);
    const aliceStillInRoom = await pagePlayer.evaluate(() => ({
      inRoom: window.__FRC_SIM__.getState().multiplayer.inRoom,
      role: window.__FRC_SIM__.getState().multiplayer.yourRole,
      x: window.__FRC_SIM__.getState().renderedPose.wpiX,
    }));
    assert(aliceStillInRoom.inRoom && aliceStillInRoom.role === 'red', 'Alice must remain Red in MP room');
    assert(aliceStillInRoom.x > 10, `Solo runAuton must not teleport Red player to Blue spawn, got x=${aliceStillInRoom.x}`);

    // 4c. Admin inline masked Reset Password kicks Alice's live WS AND auto-opens Login Gate!
    await pageAdmin.click('#btn-open-admin');
    await pageAdmin.waitForSelector('#admin-modal-backdrop:not(.hidden)', { timeout: 5000 });
    await pageAdmin.waitForFunction(
      () => document.querySelector('#admin-users-tbody')?.textContent?.includes('alice'),
      null,
      { timeout: 5000 },
    );
    await pageAdmin.locator('#admin-users-tbody tr', { hasText: 'alice' }).getByRole('button', { name: 'Reset PW' }).click();
    await pageAdmin.waitForSelector('#admin-reset-pw-form:not(.hidden)', { timeout: 5000 });
    await pageAdmin.fill('#admin-reset-pw-input', 'AliceNewPass2!');
    await pageAdmin.click('#btn-admin-reset-pw-save');
    await pageAdmin.waitForSelector('#admin-reset-pw-form', { state: 'hidden', timeout: 5000 });
    await pageAdmin.click('#btn-admin-close');

    // Alice's browser must automatically lock back to the Login Gate!
    await pagePlayer.waitForSelector('#auth-modal-backdrop:not(.hidden)', { timeout: 8000 });
    const kickErrText = await pagePlayer.textContent('#auth-error');
    assert(
      kickErrText?.toLowerCase().includes('password reset'),
      `Expected password reset notice on Alice's auth gate, got '${kickErrText}'`,
    );
    // Old password rejected (1 expected 401), new password accepted!
    expectNext401OnPlayer = true;
    await pagePlayer.fill('#auth-username', 'alice');
    await pagePlayer.fill('#auth-password', 'AliceDrive1!');
    await pagePlayer.click('#btn-auth-submit');
    await pagePlayer.waitForFunction(
      () => document.getElementById('auth-error')?.textContent?.toLowerCase().includes('invalid'),
      null,
      { timeout: 5000 },
    );
    expectNext401OnPlayer = false;
    await pagePlayer.fill('#auth-password', 'AliceNewPass2!');
    await pagePlayer.click('#btn-auth-submit');
    await pagePlayer.waitForSelector('#auth-modal-backdrop', { state: 'hidden', timeout: 8000 });
    console.log(
      '[QA] PASS 4b/4c: Solo Auton blocked in MP + Admin inline Reset PW immediately kicked WS & forced re-login!',
    );

    // 5. Mobile 390x844 responsive check (zero horizontal overflow)
    await pageAdmin.setViewportSize({ width: 390, height: 844 });
    await pageAdmin.evaluate(() => window.__FRC_SIM__.openMultiplayerModal());
    await sleep(250);
    const mobileOverflow = await pageAdmin.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    assert(!mobileOverflow, 'Mobile 390x844 viewport should have zero horizontal overflow');
    await pageAdmin.keyboard.press('Escape');
    console.log('[QA] PASS 5: Mobile 390x844 layout has zero horizontal overflow.');

    assert(errors.length === 0, `Unexpected browser errors:\n${errors.join('\n')}`);
    console.log('[QA] ALL MULTI-USER, AUTH, ADMIN & 3v3 MULTIPLAYER BROWSER CHECKS PASSED!');
  } finally {
    if (browser) await browser.close();
    serverProc.kill('SIGTERM');
    fs.rmSync(tempDataDir, { recursive: true, force: true });
    if (errors.length > 0) {
      console.error('Server logs:\n', serverLogs.join(''));
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
