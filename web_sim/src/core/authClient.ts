import type { MedalTier } from '../training/scenarios';
import type {
  AdminDriverProgress,
  AuthUserSnapshot,
  LeaderboardResponse,
  MultiplayerRoomSummary,
  TrainingPBRecord,
  UserPreferences,
  UserProfileData,
  UserRole,
} from './types';

const TOKEN_STORAGE_KEY = 'frc_sim_auth_token_v1';
const STATIC_GATE_STORAGE_KEY = 'frc_sim_static_pass_ok_v1';

export interface AuthStatusResponse {
  authEnabled: boolean;
  needsSetup: boolean;
  user: AuthUserSnapshot | null;
  defaultSessionMode?: 'solo' | 'multiplayer' | 'nt4';
  maxPerSide?: number;
}

export interface AdminRoomsResponse {
  connectedClients: number;
  maxPerSide: number;
  rooms: MultiplayerRoomSummary[];
}

export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function isStaticPassUnlocked(expectedHash: string): boolean {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return false;
    return window.sessionStorage.getItem(STATIC_GATE_STORAGE_KEY) === expectedHash;
  } catch {
    return false;
  }
}

export async function verifyStaticPasscode(
  passcode: string,
  expectedHash: string,
): Promise<boolean> {
  const actual = await sha256Hex(passcode);
  if (actual === expectedHash.toLowerCase()) {
    try {
      window.sessionStorage?.setItem(STATIC_GATE_STORAGE_KEY, expectedHash.toLowerCase());
    } catch {
      // ignore
    }
    return true;
  }
  return false;
}

export class AuthClient {
  private baseUrl: string;
  private token: string | null = null;
  private currentUser: AuthUserSnapshot | null = null;
  private authEnabled = false;
  private needsSetup = false;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = this.loadStoredToken();
  }

  public setBaseUrl(nextBaseUrl: string): void {
    const clean = nextBaseUrl.replace(/\/+$/, '');
    if (clean !== this.baseUrl) {
      this.baseUrl = clean;
      this.currentUser = null;
    }
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public getToken(): string | null {
    return this.token;
  }

  public getUser(): AuthUserSnapshot | null {
    return this.currentUser;
  }

  public isAuthEnabled(): boolean {
    return this.authEnabled;
  }

  public getNeedsSetup(): boolean {
    return this.needsSetup;
  }

  private loadStoredToken(): string | null {
    try {
      if (typeof window === 'undefined' || !window.sessionStorage) return null;
      return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  }

  private saveStoredToken(token: string | null): void {
    this.token = token;
    try {
      if (typeof window === 'undefined' || !window.sessionStorage) return;
      if (token) {
        window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
      } else {
        window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    } catch {
      // ignore storage failures
    }
  }

  private async requestJson<T>(
    method: string,
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      credentials: 'include',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      // non-json body
    }

    if (!res.ok) {
      const msg = typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
      const code = typeof data.code === 'string' ? data.code : 'HTTP_ERROR';
      throw new ApiRequestError(res.status, code, msg);
    }

    return data as T;
  }

  public async fetchStatus(): Promise<AuthStatusResponse> {
    const status = await this.requestJson<AuthStatusResponse>('GET', '/api/auth/status');
    this.authEnabled = Boolean(status.authEnabled);
    this.needsSetup = Boolean(status.needsSetup);
    this.currentUser = status.user ?? null;
    return status;
  }

  public async setupInitialAdmin(
    username: string,
    password: string,
    displayName?: string,
  ): Promise<AuthUserSnapshot> {
    const res = await this.requestJson<{ user: AuthUserSnapshot; token: string }>(
      'POST',
      '/api/auth/setup',
      { username, password, displayName },
    );
    this.saveStoredToken(res.token);
    this.currentUser = res.user;
    this.needsSetup = false;
    return res.user;
  }

  public async login(username: string, password: string): Promise<AuthUserSnapshot> {
    const res = await this.requestJson<{ user: AuthUserSnapshot; token: string }>(
      'POST',
      '/api/auth/login',
      { username, password },
    );
    this.saveStoredToken(res.token);
    this.currentUser = res.user;
    return res.user;
  }

  public clearLocalSession(): void {
    this.saveStoredToken(null);
    this.currentUser = null;
  }

  public async logout(): Promise<void> {
    try {
      await this.requestJson<{ ok: boolean }>('POST', '/api/auth/logout');
    } catch {
      // clear local session even if server already expired it
    } finally {
      this.clearLocalSession();
    }
  }

  public async changeOwnPassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.requestJson<{ ok: boolean }>('POST', '/api/auth/password', {
      currentPassword,
      newPassword,
    });
  }

  public async listRooms(): Promise<MultiplayerRoomSummary[]> {
    const res = await this.requestJson<{ rooms: MultiplayerRoomSummary[] }>('GET', '/api/rooms');
    return res.rooms;
  }

  // ---- Per-User Profile, Training PBs & Leaderboard API ----

  public async fetchProfile(): Promise<UserProfileData> {
    const res = await this.requestJson<{ profile: UserProfileData }>('GET', '/api/profile');
    return res.profile;
  }

  public async savePreferences(preferences: UserPreferences): Promise<UserProfileData> {
    const res = await this.requestJson<{ profile: UserProfileData }>(
      'PUT',
      '/api/profile/preferences',
      { preferences },
    );
    return res.profile;
  }

  public async recordTrainingPB(record: {
    scenarioId: string;
    bestTimeSec: number;
    medal: MedalTier;
    attempts?: number;
    updatedAt?: string;
  }): Promise<UserProfileData> {
    const res = await this.requestJson<{ profile: UserProfileData }>(
      'POST',
      '/api/profile/training',
      record,
    );
    return res.profile;
  }

  public async syncTrainingPBs(
    trainingPBs: Record<string, Partial<TrainingPBRecord>>,
  ): Promise<UserProfileData> {
    const res = await this.requestJson<{ profile: UserProfileData }>(
      'POST',
      '/api/profile/training',
      { trainingPBs },
    );
    return res.profile;
  }

  public async clearTrainingPBs(): Promise<UserProfileData> {
    const res = await this.requestJson<{ profile: UserProfileData }>(
      'DELETE',
      '/api/profile/training',
    );
    return res.profile;
  }

  public async fetchLeaderboard(): Promise<LeaderboardResponse> {
    return this.requestJson<LeaderboardResponse>('GET', '/api/leaderboard');
  }

  // ---- Admin API ----

  public async adminListUsers(): Promise<AuthUserSnapshot[]> {
    const res = await this.requestJson<{ users: AuthUserSnapshot[] }>('GET', '/api/admin/users');
    return res.users;
  }

  public async adminCreateUser(input: {
    username: string;
    displayName: string;
    password: string;
    role: UserRole;
  }): Promise<AuthUserSnapshot> {
    const res = await this.requestJson<{ user: AuthUserSnapshot }>('POST', '/api/admin/users', input);
    return res.user;
  }

  public async adminUpdateUser(
    userId: string,
    patch: {
      displayName?: string;
      role?: UserRole;
      enabled?: boolean;
      password?: string;
    },
  ): Promise<AuthUserSnapshot> {
    const res = await this.requestJson<{ user: AuthUserSnapshot }>(
      'PATCH',
      `/api/admin/users/${encodeURIComponent(userId)}`,
      patch,
    );
    return res.user;
  }

  public async adminDeleteUser(userId: string): Promise<void> {
    await this.requestJson<{ ok: boolean }>(
      'DELETE',
      `/api/admin/users/${encodeURIComponent(userId)}`,
    );
  }

  public async adminListRooms(): Promise<AdminRoomsResponse> {
    return this.requestJson<AdminRoomsResponse>('GET', '/api/admin/rooms');
  }

  public async adminCloseRoom(code: string): Promise<void> {
    await this.requestJson<{ ok: boolean }>(
      'DELETE',
      `/api/admin/rooms/${encodeURIComponent(code)}`,
    );
  }

  public async adminListProgress(): Promise<AdminDriverProgress[]> {
    const res = await this.requestJson<{ drivers: AdminDriverProgress[] }>(
      'GET',
      '/api/admin/progress',
    );
    return res.drivers;
  }
}
