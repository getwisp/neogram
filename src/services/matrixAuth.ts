import type { UserId } from '../types/matrix';
import type { MatrixSession } from './sessionStorage';

export interface LoginFlowInfo {
  type: string;
  identityProviders?: { id: string; name: string }[];
}

export interface DiscoveredHomeserver {
  serverName: string;
  baseUrl: string;
  discoveredViaWellKnown: boolean;
  specVersions: string[];
  latestSpecVersion: string;
  supportsSlidingSync: boolean;
  supportsImagePacks: boolean;
  flows: LoginFlowInfo[];
  supportsPassword: boolean;
  supportsSso: boolean;
}

interface MatrixErrorBody {
  errcode?: string;
  error?: string;
}

export class MatrixAuthError extends Error {
  readonly errcode?: string;
  readonly status?: number;

  constructor(message: string, errcode?: string, status?: number) {
    super(message);
    this.name = 'MatrixAuthError';
    this.errcode = errcode;
    this.status = status;
  }
}

function normalizeServerInput(rawInput: string): { serverName: string; candidateUrl: string } {
  let trimmed = rawInput.trim();
  if (!trimmed) {
    throw new MatrixAuthError('Please enter a homeserver domain or URL.');
  }

  // Allow users to paste a full Matrix ID like @alice:example.org
  if (trimmed.startsWith('@') && trimmed.includes(':')) {
    trimmed = trimmed.slice(trimmed.indexOf(':') + 1);
  }

  const hasProtocol = /^https?:\/\//i.test(trimmed);
  const url = new URL(hasProtocol ? trimmed : `https://${trimmed}`);
  const cleanBase = url.origin + url.pathname.replace(/\/+$/, '');
  return {
    serverName: url.host,
    candidateUrl: cleanBase,
  };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 10_000
): Promise<{ ok: boolean; status: number; data: T }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    const text = await res.text();
    let data = {} as T;
    if (text) {
      try {
        data = JSON.parse(text) as T;
      } catch {
        throw new MatrixAuthError(`Unexpected non-JSON response from ${url} (HTTP ${res.status}).`, undefined, res.status);
      }
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    if (err instanceof MatrixAuthError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new MatrixAuthError('Connection timed out while contacting the homeserver.');
    }
    throw new MatrixAuthError(
      'Could not reach homeserver. Check the domain, HTTPS certificate, or CORS headers.'
    );
  } finally {
    window.clearTimeout(timer);
  }
}

function compareSpecVersion(a: string, b: string): number {
  const parse = (v: string) => {
    const m = /^v(\d+)\.(\d+)/.exec(v);
    return m ? [Number(m[1]), Number(m[2])] : [0, 0];
  };
  const [aMaj, aMin] = parse(a);
  const [bMaj, bMin] = parse(b);
  return aMaj !== bMaj ? aMaj - bMaj : aMin - bMin;
}

/**
 * Performs standard Matrix `.well-known/matrix/client` discovery,
 * then queries `/_matrix/client/versions` and `/_matrix/client/v3/login`.
 */
export async function discoverHomeserver(rawServerInput: string): Promise<DiscoveredHomeserver> {
  const { serverName, candidateUrl } = normalizeServerInput(rawServerInput);

  let baseUrl = candidateUrl;
  let discoveredViaWellKnown = false;

  // Step 1: Try .well-known/matrix/client (best-effort; fallback to candidateUrl)
  try {
    const wk = await fetchJsonWithTimeout<{
      'm.homeserver'?: { base_url?: string };
    }>(`${candidateUrl}/.well-known/matrix/client`, undefined, 5_000);
    const resolved = wk.ok ? wk.data['m.homeserver']?.base_url : undefined;
    if (resolved && /^https?:\/\//i.test(resolved)) {
      baseUrl = resolved.replace(/\/+$/, '');
      discoveredViaWellKnown = true;
    }
  } catch {
    // .well-known is optional or may fail CORS; fall back directly to candidateUrl
  }

  // Step 2: Fetch /_matrix/client/versions
  const versionsRes = await fetchJsonWithTimeout<
    {
      versions?: string[];
      unstable_features?: Record<string, boolean>;
    } & MatrixErrorBody
  >(`${baseUrl}/_matrix/client/versions`);

  if (!versionsRes.ok || !Array.isArray(versionsRes.data.versions)) {
    throw new MatrixAuthError(
      versionsRes.data.error ?? `Not a valid Matrix homeserver at ${baseUrl}.`,
      versionsRes.data.errcode,
      versionsRes.status
    );
  }

  const versions = versionsRes.data.versions;
  const unstable = versionsRes.data.unstable_features ?? {};
  const sortedSpec = [...versions].filter((v) => v.startsWith('v')).sort(compareSpecVersion);
  const latestSpecVersion = sortedSpec[sortedSpec.length - 1] ?? versions[versions.length - 1] ?? 'unknown';

  const supportsSlidingSync =
    Boolean(unstable['org.matrix.simplified_msc3575']) ||
    Boolean(unstable['org.matrix.msc4186']) ||
    compareSpecVersion(latestSpecVersion, 'v1.13') >= 0;

  const supportsImagePacks =
    Boolean(unstable['im.ponies.room_emotes']) ||
    compareSpecVersion(latestSpecVersion, 'v1.19') >= 0;

  // Step 3: Fetch /_matrix/client/v3/login supported flows
  const loginRes = await fetchJsonWithTimeout<
    {
      flows?: {
        type: string;
        identity_providers?: { id: string; name: string }[];
      }[];
    } & MatrixErrorBody
  >(`${baseUrl}/_matrix/client/v3/login`);

  if (!loginRes.ok) {
    throw new MatrixAuthError(
      loginRes.data.error ?? 'Could not query login flows from homeserver.',
      loginRes.data.errcode,
      loginRes.status
    );
  }

  const flows: LoginFlowInfo[] = (loginRes.data.flows ?? []).map((f) => ({
    type: f.type,
    identityProviders: f.identity_providers,
  }));

  return {
    serverName,
    baseUrl,
    discoveredViaWellKnown,
    specVersions: versions,
    latestSpecVersion,
    supportsSlidingSync,
    supportsImagePacks,
    flows,
    supportsPassword: flows.some((f) => f.type === 'm.login.password'),
    supportsSso: flows.some((f) => f.type === 'm.login.sso'),
  };
}

export async function loginWithPassword(params: {
  baseUrl: string;
  serverName: string;
  specVersions: string[];
  username: string;
  password: string;
  deviceDisplayName?: string;
}): Promise<MatrixSession> {
  const user = params.username.trim();
  if (!user || !params.password) {
    throw new MatrixAuthError('Enter both your Matrix username and password.');
  }

  const res = await fetchJsonWithTimeout<
    {
      user_id?: string;
      access_token?: string;
      device_id?: string;
      well_known?: { 'm.homeserver'?: { base_url?: string } };
    } & MatrixErrorBody
  >(`${params.baseUrl}/_matrix/client/v3/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'm.login.password',
      identifier: {
        type: 'm.id.user',
        user,
      },
      password: params.password,
      initial_device_display_name: params.deviceDisplayName?.trim() || 'Neogram Web',
    }),
  });

  if (!res.ok || !res.data.access_token || !res.data.user_id || !res.data.device_id) {
    throw new MatrixAuthError(
      res.data.error ?? 'Sign in failed. Double-check your username and password.',
      res.data.errcode,
      res.status
    );
  }

  const resolvedBase = res.data.well_known?.['m.homeserver']?.base_url?.replace(/\/+$/, '') || params.baseUrl;

  return {
    baseUrl: resolvedBase,
    serverName: params.serverName,
    userId: res.data.user_id as UserId,
    accessToken: res.data.access_token,
    deviceId: res.data.device_id,
    specVersions: params.specVersions,
    loggedInAt: Date.now(),
  };
}

export function buildSsoRedirectUrl(baseUrl: string, idpId?: string): string {
  const redirectTarget = `${window.location.origin}${window.location.pathname}`;
  const path = idpId
    ? `/_matrix/client/v3/login/sso/redirect/${encodeURIComponent(idpId)}`
    : '/_matrix/client/v3/login/sso/redirect';
  return `${baseUrl}${path}?redirectUrl=${encodeURIComponent(redirectTarget)}`;
}

export async function loginWithSsoToken(params: {
  baseUrl: string;
  serverName: string;
  token: string;
}): Promise<MatrixSession> {
  const res = await fetchJsonWithTimeout<
    {
      user_id?: string;
      access_token?: string;
      device_id?: string;
    } & MatrixErrorBody
  >(`${params.baseUrl}/_matrix/client/v3/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'm.login.token',
      token: params.token,
      initial_device_display_name: 'Neogram Web',
    }),
  });

  if (!res.ok || !res.data.access_token || !res.data.user_id || !res.data.device_id) {
    throw new MatrixAuthError(
      res.data.error ?? 'SSO token exchange failed.',
      res.data.errcode,
      res.status
    );
  }

  return {
    baseUrl: params.baseUrl,
    serverName: params.serverName,
    userId: res.data.user_id as UserId,
    accessToken: res.data.access_token,
    deviceId: res.data.device_id,
    specVersions: [],
    loggedInAt: Date.now(),
  };
}

export async function loginWithAccessToken(params: {
  baseUrl: string;
  serverName: string;
  specVersions: string[];
  accessToken: string;
}): Promise<MatrixSession> {
  const token = params.accessToken.trim();
  if (!token) {
    throw new MatrixAuthError('Paste a valid Matrix access token.');
  }

  const res = await fetchJsonWithTimeout<
    {
      user_id?: string;
      device_id?: string;
    } & MatrixErrorBody
  >(`${params.baseUrl}/_matrix/client/v3/account/whoami`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!res.ok || !res.data.user_id) {
    throw new MatrixAuthError(
      res.data.error ?? 'Access token was rejected by /account/whoami.',
      res.data.errcode,
      res.status
    );
  }

  return {
    baseUrl: params.baseUrl,
    serverName: params.serverName,
    userId: res.data.user_id as UserId,
    accessToken: token,
    deviceId: res.data.device_id ?? 'NEOGRAM_TOKEN',
    specVersions: params.specVersions,
    loggedInAt: Date.now(),
  };
}

export async function logoutMatrixSession(session: MatrixSession): Promise<void> {
  try {
    await fetchJsonWithTimeout(
      `${session.baseUrl}/_matrix/client/v3/logout`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
      5_000
    );
  } catch {
    // Even if the server is offline or token already expired, local session cleanup proceeds
  }
}
