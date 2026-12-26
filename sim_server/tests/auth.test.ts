import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthError, hashPassword, UserStore, verifyPassword } from '../src/auth.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frc-sim-auth-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('UserStore — scrypt password auth, first-run setup & admin CRUD', () => {
  it('hashes passwords with unique salts and verifies in constant time', () => {
    const h1 = hashPassword('StrongPass123!');
    const h2 = hashPassword('StrongPass123!');
    expect(h1.salt).not.toBe(h2.salt);
    expect(h1.hash).not.toBe(h2.hash);
    expect(verifyPassword('StrongPass123!', h1.salt, h1.hash)).toBe(true);
    expect(verifyPassword('WrongPass123!', h1.salt, h1.hash)).toBe(false);
  });

  it('supports first-run admin setup, locks setup permanently, and persists across restart', () => {
    const dir = makeTempDir();
    const store = new UserStore({ dataDir: dir });
    expect(store.needsSetup()).toBe(true);

    const { user, session } = store.setupInitialAdmin('CoachBrent', 'Swerve9721!', 'Coach Brent');
    expect(user.username).toBe('coachbrent');
    expect(user.role).toBe('admin');
    expect(store.needsSetup()).toBe(false);
    expect(store.authenticateToken(session.token)?.id).toBe(user.id);

    // Calling setup a second time must fail with 403
    expect(() => store.setupInitialAdmin('hacker', 'Password123')).toThrow(AuthError);

    // Reload from disk and verify both password and active session survive restart
    const reloaded = new UserStore({ dataDir: dir });
    expect(reloaded.needsSetup()).toBe(false);
    expect(reloaded.authenticateToken(session.token)?.username).toBe('coachbrent');
    const loginRes = reloaded.login('coachbrent', 'Swerve9721!', '127.0.0.1');
    expect(loginRes.user.username).toBe('coachbrent');
    expect(loginRes.user.lastLoginAt).not.toBeNull();
  });

  it('bootstraps initial admin from env password and protects last active admin', () => {
    const dir = makeTempDir();
    const store = new UserStore({
      dataDir: dir,
      adminUsername: 'admin',
      adminPassword: 'BootstrapPassword99',
    });
    expect(store.needsSetup()).toBe(false);
    const [admin] = store.listUsers();
    expect(admin.username).toBe('admin');
    expect(admin.role).toBe('admin');

    // Cannot disable, demote, or delete the last active admin
    expect(() => store.updateUserByAdmin(admin.id, { enabled: false })).toThrow(/last active administrator/i);
    expect(() => store.updateUserByAdmin(admin.id, { role: 'player' })).toThrow(/last active administrator/i);
    expect(() => store.deleteUserByAdmin(admin.id)).toThrow(/last active administrator/i);

    // Create a player & verify login, disable -> session revoked, password reset
    const player = store.createUserByAdmin({
      username: 'driver1',
      displayName: 'Driver One',
      password: 'DriverPass1',
      role: 'player',
    });
    const login = store.login('driver1', 'DriverPass1', '10.0.0.1');
    expect(store.authenticateToken(login.session.token)?.id).toBe(player.id);

    // Disabling revokes active sessions and blocks login
    store.updateUserByAdmin(player.id, { enabled: false });
    expect(store.authenticateToken(login.session.token)).toBeNull();
    expect(() => store.login('driver1', 'DriverPass1', '10.0.0.2')).toThrow(/disabled/i);

    // Re-enable and reset password
    store.updateUserByAdmin(player.id, { enabled: true, password: 'NewDriverPass2' });
    expect(() => store.login('driver1', 'DriverPass1', '10.0.0.3')).toThrow(/invalid username/i);
    const relogin = store.login('driver1', 'NewDriverPass2', '10.0.0.3');
    expect(relogin.user.id).toBe(player.id);

    // Delete player cleanly
    store.deleteUserByAdmin(player.id, admin.id);
    expect(store.listUsers()).toHaveLength(1);
    expect(store.authenticateToken(relogin.session.token)).toBeNull();
  });

  it('enforces per-IP login rate limiting', () => {
    const dir = makeTempDir();
    const store = new UserStore({
      dataDir: dir,
      adminUsername: 'admin',
      adminPassword: 'CorrectPassword1',
      maxLoginFailures: 3,
      rateLimitWindowMs: 60_000,
    });

    for (let i = 0; i < 3; i++) {
      expect(() => store.login('admin', 'wrongpass', 'ip-bad')).toThrow(AuthError);
    }
    try {
      store.login('admin', 'CorrectPassword1', 'ip-bad');
      expect.unreachable('Should have rate limited');
    } catch (err) {
      expect(err).toBeInstanceOf(AuthError);
      expect((err as AuthError).status).toBe(429);
    }
    // Different IP still succeeds
    expect(store.login('admin', 'CorrectPassword1', 'ip-good').user.username).toBe('admin');
  });
});
