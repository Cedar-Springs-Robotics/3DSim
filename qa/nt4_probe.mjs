#!/usr/bin/env node
/**
 * Strict NT4 v4.1 50 Hz End-to-End Verification Probe for wpi_robot.
 *
 * Verifies:
 *  1. Live WebSocket connection to ws://127.0.0.1:5810/nt/qa-probe
 *  2. All 32 required /sim/* telemetry topics announced & populated
 *     (17 core robot/module topics + 15 multi-drive/match/scoring topics)
 *  3. Safe JSON/MsgPack parsing with 0 protocol parse errors and RTT-synced / 0 timestamps
 *  4. Telemetry update rate >= 35 Hz (target 50 Hz) and monotonically advancing heartbeat
 *  5. Reset command (/sim/control/reset) returns robot to (2.0, 4.115, 0.0)
 *  6. Live coordinate signs & 4-module kinematics:
 *     - +vx -> +X (toward Red wall)
 *     - +vy -> +Y (strafe left from Blue POV)
 *     - +omega -> +heading (CCW rotation)
 *     - diagonal (+vx, +vy) -> +X and +Y
 */

import WebSocket from 'ws';
import { encode, decodeMulti } from '@msgpack/msgpack';

const NT4_URL = process.env.NT4_URL || 'ws://127.0.0.1:5810/nt/qa-probe';

const CORE_TOPICS = [
  '/sim/robot/x',
  '/sim/robot/y',
  '/sim/robot/heading',
  '/sim/robot/vx',
  '/sim/robot/vy',
  '/sim/robot/omega',
  '/sim/robot/fieldRelative',
  '/sim/robot/mode',
  '/sim/robot/heartbeat',
  '/sim/modules/0/angle',
  '/sim/modules/0/speed',
  '/sim/modules/1/angle',
  '/sim/modules/1/speed',
  '/sim/modules/2/angle',
  '/sim/modules/2/speed',
  '/sim/modules/3/angle',
  '/sim/modules/3/speed',
];

const EXTENDED_TOPICS = [
  '/sim/robot/driveMode',
  '/sim/robot/speedProfile',
  '/sim/match/phase',
  '/sim/match/timeRemaining',
  '/sim/match/autonSelected',
  '/sim/match/autonStep',
  '/sim/scoring/hasGamePiece',
  '/sim/scoring/totalScore',
  '/sim/scoring/autoScore',
  '/sim/scoring/teleopScore',
  '/sim/scoring/speakerCount',
  '/sim/scoring/ampCount',
  '/sim/scoring/leaveBonus',
  '/sim/scoring/lastEvent',
  '/sim/scoring/lastEventSeq',
];

const REQUIRED_TOPICS = [...CORE_TOPICS, ...EXTENDED_TOPICS];

const TYPE_CODES = {
  boolean: 0,
  double: 1,
  int: 2,
  float: 3,
  string: 4,
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeAngleDeg(deg) {
  return (((deg + 180) % 360) + 360) % 360 - 180;
}

class Nt4ProbeClient {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.topicIdToName = new Map();
    this.topicNameToId = new Map();
    this.values = new Map();
    this.updateCounts = new Map();
    this.heartbeatSamples = [];
    this.pubIds = new Map();
    this.nextPubUid = 100;
    this.resetCounter = 0;
    this.parseErrors = [];
    this.hasTimeSync = false;
    this.serverTimeOffsetUs = 0;
    this.lastRttUs = null;
    this.lastSentTimestampUs = 0;
  }

  localTimeUs() {
    return Math.round(performance.now() * 1000);
  }

  /**
   * NT4 v4.1 timestamp helper:
   * Returns 0 (server-now) before RTT sync completes, and monotonic server-aligned
   * microseconds after receiving a -1 RTT timestamp response.
   */
  getTimestampUs() {
    if (!this.hasTimeSync) {
      return 0;
    }
    const candidate = Math.max(1, this.localTimeUs() + this.serverTimeOffsetUs);
    const ts = Math.max(this.lastSentTimestampUs + 1, candidate);
    this.lastSentTimestampUs = ts;
    return ts;
  }

  sendTimestampPing() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      const frame = [-1, 0, TYPE_CODES.int, this.localTimeUs()];
      this.ws.send(Buffer.from(encode(frame)));
    } catch (err) {
      this.parseErrors.push(`timestampPing send error: ${err?.message || err}`);
    }
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url, [
        'v4.1.networktables.first.wpi.edu',
        'networktables.first.wpi.edu',
      ]);
      this.ws = ws;
      ws.binaryType = 'nodebuffer';

      const timer = setTimeout(() => {
        reject(new Error(`Timed out connecting to ${this.url}`));
      }, 10000);

      ws.on('open', () => {
        clearTimeout(timer);
        // Kick off NT4 RTT timestamp sync
        this.sendTimestampPing();
        // Subscribe to /sim/ prefix at 20ms (50 Hz)
        this.sendJson([
          {
            method: 'subscribe',
            params: {
              topics: ['/sim/'],
              subuid: 1,
              options: {
                prefix: true,
                periodic: 0.02,
                all: true,
              },
            },
          },
        ]);
        // Publish control/input topics
        this.publishTopic('/sim/input/vx', 'double');
        this.publishTopic('/sim/input/vy', 'double');
        this.publishTopic('/sim/input/omega', 'double');
        this.publishTopic('/sim/input/fieldRelative', 'boolean');
        this.publishTopic('/sim/control/reset', 'double');
        this.publishTopic('/sim/control/resetX', 'double');
        this.publishTopic('/sim/control/resetY', 'double');
        this.publishTopic('/sim/control/resetHeading', 'double');
        this.publishTopic('/sim/control/mode', 'string');
        this.publishTopic('/sim/control/driveMode', 'string');
        this.publishTopic('/sim/control/speedProfile', 'string');
        resolve();
      });

      ws.on('message', (data, isBinary) => {
        if (!isBinary) {
          this.handleText(data.toString('utf8'));
        } else {
          this.handleBinary(data);
        }
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  sendJson(msgs) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msgs));
  }

  publishTopic(name, type) {
    const pubuid = this.nextPubUid++;
    this.pubIds.set(name, { pubuid, type });
    this.sendJson([
      {
        method: 'publish',
        params: {
          name,
          pubuid,
          type,
          properties: {},
        },
      },
    ]);
  }

  setValue(name, value) {
    const entry = this.pubIds.get(name);
    if (!entry) throw new Error(`Topic not published: ${name}`);
    const tsUs = this.getTimestampUs();
    const frame = [entry.pubuid, tsUs, TYPE_CODES[entry.type], value];
    const encoded = encode(frame);
    this.ws.send(Buffer.from(encoded));
  }

  handleText(raw) {
    let messages;
    try {
      messages = JSON.parse(raw);
    } catch (err) {
      this.parseErrors.push(`Invalid JSON frame: ${err?.message || err}`);
      return;
    }
    if (!Array.isArray(messages)) {
      this.parseErrors.push('NT4 text message is not a JSON array');
      return;
    }
    for (const msg of messages) {
      if (!msg || typeof msg !== 'object') continue;
      if (msg.method === 'announce' && msg.params) {
        const { name, id } = msg.params;
        if (typeof id === 'number' && typeof name === 'string') {
          this.topicIdToName.set(id, name);
          this.topicNameToId.set(name, id);
        }
      } else if (msg.method === 'unannounce' && msg.params) {
        const { name, id } = msg.params;
        if (typeof id === 'number') this.topicIdToName.delete(id);
        if (typeof name === 'string') {
          this.topicNameToId.delete(name);
          this.values.delete(name);
        }
      }
    }
  }

  handleBinary(buf) {
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    try {
      for (const frame of decodeMulti(bytes)) {
        if (!Array.isArray(frame) || frame.length < 4) {
          this.parseErrors.push('Malformed MsgPack frame (expected 4-element array)');
          continue;
        }
        const [topicId, timestampUs, _typeCode, value] = frame;
        if (topicId === -1) {
          // Server RTT timestamp sync response: [-1, serverTimeUs, 2, clientTimeUs]
          if (typeof timestampUs === 'number' && Number.isFinite(timestampUs) && typeof value === 'number' && Number.isFinite(value)) {
            const nowUs = this.localTimeUs();
            const rttUs = Math.max(0, nowUs - value);
            this.lastRttUs = rttUs;
            this.serverTimeOffsetUs = Math.round(timestampUs + rttUs / 2 - nowUs);
            this.hasTimeSync = true;
          }
          continue;
        }
        if (topicId < 0) continue;
        const name = this.topicIdToName.get(topicId);
        if (!name) continue;
        this.values.set(name, value);
        this.updateCounts.set(name, (this.updateCounts.get(name) || 0) + 1);
        if (name === '/sim/robot/heartbeat') {
          this.heartbeatSamples.push({ tMs: performance.now(), tsUs: timestampUs, val: value });
        }
      }
    } catch (err) {
      this.parseErrors.push(`MsgPack decode error: ${err?.message || err}`);
    }
  }

  get(name) {
    return this.values.get(name);
  }

  getPose() {
    return {
      x: this.get('/sim/robot/x'),
      y: this.get('/sim/robot/y'),
      heading: this.get('/sim/robot/heading'),
      vx: this.get('/sim/robot/vx'),
      vy: this.get('/sim/robot/vy'),
      omega: this.get('/sim/robot/omega'),
      heartbeat: this.get('/sim/robot/heartbeat'),
      modules: [0, 1, 2, 3].map((i) => ({
        angle: this.get(`/sim/modules/${i}/angle`),
        speed: this.get(`/sim/modules/${i}/speed`),
      })),
    };
  }

  async setDrive(vx, vy, omega, fieldRelative = true) {
    this.setValue('/sim/input/fieldRelative', fieldRelative);
    this.setValue('/sim/input/vx', vx);
    this.setValue('/sim/input/vy', vy);
    this.setValue('/sim/input/omega', omega);
  }

  async resetPose(x = 2.0, y = 4.115, heading = 0.0) {
    await this.setDrive(0, 0, 0, true);
    this.setValue('/sim/control/driveMode', 'swerve-field');
    this.setValue('/sim/control/speedProfile', 'standard');
    this.setValue('/sim/control/resetX', x);
    this.setValue('/sim/control/resetY', y);
    this.setValue('/sim/control/resetHeading', heading);
    const currentReset = Number(this.get('/sim/control/reset') || 0);
    this.resetCounter = Math.max(this.resetCounter + 1, currentReset + 1);
    this.setValue('/sim/control/reset', this.resetCounter);
    await sleep(250);
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function main() {
  const results = {
    url: NT4_URL,
    connected: false,
    protocol: null,
    expectedTopicCount: REQUIRED_TOPICS.length,
    missingTopics: [],
    hasTimeSync: false,
    rttUs: null,
    parseErrors: [],
    measuredHz: 0,
    heartbeatDelta: 0,
    checks: {},
  };

  const client = new Nt4ProbeClient(NT4_URL);
  try {
    console.log(`[nt4_probe] Connecting to ${NT4_URL} ...`);
    await client.connect();
    results.connected = true;
    results.protocol = client.ws.protocol;
    console.log(`[nt4_probe] Connected (subprotocol=${results.protocol})`);

    // Wait up to 5s for all 32 required topics to be populated
    const startWait = performance.now();
    while (performance.now() - startWait < 5000) {
      const missing = REQUIRED_TOPICS.filter((t) => !client.values.has(t));
      if (missing.length === 0) break;
      await sleep(100);
    }

    results.missingTopics = REQUIRED_TOPICS.filter((t) => !client.values.has(t));
    results.hasTimeSync = client.hasTimeSync;
    results.rttUs = client.lastRttUs;
    assert(
      REQUIRED_TOPICS.length === 32,
      `Expected 32 required /sim/* topics configured, found ${REQUIRED_TOPICS.length}`
    );
    assert(
      results.missingTopics.length === 0,
      `Missing required NT4 topics (${results.missingTopics.length}/${REQUIRED_TOPICS.length}): ${results.missingTopics.join(', ')}`
    );
    console.log(
      `[nt4_probe] All ${REQUIRED_TOPICS.length} required /sim/* topics received (timeSync=${client.hasTimeSync}, rttUs=${client.lastRttUs ?? 'n/a'}).`
    );

    // Validate types/values of the 15 extended multi-drive / match / scoring topics
    assert(typeof client.get('/sim/robot/driveMode') === 'string', 'driveMode must be string');
    assert(typeof client.get('/sim/robot/speedProfile') === 'string', 'speedProfile must be string');
    assert(typeof client.get('/sim/match/phase') === 'string', 'match/phase must be string');
    assert(Number.isFinite(client.get('/sim/match/timeRemaining')), 'match/timeRemaining must be finite number');
    assert(typeof client.get('/sim/match/autonSelected') === 'string', 'match/autonSelected must be string');
    assert(typeof client.get('/sim/match/autonStep') === 'string', 'match/autonStep must be string');
    assert(typeof client.get('/sim/scoring/hasGamePiece') === 'boolean', 'scoring/hasGamePiece must be boolean');
    assert(Number.isFinite(client.get('/sim/scoring/totalScore')), 'scoring/totalScore must be finite number');
    assert(Number.isFinite(client.get('/sim/scoring/autoScore')), 'scoring/autoScore must be finite number');
    assert(Number.isFinite(client.get('/sim/scoring/teleopScore')), 'scoring/teleopScore must be finite number');
    assert(Number.isFinite(client.get('/sim/scoring/speakerCount')), 'scoring/speakerCount must be finite number');
    assert(Number.isFinite(client.get('/sim/scoring/ampCount')), 'scoring/ampCount must be finite number');
    assert(typeof client.get('/sim/scoring/leaveBonus') === 'boolean', 'scoring/leaveBonus must be boolean');
    assert(typeof client.get('/sim/scoring/lastEvent') === 'string', 'scoring/lastEvent must be string');
    assert(Number.isFinite(client.get('/sim/scoring/lastEventSeq')), 'scoring/lastEventSeq must be finite number');
    results.checks.all32Topics = {
      pass: true,
      count: REQUIRED_TOPICS.length,
      driveMode: client.get('/sim/robot/driveMode'),
      speedProfile: client.get('/sim/robot/speedProfile'),
      matchPhase: client.get('/sim/match/phase'),
      autonSelected: client.get('/sim/match/autonSelected'),
    };

    // Measure telemetry rate over 1.5s
    client.heartbeatSamples = [];
    const t0 = performance.now();
    await sleep(1500);
    const elapsedSec = (performance.now() - t0) / 1000;
    const samples = client.heartbeatSamples.slice();
    const measuredHz = samples.length / elapsedSec;
    results.measuredHz = Number(measuredHz.toFixed(2));
    assert(samples.length >= 2, `Not enough heartbeat samples received (${samples.length})`);
    const hbFirst = samples[0].val;
    const hbLast = samples[samples.length - 1].val;
    results.heartbeatDelta = Number((hbLast - hbFirst).toFixed(3));
    let monotonic = true;
    for (let i = 1; i < samples.length; i++) {
      if (samples[i].val <= samples[i - 1].val) {
        monotonic = false;
        break;
      }
    }
    console.log(
      `[nt4_probe] Measured heartbeat rate: ${results.measuredHz} Hz (${samples.length} frames in ${elapsedSec.toFixed(2)}s, hb delta=${results.heartbeatDelta}s, monotonic=${monotonic})`
    );
    assert(
      measuredHz >= 35,
      `NT4 update rate too low: ${results.measuredHz} Hz (expected >= 35 Hz, target 50 Hz)`
    );
    assert(monotonic && results.heartbeatDelta > 1.0, `Heartbeat did not monotonically advance properly`);
    results.checks.telemetryRate50Hz = { pass: true, hz: results.measuredHz, hbDelta: results.heartbeatDelta };

    // Test 1: Reset pose
    await client.resetPose(2.0, 4.115, 0.0);
    const pReset = client.getPose();
    assert(
      Math.abs(pReset.x - 2.0) < 0.05 &&
        Math.abs(pReset.y - 4.115) < 0.05 &&
        Math.abs(normalizeAngleDeg(pReset.heading)) < 1.0,
      `Reset pose mismatch: got (${pReset.x}, ${pReset.y}, ${pReset.heading})`
    );
    results.checks.reset = { pass: true, pose: { x: pReset.x, y: pReset.y, heading: pReset.heading } };
    console.log(`[nt4_probe] Reset PASS: (${pReset.x.toFixed(3)}, ${pReset.y.toFixed(3)}, ${pReset.heading.toFixed(2)}°)`);

    // Test 2: Forward (+vx -> +X)
    await client.setDrive(2.0, 0.0, 0.0, true);
    await sleep(800);
    const pFwd = client.getPose();
    await client.setDrive(0, 0, 0, true);
    const dxFwd = pFwd.x - pReset.x;
    const dyFwd = pFwd.y - pReset.y;
    const dhFwd = normalizeAngleDeg(pFwd.heading - pReset.heading);
    assert(dxFwd > 0.5, `+vx did not move robot +X: dx=${dxFwd}`);
    assert(Math.abs(dyFwd) < 0.15, `+vx caused unexpected Y drift: dy=${dyFwd}`);
    assert(Math.abs(dhFwd) < 5.0, `+vx caused unexpected heading drift: dh=${dhFwd}`);
    assert(
      pFwd.modules.every((m) => Math.abs(m.speed) > 0.5),
      `Expected all 4 modules spinning on +vx, got ${JSON.stringify(pFwd.modules)}`
    );
    results.checks.forwardPlusX = { pass: true, dx: +dxFwd.toFixed(3), dy: +dyFwd.toFixed(3), modules: pFwd.modules };
    console.log(`[nt4_probe] Forward (+vx -> +X) PASS: dx=${dxFwd.toFixed(3)}m, dy=${dyFwd.toFixed(3)}m`);

    // Test 3: Strafe Left (+vy -> +Y)
    await client.resetPose(2.0, 4.115, 0.0);
    const p0Strafe = client.getPose();
    await client.setDrive(0.0, 2.0, 0.0, true);
    await sleep(800);
    const pStrafe = client.getPose();
    await client.setDrive(0, 0, 0, true);
    const dxStr = pStrafe.x - p0Strafe.x;
    const dyStr = pStrafe.y - p0Strafe.y;
    const dhStr = normalizeAngleDeg(pStrafe.heading - p0Strafe.heading);
    assert(dyStr > 0.5, `+vy did not strafe robot +Y: dy=${dyStr}`);
    assert(Math.abs(dxStr) < 0.15, `+vy caused unexpected X drift: dx=${dxStr}`);
    assert(Math.abs(dhStr) < 5.0, `+vy caused unexpected heading drift: dh=${dhStr}`);
    assert(
      pStrafe.modules.every((m) => Math.abs(Math.abs(normalizeAngleDeg(m.angle)) - 90) < 15),
      `Expected module angles near ±90° on +vy, got ${JSON.stringify(pStrafe.modules)}`
    );
    results.checks.strafePlusY = { pass: true, dx: +dxStr.toFixed(3), dy: +dyStr.toFixed(3), modules: pStrafe.modules };
    console.log(`[nt4_probe] Strafe (+vy -> +Y) PASS: dy=${dyStr.toFixed(3)}m, dx=${dxStr.toFixed(3)}m`);

    // Test 4: Spin CCW (+omega -> +heading)
    await client.resetPose(2.0, 4.115, 0.0);
    const p0Spin = client.getPose();
    await client.setDrive(0.0, 0.0, 1.5, true);
    await sleep(800);
    const pSpin = client.getPose();
    await client.setDrive(0, 0, 0, true);
    const dxSpin = pSpin.x - p0Spin.x;
    const dySpin = pSpin.y - p0Spin.y;
    const dhSpin = normalizeAngleDeg(pSpin.heading - p0Spin.heading);
    assert(dhSpin > 25.0, `+omega did not rotate robot CCW (+heading): dh=${dhSpin}°`);
    assert(Math.abs(dxSpin) < 0.15 && Math.abs(dySpin) < 0.15, `+omega drifted translation: (${dxSpin}, ${dySpin})`);
    assert(
      pSpin.modules.every((m) => Math.abs(m.speed) > 0.2),
      `Expected all 4 modules spinning during +omega, got ${JSON.stringify(pSpin.modules)}`
    );
    results.checks.spinCCW = { pass: true, dHeadingDeg: +dhSpin.toFixed(2), modules: pSpin.modules };
    console.log(`[nt4_probe] Spin CCW (+omega -> +heading) PASS: dHeading=+${dhSpin.toFixed(2)}°`);

    // Test 5: Diagonal (+vx, +vy)
    await client.resetPose(2.0, 4.115, 0.0);
    const p0Diag = client.getPose();
    await client.setDrive(1.5, 1.5, 0.0, true);
    await sleep(800);
    const pDiag = client.getPose();
    await client.setDrive(0, 0, 0, true);
    const dxDiag = pDiag.x - p0Diag.x;
    const dyDiag = pDiag.y - p0Diag.y;
    assert(dxDiag > 0.35 && dyDiag > 0.35, `Diagonal (+vx,+vy) failed: dx=${dxDiag}, dy=${dyDiag}`);
    results.checks.diagonal = { pass: true, dx: +dxDiag.toFixed(3), dy: +dyDiag.toFixed(3), modules: pDiag.modules };
    console.log(`[nt4_probe] Diagonal (+vx,+vy) PASS: dx=${dxDiag.toFixed(3)}m, dy=${dyDiag.toFixed(3)}m`);

    // Clean reset & restore default swerve-robot mode
    await client.resetPose(2.0, 4.115, 0.0);
    client.setValue('/sim/control/driveMode', 'swerve-robot');
    client.setValue('/sim/input/fieldRelative', false);
    await sleep(150);

    results.parseErrors = client.parseErrors;
    assert(
      client.parseErrors.length === 0,
      `Protocol parse errors encountered: ${client.parseErrors.join('; ')}`
    );

    console.log('[nt4_probe] ALL 32 NT4 TOPICS, 50 Hz & COORDINATE SIGN CHECKS PASSED!');
    console.log('NT4_PROBE_JSON=' + JSON.stringify(results));
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error('[nt4_probe] FAILED:', err.message || err);
  process.exit(1);
});
