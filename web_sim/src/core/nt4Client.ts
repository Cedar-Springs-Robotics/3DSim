import { decodeMulti } from '@msgpack/msgpack';
import { DEFAULT_NT4_URL } from './constants';
import type {
  AutonId,
  DriveCommand,
  DriveMode,
  MatchCommand,
  MatchPhase,
  MatchStateSnapshot,
  RobotTelemetry,
  ScoringCommand,
  SimMode,
  SpeedProfile,
} from './types';

export const NT4_SUBPROTOCOLS = [
  'v4.1.networktables.first.wpi.edu',
  'networktables.first.wpi.edu',
] as const;

export const NT4_TYPE_CODE = {
  boolean: 0,
  double: 1,
  int: 2,
  float: 3,
  string: 4,
  raw: 5,
} as const;

export type Nt4PublishType = 'boolean' | 'double' | 'int' | 'float' | 'string';

export interface Nt4BinaryFrame {
  topicId: number;
  timestampUs: number;
  typeCode: number;
  value: unknown;
}

export interface Nt4AnnounceParams {
  name: string;
  id: number;
  type: string;
  pubuid?: number;
  properties?: Record<string, unknown>;
}

export interface Nt4ControlMessage {
  method: string;
  params: Record<string, unknown>;
}

/**
 * Encodes an integer into MessagePack bytes (supports negative fixint, positive fixint,
 * uint8/16/32/64, int8/16/32/64). Guards against NaN/Infinity by writing 0.
 */
function writeMsgPackInt(out: number[], value: number): void {
  if (!Number.isFinite(value)) {
    out.push(0);
    return;
  }
  const v = Math.trunc(value);
  if (v >= 0) {
    if (v <= 0x7f) {
      out.push(v);
    } else if (v <= 0xff) {
      out.push(0xcc, v);
    } else if (v <= 0xffff) {
      out.push(0xcd, (v >>> 8) & 0xff, v & 0xff);
    } else if (v <= 0xffffffff) {
      out.push(0xce, (v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
    } else {
      // uint64
      const hi = Math.floor(v / 0x100000000);
      const lo = v >>> 0;
      out.push(
        0xcf,
        (hi >>> 24) & 0xff,
        (hi >>> 16) & 0xff,
        (hi >>> 8) & 0xff,
        hi & 0xff,
        (lo >>> 24) & 0xff,
        (lo >>> 16) & 0xff,
        (lo >>> 8) & 0xff,
        lo & 0xff,
      );
    }
  } else if (v >= -32) {
    out.push(v & 0xff);
  } else if (v >= -128) {
    out.push(0xd0, v & 0xff);
  } else if (v >= -32768) {
    out.push(0xd1, (v >> 8) & 0xff, v & 0xff);
  } else if (v >= -2147483648) {
    out.push(0xd2, (v >> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
  } else {
    // int64 (0xd3) big-endian two's complement
    const buf = new ArrayBuffer(8);
    new DataView(buf).setBigInt64(0, BigInt(v), false);
    const bytes = new Uint8Array(buf);
    out.push(0xd3, ...bytes);
  }
}

function writeMsgPackFloat64(out: number[], value: number): void {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setFloat64(0, value, false);
  const bytes = new Uint8Array(buf);
  out.push(0xcb, ...bytes);
}

function writeMsgPackFloat32(out: number[], value: number): void {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, value, false);
  const bytes = new Uint8Array(buf);
  out.push(0xca, ...bytes);
}

function writeMsgPackString(out: number[], value: string): void {
  const utf8 = new TextEncoder().encode(value);
  const len = utf8.length;
  if (len <= 31) {
    out.push(0xa0 | len);
  } else if (len <= 0xff) {
    out.push(0xd9, len);
  } else if (len <= 0xffff) {
    out.push(0xda, (len >>> 8) & 0xff, len & 0xff);
  } else {
    out.push(0xdb, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff);
  }
  for (let i = 0; i < len; i++) {
    out.push(utf8[i]);
  }
}

/**
 * Encodes a single NT4 v4.1 binary frame `[topicId, timestampUs, typeCode, value]`
 * using strict IEEE-754 float64 for `double` (typeCode 1) so WPILib `ntcore` always
 * accepts integer-valued doubles like `0` or `1` without type mismatch.
 */
export function encodeNt4BinaryFrame(frame: Nt4BinaryFrame): Uint8Array {
  const out: number[] = [];
  // 4-element fixarray: 0x94
  out.push(0x94);
  writeMsgPackInt(out, frame.topicId);
  writeMsgPackInt(out, frame.timestampUs);
  writeMsgPackInt(out, frame.typeCode);

  switch (frame.typeCode) {
    case NT4_TYPE_CODE.boolean:
      out.push(frame.value ? 0xc3 : 0xc2);
      break;
    case NT4_TYPE_CODE.double:
      writeMsgPackFloat64(out, Number(frame.value));
      break;
    case NT4_TYPE_CODE.int:
      writeMsgPackInt(out, Number(frame.value));
      break;
    case NT4_TYPE_CODE.float:
      writeMsgPackFloat32(out, Number(frame.value));
      break;
    case NT4_TYPE_CODE.string:
      writeMsgPackString(out, String(frame.value));
      break;
    default:
      writeMsgPackFloat64(out, Number(frame.value));
      break;
  }

  return new Uint8Array(out);
}

/**
 * Decodes one or more concatenated NT4 v4.1 MessagePack binary frames
 * from a single WebSocket binary payload.
 */
export function decodeNt4BinaryFrames(data: Uint8Array): Nt4BinaryFrame[] {
  const frames: Nt4BinaryFrame[] = [];
  for (const item of decodeMulti(data)) {
    if (Array.isArray(item) && item.length >= 4) {
      frames.push({
        topicId: Number(item[0]),
        timestampUs: Number(item[1]),
        typeCode: Number(item[2]),
        value: item[3],
      });
    }
  }
  return frames;
}

export function buildSubscribeMessage(
  topics: string[],
  subuid: number,
  options: { prefix?: boolean; all?: boolean; periodic?: number } = {},
): string {
  return JSON.stringify([
    {
      method: 'subscribe',
      params: {
        topics,
        subuid,
        options: {
          prefix: options.prefix ?? true,
          all: options.all ?? false,
          periodic: options.periodic ?? 0.02,
        },
      },
    },
  ]);
}

export function buildPublishMessage(
  name: string,
  pubuid: number,
  type: Nt4PublishType,
): string {
  return JSON.stringify([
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

export interface Nt4UrlValidationResult {
  valid: boolean;
  normalized?: string;
  error?: string;
}

export const NT4_BACKOFF_BASE_MS = 1500;
export const NT4_BACKOFF_MAX_MS = 15000;
const MAX_TELEMETRY_TIMESTAMPS = 200;

/**
 * Computes exponential backoff reconnect delay (`1.5s -> 3s -> 6s -> 12s -> max 15s`)
 * with symmetric ±15% jitter so offline standalone practice never spams reconnects.
 */
export function computeReconnectDelayMs(attempt: number, rng: () => number = Math.random): number {
  const safeAttempt = Math.max(0, Math.min(10, Math.trunc(attempt)));
  const base = Math.min(NT4_BACKOFF_MAX_MS, NT4_BACKOFF_BASE_MS * Math.pow(2, safeAttempt));
  const jitterFactor = 0.85 + Math.max(0, Math.min(1, rng())) * 0.3;
  return Math.min(NT4_BACKOFF_MAX_MS, Math.max(500, Math.round(base * jitterFactor)));
}

/**
 * Validates a user-entered NT4 WebSocket URL or relative reverse-proxy path (e.g. `/nt/frc-web-sim`).
 */
export function validateNt4Url(raw: string): Nt4UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      error: 'Enter a WebSocket URL (ws://, wss://, or relative path /nt/frc-web-sim)',
    };
  }
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || /\s/.test(trimmed)) {
      return { valid: false, error: 'Relative NT4 path must start with a single / and contain no spaces' };
    }
    try {
      new URL(trimmed, 'http://localhost');
      return { valid: true, normalized: trimmed };
    } catch {
      return { valid: false, error: 'Invalid relative NT4 path' };
    }
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL format — use ws://, wss://, or /nt/...' };
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return { valid: false, error: 'Protocol must be ws:// or wss://' };
  }
  if (!parsed.hostname) {
    return { valid: false, error: 'Missing WebSocket hostname' };
  }
  return { valid: true, normalized: trimmed };
}

/**
 * Resolves a validated NT4 URL (including relative `/nt/...` reverse-proxy paths)
 * against the browser's current `window.location` (`ws:`/`wss:` + `host`).
 */
export function resolveWebSocketUrl(
  raw: string,
  loc?: { protocol: string; host: string },
): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    const activeLoc =
      loc ?? (typeof window !== 'undefined' && window.location ? window.location : undefined);
    if (activeLoc && activeLoc.host) {
      const wsProto = activeLoc.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProto}//${activeLoc.host}${trimmed}`;
    }
    return `ws://127.0.0.1:5810${trimmed}`;
  }
  return trimmed;
}

export function resolveInitialNt4Url(): string {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('nt');
    if (fromQuery && fromQuery.trim().length > 0) {
      return fromQuery.trim();
    }
  }
  const fromEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_NT4_URL as string | undefined)
      : undefined;
  if (fromEnv && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }
  return DEFAULT_NT4_URL;
}

interface PublisherRecord {
  name: string;
  pubuid: number;
  type: Nt4PublishType;
  typeCode: number;
}

/**
 * Official WPILib NT4 v4.1 Browser WebSocket Client.
 * - Subscribes to `/sim/` with prefix:true at 50 Hz
 * - Publishes `/sim/input/*` and `/sim/control/*`
 * - Performs NT4 RTT timestamp sync (topicId = -1)
 * - Auto-reconnects cleanly with zero console spam
 */
export class Nt4Client {
  private url: string;
  private ws: WebSocket | null = null;
  private connected = false;
  private disposed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempt = 0;

  private topicIdToName = new Map<number, string>();
  private topicValues = new Map<string, unknown>();
  private publishers = new Map<string, PublisherRecord>();
  private nextPubUid = 100;
  private resetCounter = 0;
  private matchCommandSeq = 0;
  private scoringCommandSeq = 0;

  // Timestamp synchronization (microseconds)
  private serverTimeOffsetUs = 0;
  private hasTimeSync = false;
  private lastSentTimestampUs = 0;

  // Telemetry rate measurement (rolling 1-second window of heartbeat/pose frames)
  private telemetryTimestampsMs: number[] = [];
  private receivedLivePose = false;
  private lastPoseRxMs = 0;

  private statusListeners = new Set<(connected: boolean) => void>();

  constructor(url?: string, onStatusChange?: (connected: boolean) => void) {
    this.url = url || resolveInitialNt4Url();
    if (onStatusChange) {
      this.statusListeners.add(onStatusChange);
    }

    // Register standard published topics up front
    this.registerPublisher('/sim/input/vx', 'double');
    this.registerPublisher('/sim/input/vy', 'double');
    this.registerPublisher('/sim/input/omega', 'double');
    this.registerPublisher('/sim/input/fieldRelative', 'boolean');
    this.registerPublisher('/sim/input/leftTrack', 'double');
    this.registerPublisher('/sim/input/rightTrack', 'double');
    this.registerPublisher('/sim/input/throttle', 'double');
    this.registerPublisher('/sim/input/turn', 'double');
    this.registerPublisher('/sim/control/reset', 'double');
    this.registerPublisher('/sim/control/resetX', 'double');
    this.registerPublisher('/sim/control/resetY', 'double');
    this.registerPublisher('/sim/control/resetHeading', 'double');
    this.registerPublisher('/sim/control/mode', 'string');
    this.registerPublisher('/sim/control/driveMode', 'string');
    this.registerPublisher('/sim/control/speedProfile', 'string');
    this.registerPublisher('/sim/auton/selected', 'string');
    this.registerPublisher('/sim/match/command', 'string');
    this.registerPublisher('/sim/match/commandSeq', 'double');
    this.registerPublisher('/sim/scoring/command', 'string');
    this.registerPublisher('/sim/scoring/commandSeq', 'double');
  }

  private registerPublisher(name: string, type: Nt4PublishType): PublisherRecord {
    const existing = this.publishers.get(name);
    if (existing) return existing;
    const rec: PublisherRecord = {
      name,
      pubuid: this.nextPubUid++,
      type,
      typeCode: NT4_TYPE_CODE[type],
    };
    this.publishers.set(name, rec);
    return rec;
  }

  public getUrl(): string {
    return this.url;
  }

  public onStatusChange(listener: (connected: boolean) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  public setUrl(newUrl: string): void {
    const validation = validateNt4Url(newUrl);
    if (!validation.valid || !validation.normalized) return;
    const normalized = validation.normalized;
    this.reconnectAttempt = 0;
    if (normalized === this.url) {
      this.reconnectNow();
      return;
    }
    this.url = normalized;
    this.reconnectNow();
  }

  public getReconnectAttempt(): number {
    return this.reconnectAttempt;
  }

  public isConnected(): boolean {
    return this.connected;
  }

  /**
   * Returns true if connected AND we have received fresh `/sim/robot/*` data within 2 seconds.
   */
  public hasLiveTelemetry(): boolean {
    if (!this.connected || !this.receivedLivePose) return false;
    return performance.now() - this.lastPoseRxMs < 2000;
  }

  public getTelemetryHz(): number {
    const now = performance.now();
    while (
      this.telemetryTimestampsMs.length > 0 &&
      now - this.telemetryTimestampsMs[0] > 1000
    ) {
      this.telemetryTimestampsMs.shift();
    }
    return this.telemetryTimestampsMs.length;
  }

  public start(): void {
    this.disposed = false;
    this.reconnectAttempt = 0;
    this.connect();
  }

  private closeSocket(socket: WebSocket | null): void {
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      // ignore close errors
    }
  }

  private safeSend(socket: WebSocket | null, data: string | Uint8Array): boolean {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(data);
      return true;
    } catch {
      return false;
    }
  }

  public reconnectNow(): void {
    this.clearTimers();
    this.reconnectAttempt = 0;
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      this.closeSocket(old);
    }
    this.setConnected(false);
    if (!this.disposed) {
      this.connect();
    }
  }

  /**
   * Stops active connection and reconnect timers while preserving status listeners
   * (used when switching to Solo Session or Multiplayer mode).
   */
  public stop(): void {
    this.disposed = true;
    this.clearTimers();
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      this.closeSocket(old);
    }
    this.setConnected(false);
  }

  public dispose(): void {
    this.stop();
    this.statusListeners.clear();
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.syncTimer !== null) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
  }

  private setConnected(state: boolean): void {
    if (this.connected !== state) {
      this.connected = state;
      if (!state) {
        this.receivedLivePose = false;
        this.telemetryTimestampsMs = [];
      }
      for (const listener of this.statusListeners) {
        try {
          listener(state);
        } catch {
          // isolate listener errors
        }
      }
    }
  }

  private connect(): void {
    if (this.disposed || typeof WebSocket === 'undefined') return;

    const validation = validateNt4Url(this.url);
    if (!validation.valid || !validation.normalized) {
      return;
    }

    // Close any pre-existing socket cleanly before opening a new one
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      this.closeSocket(old);
    }

    const resolvedUrl = resolveWebSocketUrl(validation.normalized);
    let socket: WebSocket;
    try {
      socket = new WebSocket(resolvedUrl, [...NT4_SUBPROTOCOLS]);
    } catch {
      this.scheduleReconnect();
      return;
    }
    socket.binaryType = 'arraybuffer';
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.reconnectAttempt = 0;
      this.topicIdToName.clear();
      this.topicValues.clear();
      this.hasTimeSync = false;
      this.lastSentTimestampUs = 0;

      // 1. Subscribe to all `/sim/` topics at 50 Hz
      this.safeSend(
        socket,
        buildSubscribeMessage(['/sim/'], 1, { prefix: true, all: false, periodic: 0.02 }),
      );

      // 2. Announce all client publishers in one JSON batch BEFORE firing connected listeners
      const publishBatch = Array.from(this.publishers.values()).map((pub) => ({
        method: 'publish',
        params: {
          name: pub.name,
          pubuid: pub.pubuid,
          type: pub.type,
          properties: {},
        },
      }));
      this.safeSend(socket, JSON.stringify(publishBatch));

      // 3. Kick off NT4 RTT timestamp sync
      this.sendTimestampSync();
      this.syncTimer = setInterval(() => this.sendTimestampSync(), 5000);

      // 4. Notify listeners only after subscribe + publish announcements are on the wire
      this.setConnected(true);
    };

    socket.onmessage = (event: MessageEvent) => {
      if (this.ws !== socket) return;
      if (typeof event.data === 'string') {
        this.handleTextFrame(event.data);
      } else if (event.data instanceof ArrayBuffer) {
        this.handleBinaryFrame(new Uint8Array(event.data));
      }
    };

    socket.onerror = () => {
      // Handled silently by onclose reconnect so browser console stays clean when backend is offline
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.clearTimers();
      this.setConnected(false);
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer !== null) return;
    const delayMs = computeReconnectDelayMs(this.reconnectAttempt);
    this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 10);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
  }

  private nowClientUs(): number {
    return Math.round(performance.now() * 1000);
  }

  /**
   * Returns NT4 server-synchronized timestamp in microseconds.
   * Before RTT time-sync completes, returns `0` (NT4 server-now) WITHOUT latching
   * wall-clock `Date.now()*1000` into `lastSentTimestampUs`!
   */
  public getServerTimestampUs(): number {
    if (!this.hasTimeSync) {
      return 0;
    }
    const raw = Math.max(1, Math.round(this.nowClientUs() + this.serverTimeOffsetUs));
    const monotonic = raw <= this.lastSentTimestampUs ? this.lastSentTimestampUs + 1 : raw;
    this.lastSentTimestampUs = monotonic;
    return monotonic;
  }

  private sendTimestampSync(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const frame = encodeNt4BinaryFrame({
      topicId: -1,
      timestampUs: 0,
      typeCode: NT4_TYPE_CODE.int,
      value: this.nowClientUs(),
    });
    this.safeSend(this.ws, frame);
  }

  public handleTextFrame(text: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    if (!Array.isArray(parsed)) return;

    for (const msg of parsed as Nt4ControlMessage[]) {
      if (!msg || typeof msg !== 'object') continue;
      if (msg.method === 'announce' && msg.params) {
        const name = String(msg.params.name ?? '');
        const id = Number(msg.params.id);
        if (name && Number.isFinite(id)) {
          this.topicIdToName.set(id, name);
        }
      } else if (msg.method === 'unannounce' && msg.params) {
        const id = Number(msg.params.id);
        if (Number.isFinite(id)) {
          const prevName = this.topicIdToName.get(id);
          if (prevName) {
            this.topicValues.delete(prevName);
          }
          this.topicIdToName.delete(id);
        }
      }
    }
  }

  public handleBinaryFrame(bytes: Uint8Array): void {
    let frames: Nt4BinaryFrame[];
    try {
      frames = decodeNt4BinaryFrames(bytes);
    } catch {
      return;
    }

    const nowMs = performance.now();
    let sawRobotTick = false;

    for (const frame of frames) {
      if (frame.topicId === -1) {
        // RTT timestamp sync reply: [ -1, serverTimeUs, 2, clientTimeUs ]
        const sentClientUs = Number(frame.value);
        if (Number.isFinite(sentClientUs) && Number.isFinite(frame.timestampUs)) {
          const nowUs = this.nowClientUs();
          const rttUs = Math.max(0, nowUs - sentClientUs);
          this.serverTimeOffsetUs = frame.timestampUs - nowUs + rttUs / 2;
          this.hasTimeSync = true;
        }
        continue;
      }

      const name = this.topicIdToName.get(frame.topicId);
      if (!name) continue;
      this.topicValues.set(name, frame.value);

      if (name === '/sim/robot/heartbeat' || name === '/sim/robot/x') {
        this.receivedLivePose = true;
        this.lastPoseRxMs = nowMs;
      }
      if (name === '/sim/robot/heartbeat') {
        sawRobotTick = true;
      }
    }

    // Fallback: if server sends /sim/robot/x without heartbeat in the same packet
    if (!sawRobotTick) {
      for (const frame of frames) {
        const name = this.topicIdToName.get(frame.topicId);
        if (name === '/sim/robot/x') {
          sawRobotTick = true;
          break;
        }
      }
    }

    if (sawRobotTick) {
      this.telemetryTimestampsMs.push(nowMs);
      if (this.telemetryTimestampsMs.length > MAX_TELEMETRY_TIMESTAMPS) {
        this.telemetryTimestampsMs.splice(0, this.telemetryTimestampsMs.length - MAX_TELEMETRY_TIMESTAMPS);
      }
    }
  }

  public getNumber(topic: string, fallback = 0): number {
    const val = this.topicValues.get(topic);
    return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  }

  public getBoolean(topic: string, fallback = false): boolean {
    const val = this.topicValues.get(topic);
    return typeof val === 'boolean' ? val : fallback;
  }

  public getString(topic: string, fallback = ''): string {
    const val = this.topicValues.get(topic);
    return typeof val === 'string' ? val : fallback;
  }

  public readTelemetry(fallback: RobotTelemetry): RobotTelemetry {
    const modeStr = this.getString('/sim/robot/mode', fallback.mode);
    const mode: SimMode =
      modeStr === 'visual' ? 'visual' : modeStr === 'physics' ? 'physics' : fallback.mode;

    return {
      x: this.getNumber('/sim/robot/x', fallback.x),
      y: this.getNumber('/sim/robot/y', fallback.y),
      headingDeg: this.getNumber('/sim/robot/heading', fallback.headingDeg),
      vx: this.getNumber('/sim/robot/vx', fallback.vx),
      vy: this.getNumber('/sim/robot/vy', fallback.vy),
      omegaDegPerSec: this.getNumber('/sim/robot/omega', fallback.omegaDegPerSec),
      fieldRelative: this.getBoolean('/sim/robot/fieldRelative', fallback.fieldRelative),
      mode,
      heartbeat: this.getNumber('/sim/robot/heartbeat', fallback.heartbeat),
      modules: [
        {
          angleDeg: this.getNumber('/sim/modules/0/angle', fallback.modules[0].angleDeg),
          speedMps: this.getNumber('/sim/modules/0/speed', fallback.modules[0].speedMps),
        },
        {
          angleDeg: this.getNumber('/sim/modules/1/angle', fallback.modules[1].angleDeg),
          speedMps: this.getNumber('/sim/modules/1/speed', fallback.modules[1].speedMps),
        },
        {
          angleDeg: this.getNumber('/sim/modules/2/angle', fallback.modules[2].angleDeg),
          speedMps: this.getNumber('/sim/modules/2/speed', fallback.modules[2].speedMps),
        },
        {
          angleDeg: this.getNumber('/sim/modules/3/angle', fallback.modules[3].angleDeg),
          speedMps: this.getNumber('/sim/modules/3/speed', fallback.modules[3].speedMps),
        },
      ],
    };
  }

  public readMatchState(fallback: MatchStateSnapshot): MatchStateSnapshot {
    const rawPhase = this.getString('/sim/match/phase', fallback.phase);
    const phase: MatchPhase =
      rawPhase === 'AUTON' || rawPhase === 'TELEOP' || rawPhase === 'FINISHED' || rawPhase === 'STANDBY'
        ? rawPhase
        : fallback.phase;

    const rawDrive = this.getString('/sim/robot/driveMode', fallback.driveMode);
    const driveMode: DriveMode =
      rawDrive === 'swerve-field' ||
      rawDrive === 'swerve-robot' ||
      rawDrive === 'arcade' ||
      rawDrive === 'tank'
        ? rawDrive
        : fallback.driveMode;

    const rawProfile = this.getString('/sim/robot/speedProfile', fallback.speedProfile);
    const speedProfile: SpeedProfile =
      rawProfile === 'rookie' || rawProfile === 'standard' || rawProfile === 'turbo'
        ? rawProfile
        : fallback.speedProfile;

    const rawAuton = this.getString('/sim/match/autonSelected', fallback.autonSelected);
    const autonSelected: AutonId =
      rawAuton === 'mobility' ||
      rawAuton === 'one-piece-score' ||
      rawAuton === 'two-piece-center' ||
      rawAuton === 'amp-side-auto'
        ? rawAuton
        : fallback.autonSelected;

    return {
      phase,
      timeRemaining: this.getNumber('/sim/match/timeRemaining', fallback.timeRemaining),
      autonSelected,
      autonStep: this.getString('/sim/match/autonStep', fallback.autonStep),
      driveMode,
      speedProfile,
      hasGamePiece: this.getBoolean('/sim/scoring/hasGamePiece', fallback.hasGamePiece),
      totalScore: this.getNumber('/sim/scoring/totalScore', fallback.totalScore),
      autoScore: this.getNumber('/sim/scoring/autoScore', fallback.autoScore),
      teleopScore: this.getNumber('/sim/scoring/teleopScore', fallback.teleopScore),
      speakerCount: this.getNumber('/sim/scoring/speakerCount', fallback.speakerCount),
      ampCount: this.getNumber('/sim/scoring/ampCount', fallback.ampCount),
      leaveBonus: this.getBoolean('/sim/scoring/leaveBonus', fallback.leaveBonus),
      lastEvent: this.getString('/sim/scoring/lastEvent', fallback.lastEvent),
      lastEventSeq: this.getNumber('/sim/scoring/lastEventSeq', fallback.lastEventSeq),
    };
  }

  public getRegisteredPublisherNames(): string[] {
    return Array.from(this.publishers.keys());
  }

  private publishValue(topicName: string, value: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const pub = this.publishers.get(topicName);
    if (!pub) return;
    const frame = encodeNt4BinaryFrame({
      topicId: pub.pubuid,
      timestampUs: this.getServerTimestampUs(),
      typeCode: pub.typeCode,
      value,
    });
    this.safeSend(this.ws, frame);
  }

  public publishDriveCommand(cmd: DriveCommand): void {
    this.publishValue('/sim/input/vx', cmd.vx);
    this.publishValue('/sim/input/vy', cmd.vy);
    this.publishValue('/sim/input/omega', cmd.omega);
    this.publishValue('/sim/input/fieldRelative', cmd.fieldRelative);
    this.publishValue('/sim/input/throttle', cmd.throttle ?? 0);
    this.publishValue('/sim/input/turn', cmd.turn ?? 0);
    this.publishValue('/sim/input/leftTrack', cmd.leftTrack ?? 0);
    this.publishValue('/sim/input/rightTrack', cmd.rightTrack ?? 0);
  }

  public publishMode(mode: SimMode): void {
    this.publishValue('/sim/control/mode', mode);
  }

  public publishDriveMode(mode: DriveMode): void {
    this.publishValue('/sim/control/driveMode', mode);
  }

  public publishSpeedProfile(profile: SpeedProfile): void {
    this.publishValue('/sim/control/speedProfile', profile);
  }

  public publishAutonSelected(id: AutonId): void {
    this.publishValue('/sim/auton/selected', id);
  }

  public nextResetCounter(): number {
    const serverCounter = this.getNumber('/sim/control/reset', 0);
    this.resetCounter = Math.max(this.resetCounter + 1, serverCounter + 1, Date.now());
    return this.resetCounter;
  }

  public nextMatchCommandSeq(): number {
    const serverSeq = this.getNumber('/sim/match/commandSeq', 0);
    this.matchCommandSeq = Math.max(this.matchCommandSeq + 1, serverSeq + 1, Date.now());
    return this.matchCommandSeq;
  }

  public nextScoringCommandSeq(): number {
    const serverSeq = this.getNumber('/sim/scoring/commandSeq', 0);
    this.scoringCommandSeq = Math.max(this.scoringCommandSeq + 1, serverSeq + 1, Date.now());
    return this.scoringCommandSeq;
  }

  public publishReset(x: number, y: number, headingDeg: number): void {
    const counter = this.nextResetCounter();
    this.publishValue('/sim/control/resetX', x);
    this.publishValue('/sim/control/resetY', y);
    this.publishValue('/sim/control/resetHeading', headingDeg);
    this.publishValue('/sim/control/reset', counter);
  }

  public publishMatchCommand(command: MatchCommand): void {
    const seq = this.nextMatchCommandSeq();
    this.publishValue('/sim/match/command', command);
    this.publishValue('/sim/match/commandSeq', seq);
  }

  public publishScoringCommand(command: ScoringCommand): void {
    const seq = this.nextScoringCommandSeq();
    this.publishValue('/sim/scoring/command', command);
    this.publishValue('/sim/scoring/commandSeq', seq);
  }
}
