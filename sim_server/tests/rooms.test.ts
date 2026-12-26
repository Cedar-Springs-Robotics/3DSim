import { describe, expect, it } from 'vitest';
import { MAX_BOTS_PER_ALLIANCE, RoomError, RoomManager } from '../src/rooms.js';

function makePlayer(n: number) {
  return {
    id: `p-${n}`,
    username: `driver${n}`,
    displayName: `Driver ${n}`,
  };
}

describe('RoomManager — strict 3v3 multiplayer limits, scoring & match lifecycle', () => {
  it('enforces strict max 3 bots per alliance (Blue & Red), allows spectators when 3v3 full', () => {
    const rm = new RoomManager();
    const created = rm.createRoom(makePlayer(1), 'Team 9721 Scrimmage', 'blue');
    const code = created.roomCode;
    expect(created.snapshot.maxPerSide).toBe(3);
    expect(MAX_BOTS_PER_ALLIANCE).toBe(3);

    // Fill remaining 2 Blue slots (total 3 Blue)
    rm.joinRoom(makePlayer(2), code, 'blue');
    rm.joinRoom(makePlayer(3), code, 'blue');

    // 4th player requesting Blue MUST be rejected!
    expect(() => rm.joinRoom(makePlayer(4), code, 'blue')).toThrow(RoomError);
    try {
      rm.joinRoom(makePlayer(4), code, 'blue');
    } catch (err) {
      expect((err as RoomError).code).toBe('ALLIANCE_FULL');
    }

    // Fill all 3 Red slots
    rm.joinRoom(makePlayer(4), code, 'red');
    rm.joinRoom(makePlayer(5), code, 'red');
    rm.joinRoom(makePlayer(6), code, 'red');

    // 7th player requesting Red MUST be rejected!
    expect(() => rm.joinRoom(makePlayer(7), code, 'red')).toThrow(RoomError);

    // 7th player with 'auto' joins as spectator cleanly
    const specJoin = rm.joinRoom(makePlayer(7), code, 'auto');
    const p7 = specJoin.snapshot.players.find((p) => p.id === 'p-7')!;
    expect(p7.role).toBe('spectator');
    expect(p7.slot).toBeNull();

    // Spectator trying to switch to full Blue or Red MUST be rejected
    expect(() => rm.switchSide('p-7', 'blue')).toThrow(RoomError);
    expect(() => rm.switchSide('p-7', 'red')).toThrow(RoomError);

    // Once a Blue player leaves, spectator CAN take that freed Blue slot!
    const afterLeave = rm.leaveRoom('p-2');
    expect(afterLeave?.snapshot?.players.filter((p) => p.role === 'blue')).toHaveLength(2);
    const switched = rm.switchSide('p-7', 'blue');
    const p7After = switched.snapshot.players.find((p) => p.id === 'p-7')!;
    expect(p7After.role).toBe('blue');
    expect(p7After.slot).toBe(2);
  });

  it('prevents duplicate Note intake races and awards alliance-specific Auto/Teleop Speaker, Amp & Leave scores', () => {
    const rm = new RoomManager();
    const { roomCode } = rm.createRoom(makePlayer(1), 'Scoring Test', 'blue');
    rm.joinRoom(makePlayer(2), roomCode, 'red');

    // Start 3v3 match -> both robots preloaded with 1 note, phase AUTON 15s
    const started = rm.handleMatchCommand('p-1', 'start-match');
    expect(started.snapshot.match.phase).toBe('AUTON');
    expect(started.teleports).toHaveLength(2);

    // Blue shoots Blue Speaker during AUTON -> +5 Blue Auto!
    const blueShot = rm.handleShootSpeaker('p-1');
    expect(blueShot.shotFx?.target).toBe('blue-speaker');
    expect(blueShot.shotFx?.points).toBe(5);
    expect(blueShot.snapshot.match.blue.auto).toBe(5);
    expect(blueShot.snapshot.match.blue.total).toBe(5);
    expect(blueShot.snapshot.match.red.total).toBe(0);

    // Red drives across Red Auto Leave line (x <= 13.16) -> +2 Red Auto Leave Bonus!
    rm.updatePose('p-2', { x: 12.8, y: 4.115, headingDeg: 180, vx: -2, vy: 0, omegaDegPerSec: 0 });
    const afterLeave = rm.getSnapshot(roomCode)!;
    expect(afterLeave.match.red.leaveCount).toBe(1);
    expect(afterLeave.match.red.auto).toBe(2);

    // Red tries to shoot Speaker from midfield (too far) -> error
    rm.updatePose('p-2', { x: 8.23, y: 4.115, headingDeg: 180, vx: 0, vy: 0, omegaDegPerSec: 0 });
    expect(() => rm.handleShootSpeaker('p-2')).toThrow(/Red Speaker/i);

    // Red drives near Red Amp (14.06, 8.23) and scores -> +2 Red Auto Amp!
    rm.updatePose('p-2', { x: 14.06, y: 7.4, headingDeg: 90, vx: 0, vy: 0, omegaDegPerSec: 0 });
    const redAmp = rm.handleScoreAmp('p-2');
    expect(redAmp.shotFx?.target).toBe('red-amp');
    expect(redAmp.snapshot.match.red.auto).toBe(4); // 2 leave + 2 auto amp

    // Race test: both Blue (p-1) and Red (p-2) drive to center midfield note (8.23, 4.115)
    // Both have empty hands; only the FIRST intake succeeds!
    rm.updatePose('p-1', { x: 8.23, y: 4.115, headingDeg: 0, vx: 0, vy: 0, omegaDegPerSec: 0 });
    rm.updatePose('p-2', { x: 8.23, y: 4.115, headingDeg: 180, vx: 0, vy: 0, omegaDegPerSec: 0 });
    const intake1 = rm.handleIntake('p-1');
    expect(intake1.snapshot.players.find((p) => p.id === 'p-1')?.hasGamePiece).toBe(true);
    expect(() => rm.handleIntake('p-2')).toThrow(/No Note within/i);

    // Advance match clock past 15s AUTON -> transitions to TELEOP (120s)
    for (let i = 0; i < 160; i++) {
      rm.tick(0.1);
    }
    expect(rm.getSnapshot(roomCode)?.match.phase).toBe('TELEOP');

    // Blue scores Speaker in TELEOP -> +2 Teleop!
    rm.updatePose('p-1', { x: 1.8, y: 4.115, headingDeg: 180, vx: 0, vy: 0, omegaDegPerSec: 0 });
    const teleopShot = rm.handleShootSpeaker('p-1');
    expect(teleopShot.snapshot.match.blue.teleop).toBe(2);
    expect(teleopShot.snapshot.match.blue.total).toBe(9); // 5 auto speaker + 2 auto leave (crossed 8.23!) + 2 teleop speaker
  });

  it('transfers host on disconnect and cleans up empty rooms', () => {
    const rm = new RoomManager();
    const { roomCode } = rm.createRoom(makePlayer(1), 'Host Test', 'blue');
    rm.joinRoom(makePlayer(2), roomCode, 'red');

    const afterHostLeft = rm.leaveRoom('p-1');
    expect(afterHostLeft?.snapshot?.players).toHaveLength(1);
    expect(afterHostLeft?.snapshot?.players[0].isHost).toBe(true);
    expect(afterHostLeft?.snapshot?.players[0].id).toBe('p-2');

    const afterLastLeft = rm.leaveRoom('p-2');
    expect(afterLastLeft?.snapshot).toBeNull();
    expect(rm.listRooms()).toHaveLength(0);
  });

  it('keeps player in prior room when target alliance is full, rejects invalid commands/sides, and locks scoring after FINISHED', () => {
    const rm = new RoomManager();
    const rA = rm.createRoom(makePlayer(1), 'Room A', 'blue');
    rm.joinRoom(makePlayer(2), rA.roomCode, 'red');

    // Fill Room B Blue to 3/3
    const rB = rm.createRoom(makePlayer(10), 'Room B', 'blue');
    rm.joinRoom(makePlayer(11), rB.roomCode, 'blue');
    rm.joinRoom(makePlayer(12), rB.roomCode, 'blue');

    // p-2 attempts to join Room B's full Blue side -> MUST fail AND remain in Room A!
    expect(() => rm.joinRoom(makePlayer(2), rB.roomCode, 'blue')).toThrow(RoomError);
    expect(rm.getRoomCodeForPlayer('p-2')).toBe(rA.roomCode);
    expect(rm.getSnapshot(rA.roomCode)?.players.some((p) => p.id === 'p-2')).toBe(true);

    // Moving p-2 to Room B's Red side succeeds and returns leftPreviousRoom for Room A
    const moved = rm.joinRoom(makePlayer(2), rB.roomCode, 'red');
    expect(moved.leftPreviousRoom?.roomCode).toBe(rA.roomCode);
    expect(moved.leftPreviousRoom?.snapshot?.players).toHaveLength(1);

    // Invalid switchSide and invalid match_command must throw instead of falling through
    expect(() => rm.switchSide('p-1', 'invalid' as 'blue')).toThrow(RoomError);
    expect(() => rm.handleMatchCommand('p-1', 'nuke' as 'reset')).toThrow(RoomError);

    // Non-host spectator cannot run match commands; host spectator can
    rm.joinRoom(makePlayer(3), rA.roomCode, 'spectator');
    expect(() => rm.handleMatchCommand('p-3', 'reset')).toThrow(RoomError);

    // Play a full match to FINISHED -> scoring & intake blocked until reset/rematch
    rm.handleMatchCommand('p-1', 'start-match');
    rm.handleShootSpeaker('p-1'); // +5 blue auto
    expect(rm.getSnapshot(rA.roomCode)?.match.blue.total).toBe(5);
    for (let i = 0; i < 1400; i++) {
      rm.tick(0.1);
    }
    expect(rm.getSnapshot(rA.roomCode)?.match.phase).toBe('FINISHED');
    expect(() => rm.handleIntake('p-1')).toThrow(/ended/i);
    expect(() => rm.handleShootSpeaker('p-1')).toThrow(/ended/i);

    // Starting Teleop Freeplay after FINISHED resets scores cleanly
    const teleop = rm.handleMatchCommand('p-1', 'start-teleop');
    expect(teleop.snapshot.match.phase).toBe('TELEOP');
    expect(teleop.snapshot.match.blue.total).toBe(0);
  });
});
