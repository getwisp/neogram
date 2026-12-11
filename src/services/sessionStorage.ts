import type { UserId } from '../types/matrix';

export interface MatrixSession {
  baseUrl: string;
  serverName: string;
  userId: UserId;
  accessToken: string;
  deviceId: string;
  specVersions: string[];
  loggedInAt: number;
}

const SESSION_STORAGE_KEY = 'neogram:matrixSession:v1';
const PENDING_SSO_BASE_URL_KEY = 'neogram:pendingSsoBaseUrl:v1';

export function loadMatrixSession(): MatrixSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MatrixSession>;
    if (
      typeof parsed.baseUrl === 'string' &&
      typeof parsed.userId === 'string' &&
      typeof parsed.accessToken === 'string' &&
      typeof parsed.deviceId === 'string'
    ) {
      return {
        baseUrl: parsed.baseUrl,
        serverName: parsed.serverName ?? new URL(parsed.baseUrl).host,
        userId: parsed.userId as UserId,
        accessToken: parsed.accessToken,
        deviceId: parsed.deviceId,
        specVersions: Array.isArray(parsed.specVersions) ? parsed.specVersions : [],
        loggedInAt: typeof parsed.loggedInAt === 'number' ? parsed.loggedInAt : Date.now(),
      };
    }
  } catch {
    // ignore corrupted storage
  }
  return null;
}

export function saveMatrixSession(session: MatrixSession): void {
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

export function clearMatrixSession(): void {
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function setPendingSsoServer(baseUrl: string, serverName: string): void {
  try {
    sessionStorage.setItem(PENDING_SSO_BASE_URL_KEY, JSON.stringify({ baseUrl, serverName }));
  } catch {
    // ignore
  }
}

export function consumePendingSsoServer(): { baseUrl: string; serverName: string } | null {
  try {
    const raw = sessionStorage.getItem(PENDING_SSO_BASE_URL_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_SSO_BASE_URL_KEY);
    return JSON.parse(raw) as { baseUrl: string; serverName: string };
  } catch {
    return null;
  }
}
