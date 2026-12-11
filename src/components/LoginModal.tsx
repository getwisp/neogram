import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Server,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildSsoRedirectUrl,
  discoverHomeserver,
  loginWithAccessToken,
  loginWithPassword,
  MatrixAuthError,
  type DiscoveredHomeserver,
} from '../services/matrixAuth';
import { setPendingSsoServer } from '../services/sessionStorage';
import { useChatStore } from '../store/useChatStore';

const PRESET_SERVERS = ['matrix.org', 'kde.org', 'mozilla.org'];

type AuthMethod = 'password' | 'sso' | 'token';

export function LoginModal() {
  const open = useChatStore((s) => s.loginModalOpen);
  const setOpen = useChatStore((s) => s.setLoginModalOpen);
  const session = useChatStore((s) => s.session);
  const adapterMode = useChatStore((s) => s.adapterMode);
  const syncState = useChatStore((s) => s.syncState);
  const syncError = useChatStore((s) => s.syncError);
  const cryptoReady = useChatStore((s) => s.cryptoReady);
  const roomCount = useChatStore((s) => s.rooms.length);
  const setSession = useChatStore((s) => s.setSession);
  const signOutSession = useChatStore((s) => s.signOutSession);
  const switchToDemoMode = useChatStore((s) => s.switchToDemoMode);
  const resumeLiveSession = useChatStore((s) => s.resumeLiveSession);
  const setSecurityModalOpen = useChatStore((s) => s.setSecurityModalOpen);

  const [serverInput, setServerInput] = useState('matrix.org');
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredHomeserver | null>(null);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  const [authMethod, setAuthMethod] = useState<AuthMethod>('password');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [deviceName, setDeviceName] = useState('Neogram Web');
  const [accessToken, setAccessToken] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const runDiscovery = async (target: string) => {
    setDiscovering(true);
    setDiscoverError(null);
    setAuthError(null);
    try {
      const info = await discoverHomeserver(target);
      setDiscovered(info);
      // Pick the best supported auth tab automatically
      if (info.supportsPassword) {
        setAuthMethod('password');
      } else if (info.supportsSso) {
        setAuthMethod('sso');
      } else {
        setAuthMethod('token');
      }
      // If user entered a full @user:server MXID into the server field, prefill username too
      const trimmed = target.trim();
      if (trimmed.startsWith('@') && trimmed.includes(':') && !username) {
        setUsername(trimmed);
      }
    } catch (err) {
      setDiscovered(null);
      setDiscoverError(
        err instanceof MatrixAuthError ? err.message : 'Failed to discover Matrix homeserver.'
      );
    } finally {
      setDiscovering(false);
    }
  };

  // Auto-discover default homeserver when modal opens without an active session
  useEffect(() => {
    if (open && !session && !discovered && !discovering) {
      void runDiscovery(serverInput);
    }
  }, [open, session]);

  if (!open) return null;

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!discovered) return;
    setSubmitting(true);
    setAuthError(null);
    try {
      const newSession = await loginWithPassword({
        baseUrl: discovered.baseUrl,
        serverName: discovered.serverName,
        specVersions: discovered.specVersions,
        username,
        password,
        deviceDisplayName: deviceName,
      });
      setSession(newSession);
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof MatrixAuthError ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTokenSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!discovered) return;
    setSubmitting(true);
    setAuthError(null);
    try {
      const newSession = await loginWithAccessToken({
        baseUrl: discovered.baseUrl,
        serverName: discovered.serverName,
        specVersions: discovered.specVersions,
        accessToken,
      });
      setSession(newSession);
      setAccessToken('');
    } catch (err) {
      setAuthError(err instanceof MatrixAuthError ? err.message : 'Token verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSsoLaunch = (idpId?: string) => {
    if (!discovered) return;
    setPendingSsoServer(discovered.baseUrl, discovered.serverName);
    window.location.href = buildSsoRedirectUrl(discovered.baseUrl, idpId);
  };

  const ssoFlow = discovered?.flows.find((f) => f.type === 'm.login.sso');

  return (
    <div
      className="modal-backdrop"
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Connect Matrix Homeserver"
    >
      <div className="login-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Server size={18} color="var(--accent)" />
            {session ? 'Matrix Session' : 'Sign in to Matrix'}
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setOpen(false)}
            aria-label="Close login modal"
          >
            <X size={19} />
          </button>
        </div>

        {session ? (
          <div className="login-body">
            <div className="session-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <CheckCircle2 size={22} color="var(--success)" />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 15.5 }}>{session.userId}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    Authenticated with {session.serverName}
                  </div>
                </div>
              </div>

              <div className="session-meta-grid">
                <div>
                  <div className="session-meta-label">Homeserver Base URL</div>
                  <div className="session-meta-value">{session.baseUrl}</div>
                </div>
                <div>
                  <div className="session-meta-label">Device ID</div>
                  <div className="session-meta-value">
                    <code>{session.deviceId}</code>
                  </div>
                </div>
                <div>
                  <div className="session-meta-label">Sync Engine</div>
                  <div
                    className="session-meta-value"
                    style={{
                      color:
                        adapterMode === 'mock'
                          ? 'var(--text-secondary)'
                          : syncState === 'synced'
                          ? 'var(--success)'
                          : syncState === 'error'
                          ? 'var(--danger)'
                          : 'var(--accent)',
                    }}
                  >
                    {adapterMode === 'mock'
                      ? 'Paused (viewing Demo Mode)'
                      : syncState === 'synced'
                      ? `Live · ${roomCount} rooms synced`
                      : syncState === 'error'
                      ? `Error: ${syncError ?? 'Sync failed'}`
                      : syncState === 'reconnecting'
                      ? 'Reconnecting to homeserver…'
                      : 'Syncing with homeserver…'}
                  </div>
                </div>
                <div>
                  <div className="session-meta-label">Rust WASM E2EE</div>
                  <div className="session-meta-value">
                    {adapterMode === 'mock'
                      ? 'Idle in Demo Mode'
                      : cryptoReady
                      ? 'Active (Megolm v1 · matrix-sdk-crypto-wasm)'
                      : 'Initializing or unavailable'}
                  </div>
                </div>
              </div>
            </div>

            <div className="auth-info-banner">
              <ShieldCheck size={17} color="var(--accent)" style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                Connected via <code>matrix-js-sdk</code> with Rust WASM crypto. You can temporarily
                preview Demo Mode without losing your session.
              </span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="pill-action-btn danger"
                onClick={() => void signOutSession()}
              >
                <LogOut size={15} /> Sign Out
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                {adapterMode === 'live' ? (
                  <button
                    type="button"
                    className="pill-action-btn"
                    onClick={() => {
                      switchToDemoMode();
                      setOpen(false);
                    }}
                  >
                    Demo Mode
                  </button>
                ) : (
                  <button
                    type="button"
                    className="pill-action-btn"
                    onClick={() => {
                      resumeLiveSession();
                      setOpen(false);
                    }}
                  >
                    Resume Live Sync
                  </button>
                )}
                <button
                  type="button"
                  className="pill-action-btn"
                  onClick={() => {
                    setOpen(false);
                    setSecurityModalOpen(true);
                  }}
                >
                  <ShieldCheck size={14} /> Verify / Keys
                </button>
                <button
                  type="button"
                  className="pill-action-btn primary"
                  onClick={() => setOpen(false)}
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="login-body">
            {/* Step 1: Homeserver Discovery */}
            <div className="modal-field">
              <label htmlFor="homeserver-input">Homeserver or Matrix ID</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="homeserver-input"
                  name="homeserver-input"
                  className="modal-input"
                  placeholder="matrix.org or https://chat.example.com"
                  value={serverInput}
                  onChange={(e) => setServerInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void runDiscovery(serverInput);
                    }
                  }}
                />
                <button
                  type="button"
                  className="pill-action-btn"
                  style={{ flexShrink: 0, height: 40, borderRadius: 10 }}
                  onClick={() => void runDiscovery(serverInput)}
                  disabled={discovering}
                >
                  {discovering ? (
                    <Loader2 size={15} className="spin" />
                  ) : (
                    <RefreshCw size={15} />
                  )}
                  Discover
                </button>
              </div>

              <div className="server-presets">
                {PRESET_SERVERS.map((srv) => (
                  <button
                    key={srv}
                    type="button"
                    className={`server-preset-chip ${
                      discovered?.serverName === srv ? 'active' : ''
                    }`}
                    onClick={() => {
                      setServerInput(srv);
                      void runDiscovery(srv);
                    }}
                  >
                    {srv}
                  </button>
                ))}
              </div>
            </div>

            {/* Discovery status card */}
            {discoverError && (
              <div className="auth-error-banner" role="alert">
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{discoverError}</span>
              </div>
            )}

            {discovered && (
              <div className="discovered-card">
                <div className="discovered-top">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <CheckCircle2 size={15} color="var(--success)" />
                    {discovered.baseUrl}
                  </span>
                  <span className="spec-pill">Matrix {discovered.latestSpecVersion}</span>
                </div>
                <div className="discovered-caps">
                  <span>
                    {discovered.discoveredViaWellKnown
                      ? '.well-known resolved'
                      : 'Direct endpoint'}
                  </span>
                  {discovered.supportsSlidingSync && <span>· Sliding Sync</span>}
                  {discovered.supportsImagePacks && <span>· Image Packs</span>}
                  <span>
                    · Flows:{' '}
                    {[
                      discovered.supportsPassword ? 'Password' : null,
                      discovered.supportsSso ? 'SSO' : null,
                    ]
                      .filter(Boolean)
                      .join(', ') || 'Token'}
                  </span>
                </div>
              </div>
            )}

            {/* Step 2: Authentication Methods */}
            {discovered && (
              <>
                <div className="auth-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMethod === 'password'}
                    className={`search-tab ${authMethod === 'password' ? 'active' : ''}`}
                    onClick={() => {
                      setAuthMethod('password');
                      setAuthError(null);
                    }}
                    disabled={!discovered.supportsPassword}
                  >
                    Password
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMethod === 'sso'}
                    className={`search-tab ${authMethod === 'sso' ? 'active' : ''}`}
                    onClick={() => {
                      setAuthMethod('sso');
                      setAuthError(null);
                    }}
                    disabled={!discovered.supportsSso}
                  >
                    SSO
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMethod === 'token'}
                    className={`search-tab ${authMethod === 'token' ? 'active' : ''}`}
                    onClick={() => {
                      setAuthMethod('token');
                      setAuthError(null);
                    }}
                  >
                    Access Token
                  </button>
                </div>

                {authError && (
                  <div className="auth-error-banner" role="alert">
                    <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{authError}</span>
                  </div>
                )}

                {authMethod === 'password' && (
                  <form onSubmit={handlePasswordSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                    <div className="modal-field">
                      <label htmlFor="matrix-username">Username</label>
                      <input
                        id="matrix-username"
                        name="matrix-username"
                        className="modal-input"
                        autoComplete="username"
                        placeholder={`@alice:${discovered.serverName} or alice`}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                      />
                    </div>

                    <div className="modal-field">
                      <label htmlFor="matrix-password">Password</label>
                      <div style={{ position: 'relative' }}>
                        <input
                          id="matrix-password"
                          name="matrix-password"
                          type={showPassword ? 'text' : 'password'}
                          className="modal-input"
                          style={{ paddingRight: 40 }}
                          autoComplete="current-password"
                          placeholder="Enter password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                        />
                        <button
                          type="button"
                          className="password-eye-btn"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                        >
                          {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </div>

                    <div className="modal-field">
                      <label htmlFor="matrix-device-name">Device Name</label>
                      <input
                        id="matrix-device-name"
                        name="matrix-device-name"
                        className="modal-input"
                        value={deviceName}
                        onChange={(e) => setDeviceName(e.target.value)}
                      />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <Lock size={13} color="var(--success)" /> Direct to {discovered.serverName}
                      </span>
                      <button
                        type="submit"
                        className="pill-action-btn primary"
                        disabled={submitting || !username.trim() || !password}
                      >
                        {submitting && <Loader2 size={15} className="spin" />}
                        Sign In
                      </button>
                    </div>
                  </form>
                )}

                {authMethod === 'sso' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
                      Sign in via <strong>{discovered.serverName}</strong> Single Sign-On. You will be
                      redirected back to Neogram with a one-time Matrix login token.
                    </div>
                    {ssoFlow?.identityProviders && ssoFlow.identityProviders.length > 0 ? (
                      ssoFlow.identityProviders.map((idp) => (
                        <button
                          key={idp.id}
                          type="button"
                          className="pill-action-btn primary"
                          style={{ justifyContent: 'center', padding: '10px 14px' }}
                          onClick={() => handleSsoLaunch(idp.id)}
                        >
                          <ExternalLink size={15} /> Continue with {idp.name}
                        </button>
                      ))
                    ) : (
                      <button
                        type="button"
                        className="pill-action-btn primary"
                        style={{ justifyContent: 'center', padding: '10px 14px' }}
                        onClick={() => handleSsoLaunch()}
                      >
                        <ExternalLink size={15} /> Continue with SSO
                      </button>
                    )}
                  </div>
                )}

                {authMethod === 'token' && (
                  <form onSubmit={handleTokenSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                    <div className="modal-field">
                      <label htmlFor="matrix-access-token">Matrix Access Token</label>
                      <input
                        id="matrix-access-token"
                        name="matrix-access-token"
                        type="password"
                        className="modal-input"
                        placeholder="syt_…"
                        value={accessToken}
                        onChange={(e) => setAccessToken(e.target.value)}
                      />
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      Verified directly against <code>/_matrix/client/v3/account/whoami</code>. Useful for
                      OIDC-only homeservers or existing sessions.
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="submit"
                        className="pill-action-btn primary"
                        disabled={submitting || !accessToken.trim()}
                      >
                        {submitting ? <Loader2 size={15} className="spin" /> : <KeyRound size={15} />}
                        Verify &amp; Connect
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
