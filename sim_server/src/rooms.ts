import crypto from 'node:crypto';
import type {
  AllianceColor,
  AllianceScoreSummary,
  DriveMode,
  MatchPhase,
  ModuleState,
  MultiplayerMatchState,
  MultiplayerPieceState,
  MultiplayerPlayerState,
  PreferredSide,
  RoomSnapshot,
  RoomSummary,
  ScoringTargetId,
  SeatRole,
  ShotFxEvent,
} from './types.js';

export const MAX_BOTS_PER_ALLIANCE = 3;
export const FIELD_LENGTH_M = 16.46;
export const FIELD_WIDTH_M = 8.23;
export const ROBOT_BUMPER_HALF_M = 0.43;

export const BLUE_SPEAKER_WPI = { x: 0.3, y: 4.115 } as const;
export const RED_SPEAKER_WPI = { x: 16.16, y: 4.115 } as const;
export const BLUE_AMP_WPI = { x: 2.4, y: 8.23 } as const;
export const RED_AMP_WPI = { x: 14.06, y: 8.23 } as const;

export const SPEAKER_SCORE_RANGE_M = 4.2;
export const AMP_SCORE_RANGE_M = 2.0;
export const INTAKE_RANGE_M = 1.55; // 1.2m + network latency slack
export const AUTO_LEAVE_X_M = 3.3;
export const RED_AUTO_LEAVE_X_M = 13.16;
export const AUTON_DURATION_SEC = 15.0;
export const TELEOP_DURATION_SEC = 120.0;
export const NOTE_RESPAWN_SEC = 12.0;

export const SLOT_SPAWN_POSES: Record<
  AllianceColor,
  Record<1 | 2 | 3, { x: number; y: number; headingDeg: number }>
> = {
  blue: {
    1: { x: 1.65, y: 6.2, headingDeg: 0 },
    2: { x: 1.65, y: 4.115, headingDeg: 0 },
    3: { x: 1.65, y: 2.03, headingDeg: 0 },
  },
  red: {
    1: { x: 14.81, y: 6.2, headingDeg: 180 },
    2: { x: 14.81, y: 4.115, headingDeg: 180 },
    3: { x: 14.81, y: 2.03, headingDeg: 180 },
  },
};

export const INITIAL_GAME_PIECES: ReadonlyArray<{
  id: string;
  kind: 'note' | 'cube';
  x: number;
  y: number;
}> = [
  { id: 'note-start-center', kind: 'note', x: 3.65, y: 4.115 },
  { id: 'note-start-left', kind: 'note', x: 4.25, y: 4.78 },
  { id: 'note-start-right', kind: 'note', x: 4.25, y: 3.45 },
  { id: 'note-mid-1', kind: 'note', x: 8.23, y: 1.25 },
  { id: 'cube-mid-2', kind: 'cube', x: 8.23, y: 2.68 },
  { id: 'note-mid-3', kind: 'note', x: 8.23, y: 4.115 },
  { id: 'cube-mid-4', kind: 'cube', x: 8.23, y: 5.55 },
  { id: 'note-mid-5', kind: 'note', x: 8.23, y: 6.98 },
  { id: 'note-red-1', kind: 'note', x: 12.6, y: 3.15 },
  { id: 'note-red-2', kind: 'note', x: 12.6, y: 5.08 },
];

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function defaultModules(): [ModuleState, ModuleState, ModuleState, ModuleState] {
  return [
    { angleDeg: 0, speedMps: 0 },
    { angleDeg: 0, speedMps: 0 },
    { angleDeg: 0, speedMps: 0 },
    { angleDeg: 0, speedMps: 0 },
  ];
}

function emptyAllianceScore(): AllianceScoreSummary {
  return {
    total: 0,
    auto: 0,
    teleop: 0,
    speakerCount: 0,
    ampCount: 0,
    leaveCount: 0,
  };
}

function createInitialPieces(): Map<string, MultiplayerPieceState> {
  const map = new Map<string, MultiplayerPieceState>();
  for (const p of INITIAL_GAME_PIECES) {
    map.set(p.id, {
      id: p.id,
      kind: p.kind,
      x: p.x,
      y: p.y,
      yawRad: 0,
      active: true,
      respawnRemainingSec: 0,
    });
  }
  return map;
}

export class RoomError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface InternalPlayer extends MultiplayerPlayerState {
  leaveAwarded: boolean;
}

interface InternalRoom {
  code: string;
  name: string;
  createdAt: string;
  players: Map<string, InternalPlayer>;
  pieces: Map<string, MultiplayerPieceState>;
  match: MultiplayerMatchState;
}

export interface RoomActionOutcome {
  roomCode: string;
  snapshot: RoomSnapshot;
  leftPreviousRoom?: { roomCode: string; snapshot: RoomSnapshot | null };
  teleports?: Array<{ playerId: string; x: number; y: number; headingDeg: number; hasGamePiece: boolean }>;
  shotFx?: ShotFxEvent;
  toast?: { message: string; level?: 'info' | 'success' | 'warn' | 'error' };
}

export interface PlayerIdentity {
  id: string;
  username: string;
  displayName: string;
}

export class RoomManager {
  private rooms = new Map<string, InternalRoom>();
  private playerToRoom = new Map<string, string>();

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 40; attempt++) {
      let code = '';
      const bytes = crypto.randomBytes(6);
      for (let i = 0; i < 6; i++) {
        code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
      }
      if (!this.rooms.has(code)) return code;
    }
    return crypto.randomBytes(4).toString('hex').toUpperCase();
  }

  public getRoomCodeForPlayer(playerId: string): string | null {
    return this.playerToRoom.get(playerId) ?? null;
  }

  public listRooms(): RoomSummary[] {
    const out: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      let blueCount = 0;
      let redCount = 0;
      let spectatorCount = 0;
      let hostName = '—';
      for (const p of room.players.values()) {
        if (p.role === 'blue') blueCount += 1;
        else if (p.role === 'red') redCount += 1;
        else spectatorCount += 1;
        if (p.isHost) hostName = p.displayName;
      }
      out.push({
        code: room.code,
        name: room.name,
        blueCount,
        redCount,
        spectatorCount,
        maxPerSide: MAX_BOTS_PER_ALLIANCE,
        phase: room.match.phase,
        hostName,
        createdAt: room.createdAt,
      });
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public getSnapshot(code: string): RoomSnapshot | null {
    const room = this.rooms.get(code.toUpperCase());
    if (!room) return null;
    return this.buildSnapshot(room);
  }

  public getPlayerIdsInRoom(code: string): string[] {
    const room = this.rooms.get(code.toUpperCase());
    if (!room) return [];
    return Array.from(room.players.keys());
  }

  private buildSnapshot(room: InternalRoom): RoomSnapshot {
    const players: MultiplayerPlayerState[] = Array.from(room.players.values()).map((p) => ({
      id: p.id,
      username: p.username,
      displayName: p.displayName,
      role: p.role,
      slot: p.slot,
      isHost: p.isHost,
      x: p.x,
      y: p.y,
      headingDeg: p.headingDeg,
      vx: p.vx,
      vy: p.vy,
      omegaDegPerSec: p.omegaDegPerSec,
      hasGamePiece: p.hasGamePiece,
      driveMode: p.driveMode,
      modules: [
        { ...p.modules[0] },
        { ...p.modules[1] },
        { ...p.modules[2] },
        { ...p.modules[3] },
      ],
    }));

    const pieces: MultiplayerPieceState[] = Array.from(room.pieces.values()).map((piece) => ({
      ...piece,
    }));

    return {
      code: room.code,
      name: room.name,
      maxPerSide: MAX_BOTS_PER_ALLIANCE,
      players,
      pieces,
      match: {
        phase: room.match.phase,
        timeRemaining: room.match.timeRemaining,
        blue: { ...room.match.blue },
        red: { ...room.match.red },
        lastEvent: room.match.lastEvent,
        lastEventSeq: room.match.lastEventSeq,
      },
      serverTimeMs: Date.now(),
    };
  }

  private findFreeSlot(room: InternalRoom, alliance: AllianceColor, ignorePlayerId?: string): 1 | 2 | 3 | null {
    const used = new Set<number>();
    for (const p of room.players.values()) {
      if (p.id === ignorePlayerId) continue;
      if (p.role === alliance && p.slot !== null) {
        used.add(p.slot);
      }
    }
    for (const slot of [1, 2, 3] as const) {
      if (!used.has(slot)) return slot;
    }
    return null;
  }

  private countAlliance(room: InternalRoom, alliance: AllianceColor, ignorePlayerId?: string): number {
    let n = 0;
    for (const p of room.players.values()) {
      if (p.id === ignorePlayerId) continue;
      if (p.role === alliance) n += 1;
    }
    return n;
  }

  private assignSeat(
    room: InternalRoom,
    preferredSide: PreferredSide,
    ignorePlayerId?: string,
  ): { role: SeatRole; slot: 1 | 2 | 3 | null } {
    if (preferredSide === 'spectator') {
      return { role: 'spectator', slot: null };
    }
    if (preferredSide === 'blue' || preferredSide === 'red') {
      const slot = this.findFreeSlot(room, preferredSide, ignorePlayerId);
      if (slot === null) {
        const label = preferredSide === 'blue' ? 'Blue' : 'Red';
        throw new RoomError(
          'ALLIANCE_FULL',
          `${label} alliance is full (${MAX_BOTS_PER_ALLIANCE}/${MAX_BOTS_PER_ALLIANCE} bots). Choose the other alliance or Spectate.`,
        );
      }
      return { role: preferredSide, slot };
    }

    // Auto: balance sides while strictly capping at MAX_BOTS_PER_ALLIANCE per side
    const blueCount = this.countAlliance(room, 'blue', ignorePlayerId);
    const redCount = this.countAlliance(room, 'red', ignorePlayerId);
    const order: AllianceColor[] = blueCount <= redCount ? ['blue', 'red'] : ['red', 'blue'];
    for (const side of order) {
      const slot = this.findFreeSlot(room, side, ignorePlayerId);
      if (slot !== null) return { role: side, slot };
    }
    // Both sides full (3v3 = 6 bots) -> seat as spectator
    return { role: 'spectator', slot: null };
  }

  private emitRoomEvent(room: InternalRoom, message: string): void {
    room.match.lastEvent = message;
    room.match.lastEventSeq += 1;
  }

  public createRoom(
    player: PlayerIdentity,
    rawName?: string,
    preferredSide: PreferredSide = 'blue',
  ): RoomActionOutcome {
    const normalizedSide: PreferredSide =
      preferredSide === 'blue' ||
      preferredSide === 'red' ||
      preferredSide === 'spectator' ||
      preferredSide === 'auto'
        ? preferredSide
        : 'blue';

    // Leave any existing room first
    const leftPreviousRoom = this.leaveRoom(player.id) ?? undefined;

    const code = this.generateRoomCode();
    const cleanedName =
      typeof rawName === 'string' && rawName.trim().length > 0
        ? rawName.trim().slice(0, 40)
        : `${player.displayName}'s Arena`;

    const room: InternalRoom = {
      code,
      name: cleanedName,
      createdAt: new Date().toISOString(),
      players: new Map(),
      pieces: createInitialPieces(),
      match: {
        phase: 'STANDBY',
        timeRemaining: 0,
        blue: emptyAllianceScore(),
        red: emptyAllianceScore(),
        lastEvent: '',
        lastEventSeq: 0,
      },
    };
    this.rooms.set(code, room);

    const seat = this.assignSeat(room, normalizedSide);
    const spawn =
      seat.role === 'blue' || seat.role === 'red'
        ? SLOT_SPAWN_POSES[seat.role][seat.slot!]
        : { x: FIELD_LENGTH_M / 2, y: FIELD_WIDTH_M / 2, headingDeg: 0 };

    const record: InternalPlayer = {
      id: player.id,
      username: player.username,
      displayName: player.displayName,
      role: seat.role,
      slot: seat.slot,
      isHost: true,
      x: spawn.x,
      y: spawn.y,
      headingDeg: spawn.headingDeg,
      vx: 0,
      vy: 0,
      omegaDegPerSec: 0,
      hasGamePiece: false,
      driveMode: 'swerve-robot',
      modules: defaultModules(),
      leaveAwarded: false,
    };

    room.players.set(player.id, record);
    this.playerToRoom.set(player.id, code);
    this.emitRoomEvent(room, `${player.displayName} created room ${code}`);

    return {
      roomCode: code,
      snapshot: this.buildSnapshot(room),
      leftPreviousRoom,
      teleports: [
        {
          playerId: player.id,
          x: spawn.x,
          y: spawn.y,
          headingDeg: spawn.headingDeg,
          hasGamePiece: false,
        },
      ],
      toast: { message: `Created room ${code}`, level: 'success' },
    };
  }

  public joinRoom(
    player: PlayerIdentity,
    rawCode: string,
    preferredSide: PreferredSide = 'auto',
  ): RoomActionOutcome {
    const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
    const room = this.rooms.get(code);
    if (!room) {
      throw new RoomError('ROOM_NOT_FOUND', `Room "${code || '?'}" does not exist.`);
    }

    // If already in this room, just return snapshot
    const existing = room.players.get(player.id);
    if (existing) {
      return {
        roomCode: code,
        snapshot: this.buildSnapshot(room),
      };
    }

    const normalizedSide: PreferredSide =
      preferredSide === 'blue' ||
      preferredSide === 'red' ||
      preferredSide === 'spectator' ||
      preferredSide === 'auto'
        ? preferredSide
        : 'auto';

    // Validate seat availability BEFORE leaving any prior room so a rejected join
    // (e.g. ALLIANCE_FULL) never evicts the player from their current room!
    const seat = this.assignSeat(room, normalizedSide);

    const leftPreviousRoom = this.leaveRoom(player.id) ?? undefined;
    const spawn =
      seat.role === 'blue' || seat.role === 'red'
        ? SLOT_SPAWN_POSES[seat.role][seat.slot!]
        : { x: FIELD_LENGTH_M / 2, y: FIELD_WIDTH_M / 2, headingDeg: 0 };

    const record: InternalPlayer = {
      id: player.id,
      username: player.username,
      displayName: player.displayName,
      role: seat.role,
      slot: seat.slot,
      isHost: room.players.size === 0,
      x: spawn.x,
      y: spawn.y,
      headingDeg: spawn.headingDeg,
      vx: 0,
      vy: 0,
      omegaDegPerSec: 0,
      hasGamePiece: false,
      driveMode: 'swerve-robot',
      modules: defaultModules(),
      leaveAwarded: false,
    };

    room.players.set(player.id, record);
    this.playerToRoom.set(player.id, code);

    const roleTag =
      seat.role === 'blue'
        ? `Blue B${seat.slot}`
        : seat.role === 'red'
          ? `Red R${seat.slot}`
          : 'Spectator';
    this.emitRoomEvent(room, `${player.displayName} joined (${roleTag})`);

    return {
      roomCode: code,
      snapshot: this.buildSnapshot(room),
      leftPreviousRoom,
      teleports: [
        {
          playerId: player.id,
          x: spawn.x,
          y: spawn.y,
          headingDeg: spawn.headingDeg,
          hasGamePiece: false,
        },
      ],
      toast: { message: `${player.displayName} joined as ${roleTag}`, level: 'info' },
    };
  }

  public switchSide(playerId: string, side: SeatRole): RoomActionOutcome {
    if (side !== 'blue' && side !== 'red' && side !== 'spectator') {
      throw new RoomError('INVALID_SIDE', 'Alliance side must be blue, red, or spectator.');
    }
    const code = this.playerToRoom.get(playerId);
    if (!code) {
      throw new RoomError('NOT_IN_ROOM', 'Join a multiplayer room first.');
    }
    const room = this.rooms.get(code);
    if (!room) {
      throw new RoomError('ROOM_NOT_FOUND', 'Room no longer exists.');
    }
    const player = room.players.get(playerId);
    if (!player) {
      throw new RoomError('NOT_IN_ROOM', 'Player is not in this room.');
    }
    if (player.role === side) {
      return { roomCode: code, snapshot: this.buildSnapshot(room) };
    }

    const seat = this.assignSeat(room, side, playerId);
    player.role = seat.role;
    player.slot = seat.slot;
    player.hasGamePiece = false;
    player.leaveAwarded = false;

    const spawn =
      seat.role === 'blue' || seat.role === 'red'
        ? SLOT_SPAWN_POSES[seat.role][seat.slot!]
        : { x: FIELD_LENGTH_M / 2, y: FIELD_WIDTH_M / 2, headingDeg: 0 };

    player.x = spawn.x;
    player.y = spawn.y;
    player.headingDeg = spawn.headingDeg;
    player.vx = 0;
    player.vy = 0;
    player.omegaDegPerSec = 0;

    const roleTag =
      seat.role === 'blue'
        ? `Blue B${seat.slot}`
        : seat.role === 'red'
          ? `Red R${seat.slot}`
          : 'Spectator';
    this.emitRoomEvent(room, `${player.displayName} switched to ${roleTag}`);

    return {
      roomCode: code,
      snapshot: this.buildSnapshot(room),
      teleports: [
        {
          playerId,
          x: spawn.x,
          y: spawn.y,
          headingDeg: spawn.headingDeg,
          hasGamePiece: false,
        },
      ],
      toast: { message: `${player.displayName} → ${roleTag}`, level: 'info' },
    };
  }

  public leaveRoom(playerId: string): { roomCode: string; snapshot: RoomSnapshot | null } | null {
    const code = this.playerToRoom.get(playerId);
    if (!code) return null;
    this.playerToRoom.delete(playerId);

    const room = this.rooms.get(code);
    if (!room) return { roomCode: code, snapshot: null };

    const leaving = room.players.get(playerId);
    room.players.delete(playerId);

    if (room.players.size === 0) {
      this.rooms.delete(code);
      return { roomCode: code, snapshot: null };
    }

    // Reassign host if host left
    if (leaving?.isHost) {
      const nextHost = room.players.values().next().value;
      if (nextHost) {
        nextHost.isHost = true;
      }
    }
    if (leaving) {
      this.emitRoomEvent(room, `${leaving.displayName} left the room`);
    }

    return { roomCode: code, snapshot: this.buildSnapshot(room) };
  }

  public closeRoom(rawCode: string): { code: string; removedPlayerIds: string[] } | null {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) return null;
    const removedPlayerIds = Array.from(room.players.keys());
    for (const pid of removedPlayerIds) {
      this.playerToRoom.delete(pid);
    }
    this.rooms.delete(code);
    return { code, removedPlayerIds };
  }

  public updatePose(
    playerId: string,
    payload: {
      x: number;
      y: number;
      headingDeg: number;
      vx: number;
      vy: number;
      omegaDegPerSec: number;
      driveMode?: DriveMode;
      modules?: ModuleState[];
    },
  ): void {
    const code = this.playerToRoom.get(playerId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room) return;
    const player = room.players.get(playerId);
    if (!player || player.role === 'spectator') return;

    if (Number.isFinite(payload.x)) {
      player.x = clamp(payload.x, ROBOT_BUMPER_HALF_M, FIELD_LENGTH_M - ROBOT_BUMPER_HALF_M);
    }
    if (Number.isFinite(payload.y)) {
      player.y = clamp(payload.y, ROBOT_BUMPER_HALF_M, FIELD_WIDTH_M - ROBOT_BUMPER_HALF_M);
    }
    if (Number.isFinite(payload.headingDeg)) {
      player.headingDeg = payload.headingDeg;
    }
    if (Number.isFinite(payload.vx)) {
      player.vx = clamp(payload.vx, -8, 8);
    }
    if (Number.isFinite(payload.vy)) {
      player.vy = clamp(payload.vy, -8, 8);
    }
    if (Number.isFinite(payload.omegaDegPerSec)) {
      player.omegaDegPerSec = clamp(payload.omegaDegPerSec, -540, 540);
    }
    if (
      payload.driveMode === 'swerve-field' ||
      payload.driveMode === 'swerve-robot' ||
      payload.driveMode === 'arcade' ||
      payload.driveMode === 'tank'
    ) {
      player.driveMode = payload.driveMode;
    }
    if (Array.isArray(payload.modules) && payload.modules.length === 4) {
      for (let i = 0; i < 4; i++) {
        const m = payload.modules[i];
        if (m && Number.isFinite(m.angleDeg) && Number.isFinite(m.speedMps)) {
          player.modules[i] = {
            angleDeg: m.angleDeg,
            speedMps: clamp(m.speedMps, -8, 8),
          };
        }
      }
    }

    // Check Auto Leave Bonus during AUTON
    if (room.match.phase === 'AUTON' && !player.leaveAwarded) {
      const crossed =
        player.role === 'blue' ? player.x >= AUTO_LEAVE_X_M : player.x <= RED_AUTO_LEAVE_X_M;
      if (crossed) {
        player.leaveAwarded = true;
        const sideScore = player.role === 'blue' ? room.match.blue : room.match.red;
        sideScore.leaveCount += 1;
        sideScore.auto += 2;
        sideScore.total += 2;
        const sideLabel = player.role === 'blue' ? 'BLUE' : 'RED';
        this.emitRoomEvent(room, `${player.displayName} +2 ${sideLabel} LEAVE BONUS!`);
      }
    }
  }

  public syncPieces(
    playerId: string,
    updates: ReadonlyArray<{ id: string; x: number; y: number; yawRad?: number }>,
  ): void {
    const code = this.playerToRoom.get(playerId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room) return;
    const player = room.players.get(playerId);
    if (!player || player.role === 'spectator') return;

    for (const u of updates) {
      const piece = room.pieces.get(u.id);
      if (!piece || !piece.active) continue;
      if (!Number.isFinite(u.x) || !Number.isFinite(u.y)) continue;
      // Only allow players within reasonable interaction proximity to update a piece's pushed position
      const distToPlayer = Math.hypot(piece.x - player.x, piece.y - player.y);
      const nextDistToPlayer = Math.hypot(u.x - player.x, u.y - player.y);
      if (Math.min(distToPlayer, nextDistToPlayer) > 2.6) continue;
      piece.x = clamp(u.x, 0.25, FIELD_LENGTH_M - 0.25);
      piece.y = clamp(u.y, 0.25, FIELD_WIDTH_M - 0.25);
      if (typeof u.yawRad === 'number' && Number.isFinite(u.yawRad)) {
        piece.yawRad = u.yawRad;
      }
    }
  }

  public handleIntake(playerId: string): RoomActionOutcome {
    const { room, player } = this.requireSeatedPlayer(playerId);
    if (room.match.phase === 'FINISHED') {
      throw new RoomError('MATCH_FINISHED', 'Match has ended! Click Start Match or Reset Field to continue.');
    }
    if (player.hasGamePiece) {
      throw new RoomError('ALREADY_CARRYING', 'Already carrying a Note.');
    }

    let bestPiece: MultiplayerPieceState | null = null;
    let bestDist = INTAKE_RANGE_M;
    for (const piece of room.pieces.values()) {
      if (piece.kind !== 'note' || !piece.active) continue;
      const dist = Math.hypot(piece.x - player.x, piece.y - player.y);
      if (dist <= bestDist) {
        bestDist = dist;
        bestPiece = piece;
      }
    }

    if (!bestPiece) {
      throw new RoomError('NO_NOTE_NEARBY', 'No Note within 1.2m to intake.');
    }

    bestPiece.active = false;
    bestPiece.respawnRemainingSec = NOTE_RESPAWN_SEC;
    player.hasGamePiece = true;
    this.emitRoomEvent(room, `${player.displayName} intaked a Note`);

    return {
      roomCode: room.code,
      snapshot: this.buildSnapshot(room),
      toast: { message: 'NOTE INTAKED', level: 'info' },
    };
  }

  public handlePreload(playerId: string): RoomActionOutcome {
    const { room, player } = this.requireSeatedPlayer(playerId);
    if (room.match.phase === 'AUTON' || room.match.phase === 'TELEOP') {
      throw new RoomError('PRELOAD_LOCKED', 'Preload is only available in Standby / Practice.');
    }
    player.hasGamePiece = true;
    return {
      roomCode: room.code,
      snapshot: this.buildSnapshot(room),
      toast: { message: 'NOTE PRELOADED', level: 'info' },
    };
  }

  public handleShootSpeaker(playerId: string): RoomActionOutcome {
    const { room, player } = this.requireSeatedPlayer(playerId);
    if (room.match.phase === 'FINISHED') {
      throw new RoomError('MATCH_FINISHED', 'Match has ended! Click Start Match or Reset Field to play again.');
    }
    if (!player.hasGamePiece) {
      throw new RoomError('NO_NOTE', 'No Note to shoot! Intake a Note first (Z).');
    }
    const alliance = player.role as AllianceColor;
    const speaker = alliance === 'blue' ? BLUE_SPEAKER_WPI : RED_SPEAKER_WPI;
    const dist = Math.hypot(player.x - speaker.x, player.y - speaker.y);
    if (dist > SPEAKER_SCORE_RANGE_M) {
      const sideLabel = alliance === 'blue' ? 'Blue' : 'Red';
      throw new RoomError('OUT_OF_RANGE', `Drive closer to your ${sideLabel} Speaker (within 4.2m).`);
    }

    player.hasGamePiece = false;
    const isAuto = room.match.phase === 'AUTON';
    const points = isAuto ? 5 : 2;
    const sideScore = alliance === 'blue' ? room.match.blue : room.match.red;
    sideScore.speakerCount += 1;
    if (isAuto) sideScore.auto += points;
    else sideScore.teleop += points;
    sideScore.total += points;

    const target: ScoringTargetId = alliance === 'blue' ? 'blue-speaker' : 'red-speaker';
    const sideLabel = alliance === 'blue' ? 'BLUE' : 'RED';
    const msg = `${player.displayName} +${points} ${sideLabel} ${isAuto ? 'AUTO ' : ''}SPEAKER!`;
    this.emitRoomEvent(room, msg);

    return {
      roomCode: room.code,
      snapshot: this.buildSnapshot(room),
      shotFx: {
        playerId: player.id,
        playerName: player.displayName,
        alliance,
        fromX: player.x,
        fromY: player.y,
        target,
        points,
      },
      toast: { message: msg, level: 'success' },
    };
  }

  public handleScoreAmp(playerId: string): RoomActionOutcome {
    const { room, player } = this.requireSeatedPlayer(playerId);
    if (room.match.phase === 'FINISHED') {
      throw new RoomError('MATCH_FINISHED', 'Match has ended! Click Start Match or Reset Field to play again.');
    }
    if (!player.hasGamePiece) {
      throw new RoomError('NO_NOTE', 'No Note for Amp! Intake a Note first (Z).');
    }
    const alliance = player.role as AllianceColor;
    const amp = alliance === 'blue' ? BLUE_AMP_WPI : RED_AMP_WPI;
    const dist = Math.hypot(player.x - amp.x, player.y - amp.y);
    if (dist > AMP_SCORE_RANGE_M) {
      const sideLabel = alliance === 'blue' ? 'Blue' : 'Red';
      throw new RoomError('OUT_OF_RANGE', `Drive closer to your ${sideLabel} Amp (within 2.0m).`);
    }

    player.hasGamePiece = false;
    const isAuto = room.match.phase === 'AUTON';
    const points = isAuto ? 2 : 1;
    const sideScore = alliance === 'blue' ? room.match.blue : room.match.red;
    sideScore.ampCount += 1;
    if (isAuto) sideScore.auto += points;
    else sideScore.teleop += points;
    sideScore.total += points;

    const target: ScoringTargetId = alliance === 'blue' ? 'blue-amp' : 'red-amp';
    const sideLabel = alliance === 'blue' ? 'BLUE' : 'RED';
    const msg = `${player.displayName} +${points} ${sideLabel} ${isAuto ? 'AUTO ' : ''}AMP!`;
    this.emitRoomEvent(room, msg);

    return {
      roomCode: room.code,
      snapshot: this.buildSnapshot(room),
      shotFx: {
        playerId: player.id,
        playerName: player.displayName,
        alliance,
        fromX: player.x,
        fromY: player.y,
        target,
        points,
      },
      toast: { message: msg, level: 'success' },
    };
  }

  public handleMatchCommand(
    playerId: string,
    command: 'start-match' | 'start-teleop' | 'reset',
  ): RoomActionOutcome {
    const code = this.playerToRoom.get(playerId);
    if (!code) throw new RoomError('NOT_IN_ROOM', 'Join a room first.');
    const room = this.rooms.get(code);
    if (!room) throw new RoomError('ROOM_NOT_FOUND', 'Room no longer exists.');
    const actor = room.players.get(playerId);
    if (!actor) throw new RoomError('NOT_IN_ROOM', 'Player is not in this room.');
    if (actor.role === 'spectator' && !actor.isHost) {
      throw new RoomError('SPECTATOR_ONLY', 'Only seated players or the room host can control match state.');
    }
    if (command !== 'start-match' && command !== 'start-teleop' && command !== 'reset') {
      throw new RoomError('INVALID_COMMAND', 'Unsupported match command.');
    }

    if (command === 'start-match') {
      room.pieces = createInitialPieces();
      room.match.phase = 'AUTON';
      room.match.timeRemaining = AUTON_DURATION_SEC;
      room.match.blue = emptyAllianceScore();
      room.match.red = emptyAllianceScore();

      const teleports: NonNullable<RoomActionOutcome['teleports']> = [];
      for (const p of room.players.values()) {
        p.leaveAwarded = false;
        if (p.role === 'blue' || p.role === 'red') {
          const spawn = SLOT_SPAWN_POSES[p.role][p.slot!];
          p.x = spawn.x;
          p.y = spawn.y;
          p.headingDeg = spawn.headingDeg;
          p.vx = 0;
          p.vy = 0;
          p.omegaDegPerSec = 0;
          p.hasGamePiece = true; // Preload 1 note per robot at match start
          teleports.push({
            playerId: p.id,
            x: spawn.x,
            y: spawn.y,
            headingDeg: spawn.headingDeg,
            hasGamePiece: true,
          });
        }
      }
      this.emitRoomEvent(room, `MATCH STARTED by ${actor.displayName} — 15s AUTON!`);
      return {
        roomCode: code,
        snapshot: this.buildSnapshot(room),
        teleports,
        toast: { message: '3v3 MATCH STARTED — 15s AUTON!', level: 'success' },
      };
    }

    if (command === 'start-teleop') {
      if (room.match.phase === 'FINISHED') {
        room.pieces = createInitialPieces();
        room.match.blue = emptyAllianceScore();
        room.match.red = emptyAllianceScore();
        for (const p of room.players.values()) {
          p.leaveAwarded = false;
        }
      }
      room.match.phase = 'TELEOP';
      room.match.timeRemaining = TELEOP_DURATION_SEC;
      this.emitRoomEvent(room, `TELEOP STARTED by ${actor.displayName}!`);
      return {
        roomCode: code,
        snapshot: this.buildSnapshot(room),
        toast: { message: 'TELEOP STARTED (2:00)', level: 'info' },
      };
    }

    // reset
    room.pieces = createInitialPieces();
    room.match.phase = 'STANDBY';
    room.match.timeRemaining = 0;
    room.match.blue = emptyAllianceScore();
    room.match.red = emptyAllianceScore();
    const teleports: NonNullable<RoomActionOutcome['teleports']> = [];
    for (const p of room.players.values()) {
      p.leaveAwarded = false;
      p.hasGamePiece = false;
      if (p.role === 'blue' || p.role === 'red') {
        const spawn = SLOT_SPAWN_POSES[p.role][p.slot!];
        p.x = spawn.x;
        p.y = spawn.y;
        p.headingDeg = spawn.headingDeg;
        p.vx = 0;
        p.vy = 0;
        p.omegaDegPerSec = 0;
        teleports.push({
          playerId: p.id,
          x: spawn.x,
          y: spawn.y,
          headingDeg: spawn.headingDeg,
          hasGamePiece: false,
        });
      }
    }
    this.emitRoomEvent(room, `FIELD RESET by ${actor.displayName}`);
    return {
      roomCode: code,
      snapshot: this.buildSnapshot(room),
      teleports,
      toast: { message: 'FIELD & MATCH RESET', level: 'info' },
    };
  }

  /**
   * Advances all active rooms by `dtSec` (match clocks, phase transitions, note respawns).
   * Returns room codes + snapshots for every active room so the server can broadcast ticks.
   */
  public tick(dtSec: number): Array<{ code: string; snapshot: RoomSnapshot; toast?: string }> {
    const dt = clamp(dtSec, 0, 0.25);
    const results: Array<{ code: string; snapshot: RoomSnapshot; toast?: string }> = [];

    for (const room of this.rooms.values()) {
      let toast: string | undefined;

      if (room.match.phase === 'AUTON') {
        room.match.timeRemaining = Math.max(0, room.match.timeRemaining - dt);
        if (room.match.timeRemaining <= 0) {
          room.match.phase = 'TELEOP';
          room.match.timeRemaining = TELEOP_DURATION_SEC;
          this.emitRoomEvent(room, 'TELEOP STARTED!');
          toast = 'TELEOP STARTED!';
        }
      } else if (room.match.phase === 'TELEOP') {
        room.match.timeRemaining = Math.max(0, room.match.timeRemaining - dt);
        if (room.match.timeRemaining <= 0) {
          room.match.phase = 'FINISHED';
          const b = room.match.blue.total;
          const r = room.match.red.total;
          const winner = b > r ? `BLUE WINS ${b}-${r}!` : r > b ? `RED WINS ${r}-${b}!` : `TIE GAME ${b}-${r}!`;
          this.emitRoomEvent(room, `MATCH COMPLETE — ${winner}`);
          toast = `MATCH COMPLETE — ${winner}`;
        }
      }

      // Tick Note respawn timers outside AUTON
      if (room.match.phase !== 'AUTON') {
        for (const piece of room.pieces.values()) {
          if (!piece.active && piece.respawnRemainingSec > 0) {
            piece.respawnRemainingSec = Math.max(0, piece.respawnRemainingSec - dt);
            if (piece.respawnRemainingSec <= 0) {
              const spawn = INITIAL_GAME_PIECES.find((s) => s.id === piece.id);
              if (spawn) {
                piece.x = spawn.x;
                piece.y = spawn.y;
                piece.yawRad = 0;
              }
              piece.active = true;
            }
          }
        }
      }

      results.push({ code: room.code, snapshot: this.buildSnapshot(room), toast });
    }

    return results;
  }

  private requireSeatedPlayer(playerId: string): { room: InternalRoom; player: InternalPlayer } {
    const code = this.playerToRoom.get(playerId);
    if (!code) throw new RoomError('NOT_IN_ROOM', 'Join a multiplayer room first.');
    const room = this.rooms.get(code);
    if (!room) throw new RoomError('ROOM_NOT_FOUND', 'Room no longer exists.');
    const player = room.players.get(playerId);
    if (!player) throw new RoomError('NOT_IN_ROOM', 'Player is not in this room.');
    if (player.role === 'spectator') {
      throw new RoomError('SPECTATOR_ONLY', 'Spectators cannot control a robot. Join Blue or Red first.');
    }
    return { room, player };
  }
}
