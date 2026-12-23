import { describe, expect, it } from 'vitest';
import {
  buildPublishMessage,
  buildSubscribeMessage,
  decodeNt4BinaryFrames,
  encodeNt4BinaryFrame,
  NT4_TYPE_CODE,
  Nt4Client,
  validateNt4Url,
} from '../src/core/nt4Client';
import { LocalSwerveSim } from '../src/core/localSwerveSim';

describe('NT4 v4.1 protocol codec & client', () => {
  it('encodes and decodes double, boolean, int, float, and string binary frames round-trip', () => {
    const doubleFrame = encodeNt4BinaryFrame({
      topicId: 101,
      timestampUs: 1_700_000_000_000,
      typeCode: NT4_TYPE_CODE.double,
      value: 3.1415926535,
    });
    // Ensure IEEE-754 float64 marker (0xcb) is emitted even for integer-valued doubles!
    const zeroDoubleBytes = encodeNt4BinaryFrame({
      topicId: 101,
      timestampUs: 5000,
      typeCode: NT4_TYPE_CODE.double,
      value: 0,
    });
    expect(Array.from(zeroDoubleBytes)).toContain(0xcb);

    const boolFrame = encodeNt4BinaryFrame({
      topicId: 104,
      timestampUs: 1_700_000_000_020,
      typeCode: NT4_TYPE_CODE.boolean,
      value: true,
    });
    const strFrame = encodeNt4BinaryFrame({
      topicId: 109,
      timestampUs: 1_700_000_000_040,
      typeCode: NT4_TYPE_CODE.string,
      value: 'physics',
    });
    const rttFrame = encodeNt4BinaryFrame({
      topicId: -1,
      timestampUs: 987_654_321,
      typeCode: NT4_TYPE_CODE.int,
      value: 123_456,
    });

    // Concatenate multiple frames in a single WebSocket binary payload (standard NT4 batching)
    const combined = new Uint8Array(
      doubleFrame.length + boolFrame.length + strFrame.length + rttFrame.length,
    );
    let offset = 0;
    for (const chunk of [doubleFrame, boolFrame, strFrame, rttFrame]) {
      combined.set(chunk, offset);
      offset += chunk.length;
    }

    const decoded = decodeNt4BinaryFrames(combined);
    expect(decoded).toHaveLength(4);
    expect(decoded[0].topicId).toBe(101);
    expect(decoded[0].timestampUs).toBe(1_700_000_000_000);
    expect(decoded[0].typeCode).toBe(NT4_TYPE_CODE.double);
    expect(decoded[0].value).toBeCloseTo(3.1415926535, 8);

    expect(decoded[1].topicId).toBe(104);
    expect(decoded[1].value).toBe(true);

    expect(decoded[2].topicId).toBe(109);
    expect(decoded[2].value).toBe('physics');

    expect(decoded[3].topicId).toBe(-1);
    expect(decoded[3].timestampUs).toBe(987_654_321);
    expect(decoded[3].value).toBe(123_456);
  });

  it('builds valid NT4 v4.1 JSON subscribe and publish control frames', () => {
    const subJson = JSON.parse(buildSubscribeMessage(['/sim/'], 1, { prefix: true, periodic: 0.02 }));
    expect(subJson).toEqual([
      {
        method: 'subscribe',
        params: {
          topics: ['/sim/'],
          subuid: 1,
          options: { prefix: true, all: false, periodic: 0.02 },
        },
      },
    ]);

    const pubJson = JSON.parse(buildPublishMessage('/sim/input/vx', 100, 'double'));
    expect(pubJson).toEqual([
      {
        method: 'publish',
        params: {
          name: '/sim/input/vx',
          pubuid: 100,
          type: 'double',
          properties: {},
        },
      },
    ]);
  });

  it('ingests announce + batched telemetry frames and populates RobotTelemetry accurately', () => {
    const client = new Nt4Client('ws://127.0.0.1:5810/nt/test');
    const announce = JSON.stringify([
      { method: 'announce', params: { name: '/sim/robot/x', id: 1, type: 'double' } },
      { method: 'announce', params: { name: '/sim/robot/y', id: 2, type: 'double' } },
      { method: 'announce', params: { name: '/sim/robot/heading', id: 3, type: 'double' } },
      { method: 'announce', params: { name: '/sim/robot/mode', id: 4, type: 'string' } },
      { method: 'announce', params: { name: '/sim/robot/heartbeat', id: 5, type: 'double' } },
      { method: 'announce', params: { name: '/sim/modules/0/angle', id: 6, type: 'double' } },
      { method: 'announce', params: { name: '/sim/modules/0/speed', id: 7, type: 'double' } },
    ]);
    client.handleTextFrame(announce);

    const frames = [
      encodeNt4BinaryFrame({ topicId: 1, timestampUs: 1000, typeCode: 1, value: 6.42 }),
      encodeNt4BinaryFrame({ topicId: 2, timestampUs: 1000, typeCode: 1, value: 3.15 }),
      encodeNt4BinaryFrame({ topicId: 3, timestampUs: 1000, typeCode: 1, value: 45.0 }),
      encodeNt4BinaryFrame({ topicId: 4, timestampUs: 1000, typeCode: 4, value: 'physics' }),
      encodeNt4BinaryFrame({ topicId: 5, timestampUs: 1000, typeCode: 1, value: 12.5 }),
      encodeNt4BinaryFrame({ topicId: 6, timestampUs: 1000, typeCode: 1, value: 32.5 }),
      encodeNt4BinaryFrame({ topicId: 7, timestampUs: 1000, typeCode: 1, value: 2.8 }),
    ];
    const totalLen = frames.reduce((s, f) => s + f.length, 0);
    const merged = new Uint8Array(totalLen);
    let pos = 0;
    for (const f of frames) {
      merged.set(f, pos);
      pos += f.length;
    }
    client.handleBinaryFrame(merged);

    const fallback = new LocalSwerveSim().getTelemetry();
    const t = client.readTelemetry(fallback);
    expect(t.x).toBeCloseTo(6.42, 5);
    expect(t.y).toBeCloseTo(3.15, 5);
    expect(t.headingDeg).toBeCloseTo(45.0, 5);
    expect(t.mode).toBe('physics');
    expect(t.heartbeat).toBeCloseTo(12.5, 5);
    expect(t.modules[0].angleDeg).toBeCloseTo(32.5, 5);
    expect(t.modules[0].speedMps).toBeCloseTo(2.8, 5);
  });

  it('generates strictly monotonic reset counters exceeding any prior server /sim/control/reset value', () => {
    const client = new Nt4Client('ws://127.0.0.1:5810/nt/test');
    client.handleTextFrame(
      JSON.stringify([
        { method: 'announce', params: { name: '/sim/control/reset', id: 42, type: 'double' } },
      ]),
    );
    // Simulate prior client or pre-reload session having sent a large counter
    const priorCounter = Date.now() + 50_000;
    client.handleBinaryFrame(
      encodeNt4BinaryFrame({ topicId: 42, timestampUs: 1000, typeCode: 1, value: priorCounter }),
    );

    const first = client.nextResetCounter();
    const second = client.nextResetCounter();
    expect(first).toBeGreaterThan(priorCounter);
    expect(second).toBeGreaterThan(first);
  });

  it('validates user-entered NT4 WebSocket URLs and rejects invalid protocols or empty inputs', () => {
    expect(validateNt4Url('  ws://127.0.0.1:5810/nt/frc-web-sim  ')).toEqual({
      valid: true,
      normalized: 'ws://127.0.0.1:5810/nt/frc-web-sim',
    });
    expect(validateNt4Url('wss://example.com:5810/nt/sim')).toEqual({
      valid: true,
      normalized: 'wss://example.com:5810/nt/sim',
    });
    expect(validateNt4Url('').valid).toBe(false);
    expect(validateNt4Url('   ').valid).toBe(false);
    expect(validateNt4Url('not-a-valid-url').valid).toBe(false);
    expect(validateNt4Url('http://127.0.0.1:5810/nt/sim').valid).toBe(false);
    expect(validateNt4Url('https://127.0.0.1:5810/nt/sim').valid).toBe(false);
  });
});
