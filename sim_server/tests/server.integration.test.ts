import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { SimServer } from '../src/server.js';
import type { ServerToClientMessage } from '../src/types.js';

const tempDirs: string[] = [];
const activeServers: SimServer[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frc-sim-srv-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    await srv.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function connectWs(url: string): Promise<{ ws: WebSocket; messages: ServerToClientMessage[]; nextMsg: (predicate: (m: ServerToClientMessage) => boolean, timeoutMs?: number) => Promise<ServerToClientMessage> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: ServerToClientMessage[] = [];
    const waiters: Array<{
      predicate: (m: ServerToClientMessage) => boolean;
      resolve: (m: ServerToClientMessage) => void;
    }> = [];

    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString('utf8')) as ServerToClientMessage;
      messages.push(parsed);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].predicate(parsed)) {
          const w = waiters.splice(i, 1)[0];
          w.resolve(parsed);
        }
      }
    });

    const nextMsg = (predicate: (m: ServerToClientMessage) => boolean, timeoutMs = 4000) => {
      const existing = messages.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise<ServerToClientMessage>((res, rej) => {
        const timer = setTimeout(() => rej(new Error('Timed out waiting for WS message')), timeoutMs);
        waiters.push({
          predicate,
          resolve: (m) => {
            clearTimeout(timer);
            res(m);
          },
        });
      });
    };

    ws.once('open', () => resolve({ ws, messages, nextMsg }));
    ws.once('error', reject);
  });
}

describe('SimServer — End-to-End HTTP Auth, Admin API & 3v3 WebSocket Multiplayer', () => {
  it('enforces auth on API & WS, supports Admin user management, and syncs live multiplayer rooms', async () => {
    const dataDir = makeTempDir();
    const server = new SimServer({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      authEnabled: true,
      tickIntervalMs: 30,
    });
    activeServers.push(server);
    const { port } = await server.start();
    const baseUrl = `http://127.0.0.1:${port}`;
    const wsUrl = `ws://127.0.0.1:${port}/ws/multiplayer`;

    // 1. Health & initial status (needsSetup = true)
    const health = await fetch(`${baseUrl}/healthz`);
    expect(health.status).toBe(200);

    const status0 = await (await fetch(`${baseUrl}/api/auth/status`)).json();
    expect(status0.authEnabled).toBe(true);
    expect(status0.needsSetup).toBe(true);
    expect(status0.user).toBeNull();

    // Unauthenticated API & WS must be rejected (401)
    expect((await fetch(`${baseUrl}/api/rooms`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/admin/users`)).status).toBe(401);
    await expect(connectWs(wsUrl)).rejects.toThrow();

    // 2. Complete first-run admin setup
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        displayName: 'Lead Mentor',
        password: 'MentorPassword9721!',
      }),
    });
    expect(setupRes.status).toBe(201);
    const setupData = (await setupRes.json()) as { user: { role: string }; token: string };
    expect(setupData.user.role).toBe('admin');
    const adminToken = setupData.token;

    // 3. Admin creates a player account
    const createPlayerRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        username: 'alice',
        displayName: 'Alice 9721',
        password: 'AlicePassword1',
        role: 'player',
      }),
    });
    expect(createPlayerRes.status).toBe(201);

    // 4. Player logs in and is blocked from /api/admin/users (403)
    const aliceLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'AlicePassword1' }),
    });
    expect(aliceLoginRes.status).toBe(200);
    const { token: aliceToken } = (await aliceLoginRes.json()) as { token: string };

    const forbiddenAdmin = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    expect(forbiddenAdmin.status).toBe(403);

    // 5. Connect Admin (Blue) and Alice (Red) over live WebSocket & play together!
    const c1 = await connectWs(`${wsUrl}?token=${adminToken}`);
    const c2 = await connectWs(`${wsUrl}?token=${aliceToken}`);

    c1.ws.send(JSON.stringify({ type: 'create_room', name: 'Practice Match', preferredSide: 'blue' }));
    const joined1 = (await c1.nextMsg((m) => m.type === 'room_joined')) as Extract<
      ServerToClientMessage,
      { type: 'room_joined' }
    >;
    const roomCode = joined1.snapshot.code;
    expect(joined1.snapshot.players).toHaveLength(1);

    c2.ws.send(JSON.stringify({ type: 'join_room', code: roomCode, preferredSide: 'red' }));
    const joined2 = (await c2.nextMsg((m) => m.type === 'room_joined')) as Extract<
      ServerToClientMessage,
      { type: 'room_joined' }
    >;
    expect(joined2.snapshot.players).toHaveLength(2);
    expect(joined2.snapshot.players.find((p) => p.username === 'alice')?.role).toBe('red');

    // Start match and shoot Blue Speaker -> BOTH clients receive shot_fx!
    c1.ws.send(JSON.stringify({ type: 'match_command', command: 'start-match' }));
    await c2.nextMsg((m) => m.type === 'teleport');

    c1.ws.send(JSON.stringify({ type: 'shoot_speaker' }));
    const fxOnAlice = (await c2.nextMsg((m) => m.type === 'shot_fx')) as Extract<
      ServerToClientMessage,
      { type: 'shot_fx' }
    >;
    expect(fxOnAlice.shot.alliance).toBe('blue');
    expect(fxOnAlice.shot.points).toBe(5);
    expect(fxOnAlice.shot.target).toBe('blue-speaker');

    c1.ws.close();
    c2.ws.close();
  });

  it('enforces auth on /nt/* WS proxy, kicks WS on admin password reset, handles malformed paths, CORS & static 404s', async () => {
    const dataDir = makeTempDir();
    const staticDir = makeTempDir();
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<html><head></head><body>ok</body></html>');

    // Start a lightweight mock NT4 upstream WebSocket server
    const upstreamHttp = http.createServer();
    const upstreamWss = new WebSocketServer({
      server: upstreamHttp,
      handleProtocols: (offered) => {
        for (const p of offered) return p;
        return false;
      },
    });
    let receivedUpstreamUrl = '';
    upstreamWss.on('connection', (ws, req) => {
      receivedUpstreamUrl = req.url || '';
      ws.on('message', (data, isBinary) => {
        ws.send(isBinary ? data : `echo:${data.toString()}`, { binary: isBinary });
      });
    });
    await new Promise<void>((resolve) => upstreamHttp.listen(0, '127.0.0.1', () => resolve()));
    const upstreamAddr = upstreamHttp.address() as { port: number };

    try {
      const server = new SimServer({
        host: '127.0.0.1',
        port: 0,
        dataDir,
        staticDir,
        authEnabled: true,
        adminUsername: 'admin',
        adminPassword: 'AdminPassword1!',
        nt4UpstreamUrl: `ws://127.0.0.1:${upstreamAddr.port}`,
        corsAllowedOrigins: ['https://example.github.io/'], // trailing slash must be normalized!
        tickIntervalMs: 30,
      });
      activeServers.push(server);
      const { port } = await server.start();
      const baseUrl = `http://127.0.0.1:${port}`;

      // 1. CORS trailing slash normalization
      const corsRes = await fetch(`${baseUrl}/api/auth/status`, {
        headers: { Origin: 'https://example.github.io' },
      });
      expect(corsRes.headers.get('access-control-allow-origin')).toBe('https://example.github.io');

      // 2. Static file serving: /admin -> 200 HTML with bootstrap injection, /missing.js -> 404
      const adminPageRes = await fetch(`${baseUrl}/admin`);
      expect(adminPageRes.status).toBe(200);
      expect(await adminPageRes.text()).toContain('window.__FRC_SIM_SERVER__');
      const missingAssetRes = await fetch(`${baseUrl}/assets/does-not-exist.js`);
      expect(missingAssetRes.status).toBe(404);

      // 3. Login as admin + create player bob
      const adminLogin = (await (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: 'AdminPassword1!' }),
        })
      ).json()) as { token: string };

      // Malformed percent-encoding returns 400 instead of 500
      const badUriRes = await fetch(`${baseUrl}/api/admin/users/%E0%A4%A`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminLogin.token}` },
      });
      expect(badUriRes.status).toBe(400);

      const bobRes = (await (
        await fetch(`${baseUrl}/api/admin/users`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminLogin.token}`,
          },
          body: JSON.stringify({ username: 'bob', displayName: 'Bob', password: 'BobPassword1!', role: 'player' }),
        })
      ).json()) as { user: { id: string } };

      const bobLogin = (await (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'bob', password: 'BobPassword1!' }),
        })
      ).json()) as { token: string };

      // 4. /nt/* proxy rejects unauthenticated client and relays authenticated client cleanly (stripping ?token=)
      await expect(
        connectWs(`ws://127.0.0.1:${port}/nt/frc-web-sim`),
      ).rejects.toThrow();

      const ntEcho = await new Promise<string>((resolve, reject) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${port}/nt/frc-web-sim?token=${bobLogin.token}`,
          ['v4.1.networktables.first.wpi.edu'],
        );
        ws.once('open', () => ws.send('hello-nt4'));
        ws.once('message', (data) => {
          ws.close();
          resolve(data.toString());
        });
        ws.once('error', reject);
      });
      expect(ntEcho).toBe('echo:hello-nt4');
      expect(receivedUpstreamUrl).toBe('/nt/frc-web-sim'); // token stripped!

      // 5. Admin password reset immediately kicks Bob's live multiplayer WebSocket with code 4003!
      const bobWs = await connectWs(`ws://127.0.0.1:${port}/ws/multiplayer?token=${bobLogin.token}`);
      const closeCodePromise = new Promise<number>((resolve) => {
        bobWs.ws.once('close', (code) => resolve(code));
      });

      const resetRes = await fetch(`${baseUrl}/api/admin/users/${bobRes.user.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminLogin.token}`,
        },
        body: JSON.stringify({ password: 'BobNewPassword2!' }),
      });
      expect(resetRes.status).toBe(200);
      expect(await closeCodePromise).toBe(4003);
    } finally {
      await new Promise<void>((resolve) => upstreamWss.close(() => resolve()));
      await new Promise<void>((resolve) => upstreamHttp.close(() => resolve()));
    }
  });
});
