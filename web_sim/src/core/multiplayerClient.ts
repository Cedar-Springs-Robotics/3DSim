import type { ScoringTargetId } from './localMatchEngine';
import { buildMultiplayerWsUrl } from './serverConfig';
import type {
  AllianceColor,
  DriveMode,
  ModuleTelemetry,
  MultiplayerClientStateSnapshot,
  MultiplayerRoomSnapshot,
  MultiplayerRoomSummary,
  MultiplayerSeatRole,
} from './types';

export type PreferredSide = 'auto' | 'blue' | 'red' | 'spectator';

export interface MultiplayerShotFx {
  playerId: string;
  playerName: string;
  alliance: AllianceColor;
  fromX: number;
  fromY: number;
  target: ScoringTargetId;
  points: number;
}

export interface MultiplayerCallbacks {
  onConnectionChange?: (connected: boolean, reason?: string, closeCode?: number) => void;
  onRoomList?: (rooms: MultiplayerRoomSummary[]) => void;
  onRoomState?: (snapshot: MultiplayerRoomSnapshot, yourId: string) => void;
  onRoomLeft?: (reason?: string) => void;
  onTeleport?: (x: number, y: number, headingDeg: number, hasGamePiece: boolean) => void;
  onShotFx?: (shot: MultiplayerShotFx) => void;
  onToast?: (message: string, level?: 'info' | 'success' | 'warn' | 'error') => void;
  onError?: (code: string, message: string) => void;
}

export function createEmptyMultiplayerState(): MultiplayerClientStateSnapshot {
  return {
    connected: false,
    inRoom: false,
    roomCode: null,
    roomName: null,
    yourId: null,
    yourRole: null,
    yourSlot: null,
    isHost: false,
    maxPerSide: 3,
    blueCount: 0,
    redCount: 0,
    spectatorCount: 0,
    players: [],
    match: null,
  };
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private connected = false;
  private yourId: string | null = null;
  private latestSnapshot: MultiplayerRoomSnapshot | null = null;
  private latestRooms: MultiplayerRoomSummary[] = [];
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private callbacks: MultiplayerCallbacks;

  constructor(callbacks: MultiplayerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public getYourId(): string | null {
    return this.yourId;
  }

  public getLatestRoomList(): MultiplayerRoomSummary[] {
    return this.latestRooms;
  }

  public getLatestSnapshot(): MultiplayerRoomSnapshot | null {
    return this.latestSnapshot;
  }

  public getClientState(): MultiplayerClientStateSnapshot {
    const snap = this.latestSnapshot;
    if (!snap) {
      return {
        ...createEmptyMultiplayerState(),
        connected: this.connected,
        yourId: this.yourId,
      };
    }

    let blueCount = 0;
    let redCount = 0;
    let spectatorCount = 0;
    for (const p of snap.players) {
      if (p.role === 'blue') blueCount += 1;
      else if (p.role === 'red') redCount += 1;
      else spectatorCount += 1;
    }
    const me = this.yourId ? snap.players.find((p) => p.id === this.yourId) : undefined;

    return {
      connected: this.connected,
      inRoom: true,
      roomCode: snap.code,
      roomName: snap.name,
      yourId: this.yourId,
      yourRole: me?.role ?? null,
      yourSlot: me?.slot ?? null,
      isHost: Boolean(me?.isHost),
      maxPerSide: snap.maxPerSide,
      blueCount,
      redCount,
      spectatorCount,
      players: snap.players,
      match: snap.match,
    };
  }

  public connect(httpBaseUrl: string, token?: string | null, guestName?: string): Promise<void> {
    this.disconnect();
    const wsUrl = buildMultiplayerWsUrl(httpBaseUrl, token, guestName);

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let socket: WebSocket;
      try {
        socket = new WebSocket(wsUrl);
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      this.ws = socket;

      socket.onopen = () => {
        if (this.ws !== socket) return;
        this.connected = true;
        this.pingTimer = setInterval(() => {
          this.send({ type: 'ping', clientTimeMs: Date.now() });
        }, 20_000);
        this.callbacks.onConnectionChange?.(true);
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      socket.onmessage = (event) => {
        if (this.ws !== socket || typeof event.data !== 'string') return;
        this.handleMessage(event.data);
      };

      socket.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error('Could not connect to multiplayer server.'));
        }
      };

      socket.onclose = (ev) => {
        if (this.ws !== socket) return;
        this.ws = null;
        this.clearPingTimer();
        const wasConnected = this.connected;
        this.connected = false;
        this.latestSnapshot = null;
        this.yourId = null;
        if (!settled) {
          settled = true;
          reject(new Error(ev.reason || `Multiplayer connection closed (${ev.code})`));
        } else if (wasConnected) {
          this.callbacks.onConnectionChange?.(
            false,
            ev.reason || 'Disconnected from multiplayer server',
            ev.code,
          );
        }
      };
    });
  }

  public disconnect(): void {
    this.clearPingTimer();
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      old.onopen = null;
      old.onmessage = null;
      old.onerror = null;
      old.onclose = null;
      try {
        old.close(1000, 'Client disconnect');
      } catch {
        // ignore close error
      }
    }
    const wasConnected = this.connected;
    this.connected = false;
    this.latestSnapshot = null;
    this.yourId = null;
    if (wasConnected) {
      this.callbacks.onConnectionChange?.(false);
    }
  }

  private clearPingTimer(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private send(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  private handleMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = msg.type;
    if (type === 'welcome' && typeof msg.clientId === 'string') {
      this.yourId = msg.clientId;
      return;
    }
    if (type === 'room_list' && Array.isArray(msg.rooms)) {
      this.latestRooms = msg.rooms as MultiplayerRoomSummary[];
      this.callbacks.onRoomList?.(this.latestRooms);
      return;
    }
    if (type === 'room_joined' && typeof msg.yourId === 'string' && msg.snapshot) {
      this.yourId = msg.yourId;
      this.latestSnapshot = msg.snapshot as MultiplayerRoomSnapshot;
      this.callbacks.onRoomState?.(this.latestSnapshot, this.yourId);
      return;
    }
    if (type === 'room_state' && msg.snapshot) {
      this.latestSnapshot = msg.snapshot as MultiplayerRoomSnapshot;
      if (this.yourId) {
        this.callbacks.onRoomState?.(this.latestSnapshot, this.yourId);
      }
      return;
    }
    if (type === 'room_left') {
      this.latestSnapshot = null;
      this.callbacks.onRoomLeft?.(typeof msg.reason === 'string' ? msg.reason : undefined);
      return;
    }
    if (type === 'teleport') {
      this.callbacks.onTeleport?.(
        Number(msg.x ?? 2.0),
        Number(msg.y ?? 4.115),
        Number(msg.headingDeg ?? 0),
        Boolean(msg.hasGamePiece),
      );
      return;
    }
    if (type === 'shot_fx' && msg.shot) {
      this.callbacks.onShotFx?.(msg.shot as MultiplayerShotFx);
      return;
    }
    if (type === 'toast' && typeof msg.message === 'string') {
      this.callbacks.onToast?.(
        msg.message,
        msg.level as 'info' | 'success' | 'warn' | 'error' | undefined,
      );
      return;
    }
    if (type === 'error' && typeof msg.message === 'string') {
      this.callbacks.onError?.(String(msg.code || 'ERROR'), msg.message);
    }
  }

  public requestRoomList(): void {
    this.send({ type: 'list_rooms' });
  }

  public createRoom(name?: string, preferredSide: PreferredSide = 'blue'): void {
    this.send({ type: 'create_room', name, preferredSide });
  }

  public joinRoom(code: string, preferredSide: PreferredSide = 'auto'): void {
    this.send({ type: 'join_room', code, preferredSide });
  }

  public switchSide(side: MultiplayerSeatRole): void {
    this.send({ type: 'switch_side', side });
  }

  public leaveRoom(): void {
    this.send({ type: 'leave_room' });
  }

  public sendPose(payload: {
    x: number;
    y: number;
    headingDeg: number;
    vx: number;
    vy: number;
    omegaDegPerSec: number;
    driveMode: DriveMode;
    modules: readonly ModuleTelemetry[];
  }): void {
    this.send({ type: 'pose', ...payload });
  }

  public sendPieceSync(pieces: Array<{ id: string; x: number; y: number; yawRad?: number }>): void {
    if (pieces.length === 0) return;
    this.send({ type: 'piece_sync', pieces });
  }

  public sendIntake(): void {
    this.send({ type: 'intake' });
  }

  public sendShootSpeaker(): void {
    this.send({ type: 'shoot_speaker' });
  }

  public sendScoreAmp(): void {
    this.send({ type: 'score_amp' });
  }

  public sendPreload(): void {
    this.send({ type: 'preload' });
  }

  public sendMatchCommand(command: 'start-match' | 'start-teleop' | 'reset'): void {
    this.send({ type: 'match_command', command });
  }
}
