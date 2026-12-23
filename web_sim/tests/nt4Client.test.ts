import { describe, expect, it, vi } from 'vitest';
import {
  buildPublishMessage,
  buildSubscribeMessage,
  computeReconnectDelayMs,
  decodeNt4BinaryFrames,
  encodeNt4BinaryFrame,
  NT4_TYPE_CODE,
  Nt4Client,
  resolveWebSocketUrl,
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

  it('validates user-entered NT4 WebSocket URLs and relative /nt/ reverse-proxy paths', () => {
    expect(validateNt4Url('  ws://127.0.0.1:5810/nt/frc-web-sim  ')).toEqual({
      valid: true,
      normalized: 'ws://127.0.0.1:5810/nt/frc-web-sim',
    });
    expect(validateNt4Url('wss://example.com:5810/nt/sim')).toEqual({
      valid: true,
      normalized: 'wss://example.com:5810/nt/sim',
    });
    expect(validateNt4Url('/nt/frc-web-sim')).toEqual({
      valid: true,
      normalized: '/nt/frc-web-sim',
    });
    expect(validateNt4Url('').valid).toBe(false);
    expect(validateNt4Url('   ').valid).toBe(false);
    expect(validateNt4Url('//evil.example/nt/sim').valid).toBe(false);
    expect(validateNt4Url('not-a-valid-url').valid).toBe(false);
    expect(validateNt4Url('http://127.0.0.1:5810/nt/sim').valid).toBe(false);
    expect(validateNt4Url('https://127.0.0.1:5810/nt/sim').valid).toBe(false);

    // Relative /nt/ path resolves cleanly against window.location
    expect(
      resolveWebSocketUrl('/nt/frc-web-sim', { protocol: 'http:', host: '192.168.1.42:8080' }),
    ).toBe('ws://192.168.1.42:8080/nt/frc-web-sim');
    expect(
      resolveWebSocketUrl('/nt/frc-web-sim', { protocol: 'https:', host: 'sim.team9721.org' }),
    ).toBe('wss://sim.team9721.org/nt/frc-web-sim');
  });

  it('prevents RTT timestamp sync trap: returns 0 before sync, then monotonic synced server timestamps', () => {
    const client = new Nt4Client('ws://127.0.0.1:5810/nt/test');

    // Before RTT sync completes, timestamp MUST be 0 (NT4 server-now), NOT Date.now()*1000!
    expect(client.getServerTimestampUs()).toBe(0);
    expect(client.getServerTimestampUs()).toBe(0);

    // Malformed non-finite RTT sync reply must be ignored
    client.handleBinaryFrame(
      encodeNt4BinaryFrame({
        topicId: -1,
        timestampUs: 0,
        typeCode: NT4_TYPE_CODE.string,
        value: 'not-a-number',
      }),
    );
    expect(client.getServerTimestampUs()).toBe(0);

    // Valid RTT sync reply (e.g. server uptime = 5_000_000 us, much smaller than epoch!)
    const clientNowUs = Math.round(performance.now() * 1000);
    client.handleBinaryFrame(
      encodeNt4BinaryFrame({
        topicId: -1,
        timestampUs: 5_000_000,
        typeCode: NT4_TYPE_CODE.int,
        value: Math.max(0, clientNowUs - 2000),
      }),
    );

    const ts1 = client.getServerTimestampUs();
    const ts2 = client.getServerTimestampUs();
    // Must stay near server's ~5_000_000 us clock (NOT stuck at 1.7e15 epoch!)
    expect(ts1).toBeGreaterThan(4_500_000);
    expect(ts1).toBeLessThan(10_000_000);
    expect(ts2).toBeGreaterThan(ts1);
  });

  it('computes exponential backoff with jitter capped at 15s (1.5s -> 3s -> 6s -> 12s -> 15s)', () => {
    // Midpoint rng=0.5 => exact jitter factor 1.0
    expect(computeReconnectDelayMs(0, () => 0.5)).toBe(1500);
    expect(computeReconnectDelayMs(1, () => 0.5)).toBe(3000);
    expect(computeReconnectDelayMs(2, () => 0.5)).toBe(6000);
    expect(computeReconnectDelayMs(3, () => 0.5)).toBe(12000);
    expect(computeReconnectDelayMs(4, () => 0.5)).toBe(15000);
    expect(computeReconnectDelayMs(8, () => 1.0)).toBeLessThanOrEqual(15000);
    expect(computeReconnectDelayMs(0, () => 0.0)).toBeGreaterThanOrEqual(1200);
  });

  it('clears topicValues on unannounce and guards MessagePack int encoding against NaN and negative int64s', () => {
    const client = new Nt4Client('ws://127.0.0.1:5810/nt/test');
    client.handleTextFrame(
      JSON.stringify([{ method: 'announce', params: { name: '/sim/robot/x', id: 7, type: 'double' } }]),
    );
    client.handleBinaryFrame(
      encodeNt4BinaryFrame({ topicId: 7, timestampUs: 1000, typeCode: NT4_TYPE_CODE.double, value: 9.25 }),
    );
    expect(client.getNumber('/sim/robot/x', 0)).toBeCloseTo(9.25, 5);

    client.handleTextFrame(JSON.stringify([{ method: 'unannounce', params: { id: 7 } }]));
    expect(client.getNumber('/sim/robot/x', -1)).toBe(-1);

    // NaN int value encodes safely as 0; large negative int64 round-trips cleanly
    const nanFrame = decodeNt4BinaryFrames(
      encodeNt4BinaryFrame({ topicId: 1, timestampUs: Number.NaN, typeCode: NT4_TYPE_CODE.int, value: Number.NaN }),
    );
    expect(nanFrame[0].timestampUs).toBe(0);
    expect(nanFrame[0].value).toBe(0);

    const negInt64 = -5_000_000_000;
    const negFrame = decodeNt4BinaryFrames(
      encodeNt4BinaryFrame({ topicId: 1, timestampUs: 10, typeCode: NT4_TYPE_CODE.int, value: negInt64 }),
    );
    expect(negFrame[0].value).toBe(negInt64);

    // onStatusChange listener registration & unsubscribe works cleanly
    const listener = vi.fn();
    const unsub = client.onStatusChange(listener);
    unsub();
    client.dispose();
    expect(listener).not.toHaveBeenCalled();
  });

  it('announces subscribe and publish JSON batches before notifying connected listeners', () => {
    const sent: Array<string | Uint8Array> = [];
    const origWS = globalThis.WebSocket;

    class MockWebSocket {
      static readonly OPEN = 1;
      readyState = 1;
      binaryType = 'blob';
      onopen: (() => void) | null = null;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      send(data: string | Uint8Array): void {
        sent.push(data);
      }
      close(): void {
        this.readyState = 3;
      }
    }

    let createdSocket: MockWebSocket | null = null;
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = class extends MockWebSocket {
      constructor() {
        super();
        createdSocket = this;
      }
    };

    try {
      const client = new Nt4Client('ws://127.0.0.1:5810/nt/test', (connected) => {
        if (connected) {
          client.publishMode('visual');
        }
      });
      client.start();
      expect(createdSocket).not.toBeNull();
      createdSocket!.onopen?.();

      // Frame 0: subscribe JSON, Frame 1: publish batch JSON, Frame 2: RTT sync, Frame 3: publishMode binary
      expect(typeof sent[0]).toBe('string');
      expect(JSON.parse(sent[0] as string)[0].method).toBe('subscribe');
      expect(typeof sent[1]).toBe('string');
      expect(JSON.parse(sent[1] as string)[0].method).toBe('publish');
      expect(sent[2]).toBeInstanceOf(Uint8Array);
      expect(sent[3]).toBeInstanceOf(Uint8Array);

      client.dispose();
    } finally {
      (globalThis as unknown as { WebSocket: unknown }).WebSocket = origWS;
    }
  });
});
