import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/core/authClient';
import { createEmptyMultiplayerState } from '../src/core/multiplayerClient';
import { buildMultiplayerWsUrl, normalizeServerHttpUrl } from '../src/core/serverConfig';
import { wpiToThree } from '../src/core/axisConverter';
import { PhysicsWorld } from '../src/physics/physicsWorld';

describe('Multi-user Solo, Server Config, Auth Helpers & 3v3 Remote Robot Physics', () => {
  it('normalizes HTTP server URLs and constructs ws/wss multiplayer endpoints safely', () => {
    expect(normalizeServerHttpUrl('https://sim.example.com///')).toBe('https://sim.example.com');
    expect(normalizeServerHttpUrl('http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080');
    expect(normalizeServerHttpUrl('javascript:alert(1)')).toBe('');
    expect(normalizeServerHttpUrl('not-a-url')).toBe('');

    expect(buildMultiplayerWsUrl('https://sim.example.com', 'tok123')).toBe(
      'wss://sim.example.com/ws/multiplayer?token=tok123',
    );
    expect(buildMultiplayerWsUrl('http://127.0.0.1:8080', null, 'Driver 9721')).toBe(
      'ws://127.0.0.1:8080/ws/multiplayer?name=Driver+9721',
    );
  });

  it('hashes static GitHub Pages passcodes deterministically with SHA-256', async () => {
    const h1 = await sha256Hex('team9721');
    const h2 = await sha256Hex('team9721');
    const h3 = await sha256Hex('wrong');
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(createEmptyMultiplayerState().maxPerSide).toBe(3);
  });

  it('physically blocks the local robot against remote multiplayer robots in Rapier3D Physics mode', async () => {
    const start = wpiToThree(2.0, 4.115, 0);
    const world = new PhysicsWorld();
    await world.init(start.x, start.z, 0);

    try {
      // Place a remote Red robot directly in front of our robot at wx=3.2, wy=4.115
      world.syncRemoteRobots([{ id: 'red-bot-1', wpiX: 3.2, wpiY: 4.115, headingDeg: 180 }]);

      let curX = start.x;
      let curZ = start.z;
      for (let i = 0; i < 120; i++) {
        // Drive straight +X toward the remote robot at 3.5 m/s
        const pose = world.step(1 / 60, curX + 0.06, curZ, 0, 3.5, 0, 0, true);
        curX = pose.x;
        curZ = pose.z;
      }

      const redThree = wpiToThree(3.2, 4.115, 0);
      // Local robot center must be blocked before passing through remote robot (2 * 0.43m = 0.86m bumper-to-bumper)
      expect(curX).toBeLessThan(redThree.x - 0.72);

      // Removing remote robots clears the blocker so our robot drives right through!
      world.clearRemoteRobots();
      for (let i = 0; i < 90; i++) {
        const pose = world.step(1 / 60, curX + 0.06, curZ, 0, 3.5, 0, 0, true);
        curX = pose.x;
        curZ = pose.z;
      }
      expect(curX).toBeGreaterThan(redThree.x + 1.0);
    } finally {
      world.dispose();
    }
  });
});
