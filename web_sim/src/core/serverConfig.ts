import type { SessionMode } from './types';

export interface InjectedServerBootstrap {
  enabled: boolean;
  authEnabled: boolean;
  defaultSessionMode?: SessionMode;
  maxPerSide?: number;
}

declare global {
  interface Window {
    __FRC_SIM_SERVER__?: InjectedServerBootstrap;
  }
}

const CUSTOM_SERVER_STORAGE_KEY = 'frc_sim_custom_server_url';

export interface ResolvedServerConfig {
  /** Whether a sim_server backend (same-origin or configured URL) is available */
  serverEnabled: boolean;
  /** HTTP base URL ("" for same-origin, or "https://host:port") */
  httpBaseUrl: string;
  /** Default session mode on boot */
  defaultSessionMode: SessionMode;
  /** Optional room code from ?room=CODE query parameter */
  initialRoomCode: string | null;
  /** Whether user navigated directly to /admin */
  initialAdminRoute: boolean;
  /** Optional static SHA-256 passcode hash for standalone GitHub Pages deployments */
  staticAccessHash: string | null;
}

export function normalizeServerHttpUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }
  } catch {
    // ignore invalid
  }
  return '';
}

export function getSavedCustomServerUrl(): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    return normalizeServerHttpUrl(window.localStorage.getItem(CUSTOM_SERVER_STORAGE_KEY) || '');
  } catch {
    return '';
  }
}

export function saveCustomServerUrl(url: string): string {
  const normalized = normalizeServerHttpUrl(url);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (normalized) {
        window.localStorage.setItem(CUSTOM_SERVER_STORAGE_KEY, normalized);
      } else {
        window.localStorage.removeItem(CUSTOM_SERVER_STORAGE_KEY);
      }
    }
  } catch {
    // ignore storage failures
  }
  return normalized;
}

export function buildMultiplayerWsUrl(httpBaseUrl: string, token?: string | null, guestName?: string): string {
  let wsBase: string;
  if (httpBaseUrl) {
    const parsed = new URL(httpBaseUrl);
    const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const basePath = parsed.pathname.replace(/\/+$/, '');
    wsBase = `${wsProto}//${parsed.host}${basePath}/ws/multiplayer`;
  } else if (typeof window !== 'undefined' && window.location) {
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    wsBase = `${wsProto}//${window.location.host}/ws/multiplayer`;
  } else {
    wsBase = 'ws://127.0.0.1:8080/ws/multiplayer';
  }

  const params = new URLSearchParams();
  if (token) params.set('token', token);
  if (guestName && guestName.trim()) params.set('name', guestName.trim().slice(0, 24));
  const qs = params.toString();
  return qs ? `${wsBase}?${qs}` : wsBase;
}

export function resolveServerConfig(): ResolvedServerConfig {
  const injected =
    typeof window !== 'undefined' ? window.__FRC_SIM_SERVER__ : undefined;

  const envServerUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? normalizeServerHttpUrl(String(import.meta.env.VITE_SIM_SERVER_URL || ''))
      : '';

  const envDefaultModeRaw =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_DEFAULT_SESSION_MODE || '').toLowerCase()
      : '';

  const envStaticHash =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_STATIC_ACCESS_HASH || '').trim().toLowerCase()
      : '';

  const customSaved = getSavedCustomServerUrl();
  const hasSameOriginServer = Boolean(injected?.enabled);
  const httpBaseUrl = hasSameOriginServer ? '' : envServerUrl || customSaved;
  const serverEnabled = hasSameOriginServer || httpBaseUrl.length > 0;

  let initialRoomCode: string | null = null;
  let initialAdminRoute = false;
  let queryMode: SessionMode | null = null;
  let hasNtQuery = false;

  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room')?.trim().toUpperCase();
    if (roomParam && /^[A-Z0-9]{4,12}$/.test(roomParam)) {
      initialRoomCode = roomParam;
    }
    const modeParam = params.get('mode')?.trim().toLowerCase();
    if (modeParam === 'solo' || modeParam === 'multiplayer' || modeParam === 'nt4') {
      queryMode = modeParam;
    }
    if (params.get('nt')?.trim()) {
      hasNtQuery = true;
    }
    const cleanPath = window.location.pathname.replace(/\/+$/, '');
    if (cleanPath === '/admin' || cleanPath.endsWith('/admin')) {
      initialAdminRoute = true;
    }
  }

  let defaultSessionMode: SessionMode = 'solo';
  if (queryMode) {
    defaultSessionMode = queryMode;
  } else if (initialRoomCode) {
    defaultSessionMode = 'multiplayer';
  } else if (hasNtQuery) {
    defaultSessionMode = 'nt4';
  } else if (
    envDefaultModeRaw === 'solo' ||
    envDefaultModeRaw === 'multiplayer' ||
    envDefaultModeRaw === 'nt4'
  ) {
    defaultSessionMode = envDefaultModeRaw;
  } else if (injected?.defaultSessionMode) {
    defaultSessionMode = injected.defaultSessionMode;
  }

  return {
    serverEnabled,
    httpBaseUrl,
    defaultSessionMode,
    initialRoomCode,
    initialAdminRoute,
    staticAccessHash: /^[a-f0-9]{64}$/.test(envStaticHash) ? envStaticHash : null,
  };
}
