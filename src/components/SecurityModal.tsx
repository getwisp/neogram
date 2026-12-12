import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Laptop,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import { DEMO_ONLY } from '../config/hosting';
import { useChatStore } from '../store/useChatStore';

type SecurityTab = 'overview' | 'recovery' | 'devices';

export function SecurityModal() {
  const open = useChatStore((s) => s.securityModalOpen);
  const setOpen = useChatStore((s) => s.setSecurityModalOpen);
  const adapterMode = useChatStore((s) => s.adapterMode);
  const security = useChatStore((s) => s.security);
  const activeVerification = useChatStore((s) => s.activeVerification);

  const refreshSecurityStatus = useChatStore((s) => s.refreshSecurityStatus);
  const unlockWithRecoveryKey = useChatStore((s) => s.unlockWithRecoveryKey);
  const setupRecoveryKey = useChatStore((s) => s.setupRecoveryKey);
  const startSelfVerification = useChatStore((s) => s.startSelfVerification);
  const acceptVerification = useChatStore((s) => s.acceptVerification);
  const confirmSasMatch = useChatStore((s) => s.confirmSasMatch);
  const mismatchSas = useChatStore((s) => s.mismatchSas);
  const cancelVerification = useChatStore((s) => s.cancelVerification);
  const dismissVerification = useChatStore((s) => s.dismissVerification);
  const showToast = useChatStore((s) => s.showToast);

  const [tab, setTab] = useState<SecurityTab>('overview');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      void refreshSecurityStatus();
    }
  }, [open, refreshSecurityStatus]);

  if (!open) return null;

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await unlockWithRecoveryKey(recoveryInput);
      setRecoveryInput('');
      setTab('overview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlock with recovery key.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateKey = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await setupRecoveryKey(newPassphrase || undefined);
      setGeneratedKey(res.encodedRecoveryKey);
      setNewPassphrase('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to set up 4S secret storage.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Encryption and Device Verification"
    >
      <div className="security-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {security.deviceVerified ? (
              <ShieldCheck size={19} color="var(--success)" />
            ) : (
              <ShieldAlert size={19} color="var(--accent)" />
            )}
            Encryption &amp; Verification
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void refreshSecurityStatus()}
              title="Refresh crypto status"
              aria-label="Refresh crypto status"
            >
              <RefreshCw size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setOpen(false)}
              aria-label="Close encryption settings"
            >
              <X size={19} />
            </button>
          </div>
        </div>

        {/* Active Interactive SAS 7-Emoji Verification Flow */}
        {activeVerification ? (
          <div className="login-body">
            <div className="sas-card">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15.5 }}>
                    {activeVerification.isSelfVerification
                      ? 'Verify This Device'
                      : `Verify ${activeVerification.targetDisplayName}`}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    {activeVerification.targetUserId} · Matrix SAS v1
                  </div>
                </div>
                {activeVerification.stage === 'done' && (
                  <CheckCircle2 size={24} color="var(--success)" />
                )}
              </div>

              {activeVerification.stage === 'incoming' && (
                <>
                  <div style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
                    <strong>{activeVerification.targetDisplayName}</strong> wants to verify
                    encryption keys with this device.
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button
                      type="button"
                      className="pill-action-btn danger"
                      onClick={() => void cancelVerification()}
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      className="pill-action-btn primary"
                      onClick={() => void acceptVerification()}
                    >
                      Accept &amp; Compare Emojis
                    </button>
                  </div>
                </>
              )}

              {(activeVerification.stage === 'requested' ||
                activeVerification.stage === 'ready' ||
                activeVerification.stage === 'starting') && (
                <div className="sas-waiting">
                  <Loader2 size={24} className="spin" color="var(--accent)" />
                  <div style={{ fontWeight: 600 }}>Waiting for {activeVerification.targetDisplayName}…</div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    Accept the verification prompt on your other Matrix client to compare emojis.
                  </div>
                  <button
                    type="button"
                    className="pill-action-btn"
                    style={{ marginTop: 6 }}
                    onClick={() => void cancelVerification()}
                  >
                    Cancel
                  </button>
                </div>
              )}

              {(activeVerification.stage === 'show_sas' ||
                activeVerification.stage === 'waiting_confirm') && (
                <>
                  <div style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
                    Confirm that these <strong>7 emojis</strong> appear in the exact same order on{' '}
                    <strong>{activeVerification.targetDisplayName}</strong>:
                  </div>

                  <div className="sas-emoji-grid" role="list" aria-label="Verification emojis">
                    {(activeVerification.emojis ?? []).map((item, i) => (
                      <div key={`${item.name}-${i}`} className="sas-emoji-tile" role="listitem">
                        <span className="sas-emoji-glyph">{item.emoji}</span>
                        <span className="sas-emoji-label">{item.name}</span>
                      </div>
                    ))}
                  </div>

                  {activeVerification.decimals && (
                    <div className="sas-decimals">
                      Decimal fallback:{' '}
                      <code>{activeVerification.decimals.join('  ')}</code>
                    </div>
                  )}

                  {activeVerification.stage === 'waiting_confirm' ? (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '8px 0', color: 'var(--accent)', fontWeight: 600, fontSize: 13.5 }}>
                      <Loader2 size={16} className="spin" /> Waiting for other side to confirm…
                    </div>
                  ) : (
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
                      <button
                        type="button"
                        className="pill-action-btn danger"
                        onClick={() => void mismatchSas()}
                      >
                        They Don&apos;t Match
                      </button>
                      <button
                        type="button"
                        className="pill-action-btn primary"
                        onClick={() => void confirmSasMatch()}
                      >
                        <Check size={15} /> They Match
                      </button>
                    </div>
                  )}
                </>
              )}

              {activeVerification.stage === 'done' && (
                <div className="sas-waiting">
                  <ShieldCheck size={34} color="var(--success)" />
                  <div style={{ fontWeight: 700, fontSize: 16 }}>Verification Complete!</div>
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    {activeVerification.isSelfVerification
                      ? 'This Neogram session is now cross-signed and trusted across your Matrix account.'
                      : `${activeVerification.targetDisplayName} is now cryptographically verified.`}
                  </div>
                  <button
                    type="button"
                    className="pill-action-btn primary"
                    style={{ marginTop: 6 }}
                    onClick={dismissVerification}
                  >
                    Done
                  </button>
                </div>
              )}

              {activeVerification.stage === 'cancelled' && (
                <div className="sas-waiting">
                  <AlertCircle size={30} color="var(--danger)" />
                  <div style={{ fontWeight: 700, fontSize: 15 }}>Verification Cancelled</div>
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    {activeVerification.cancelReason ?? 'The verification request ended.'}
                  </div>
                  <button
                    type="button"
                    className="pill-action-btn"
                    style={{ marginTop: 6 }}
                    onClick={dismissVerification}
                  >
                    Close
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="auth-tabs" style={{ padding: '0 16px' }} role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'overview'}
                className={`search-tab ${tab === 'overview' ? 'active' : ''}`}
                onClick={() => setTab('overview')}
              >
                Overview
              </button>
              {!DEMO_ONLY && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'recovery'}
                  className={`search-tab ${tab === 'recovery' ? 'active' : ''}`}
                  onClick={() => setTab('recovery')}
                >
                  Recovery Key (4S)
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'devices'}
                className={`search-tab ${tab === 'devices' ? 'active' : ''}`}
                onClick={() => setTab('devices')}
              >
                Devices ({security.devices.length})
              </button>
            </div>

            <div className="login-body">
              {error && (
                <div className="auth-error-banner" role="alert">
                  <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{error}</span>
                </div>
              )}

              {tab === 'overview' && (
                <>
                  <div className="session-card">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                      {security.deviceVerified ? (
                        <ShieldCheck size={24} color="var(--success)" />
                      ) : (
                        <ShieldAlert size={24} color="var(--accent)" />
                      )}
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>
                          {security.deviceVerified
                            ? 'This Session Is Verified'
                            : 'Verify This Session'}
                        </div>
                        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                          Device <code>{security.deviceId}</code>
                          {adapterMode === 'mock' ? ' · Interactive Demo Mode' : ' · Rust Vodozemac E2EE'}
                        </div>
                      </div>
                    </div>

                    <div className="security-checks">
                      <StatusRow
                        label="Cross-Signing Identity"
                        ok={security.crossSigningReady}
                        okText="Ready"
                        badText="Not unlocked"
                      />
                      <StatusRow
                        label="4S Secret Storage"
                        ok={security.secretStorageReady}
                        okText="Configured"
                        badText="Not configured"
                      />
                      <StatusRow
                        label="Encrypted Key Backup"
                        ok={security.keyBackupEnabled}
                        okText={
                          security.keyBackupVersion
                            ? `Active (v${security.keyBackupVersion}${
                                security.restoredKeyCount ? ` · ${security.restoredKeyCount} keys restored` : ''
                              })`
                            : 'Active'
                        }
                        badText="Inactive"
                      />
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: DEMO_ONLY ? '1fr' : '1fr 1fr',
                      gap: 8,
                    }}
                  >
                    <button
                      type="button"
                      className="pill-action-btn primary"
                      style={{ justifyContent: 'center', padding: '10px 12px' }}
                      onClick={() => {
                        setError(null);
                        void startSelfVerification().catch((err: unknown) =>
                          setError(err instanceof Error ? err.message : 'Could not start verification')
                        );
                      }}
                    >
                      <Sparkles size={15} /> Verify with Emojis
                    </button>
                    {!DEMO_ONLY && (
                      <button
                        type="button"
                        className="pill-action-btn"
                        style={{ justifyContent: 'center', padding: '10px 12px' }}
                        onClick={() => setTab('recovery')}
                      >
                        <KeyRound size={15} /> Use Recovery Key
                      </button>
                    )}
                  </div>
                </>
              )}

              {tab === 'recovery' && (
                <>
                  <form
                    onSubmit={handleUnlock}
                    className="session-card"
                    style={{ gap: 10 }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                      Unlock Cross-Signing &amp; Restore Key Backup
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      Paste your existing Matrix Security Key (<code>EsT…</code>) or 4S passphrase to
                      verify this session and decrypt historical rooms.
                    </div>
                    <input
                      id="matrix-recovery-key-input"
                      name="matrix-recovery-key-input"
                      type="password"
                      className="modal-input"
                      placeholder="EsT4 xxxx xxxx xxxx … or passphrase"
                      value={recoveryInput}
                      onChange={(e) => setRecoveryInput(e.target.value)}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="submit"
                        className="pill-action-btn primary"
                        disabled={busy || !recoveryInput.trim()}
                      >
                        {busy && <Loader2 size={14} className="spin" />}
                        Unlock &amp; Restore Keys
                      </button>
                    </div>
                  </form>

                  <form
                    onSubmit={handleGenerateKey}
                    className="session-card"
                    style={{ gap: 10 }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                      Set Up / Reset 4S Recovery Key
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      Generate a new Matrix Secret Storage key &amp; Megolm key backup (optional
                      passphrase).
                    </div>
                    <input
                      id="matrix-new-passphrase"
                      name="matrix-new-passphrase"
                      type="password"
                      className="modal-input"
                      placeholder="Optional security passphrase"
                      value={newPassphrase}
                      onChange={(e) => setNewPassphrase(e.target.value)}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button type="submit" className="pill-action-btn" disabled={busy}>
                        {busy && <Loader2 size={14} className="spin" />}
                        Generate New Recovery Key
                      </button>
                    </div>

                    {generatedKey && (
                      <div className="recovery-key-box">
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                          Save this key in your password manager — it unlocks encrypted history:
                        </div>
                        <code className="recovery-key-code">{generatedKey}</code>
                        <button
                          type="button"
                          className="pill-action-btn primary"
                          style={{ marginTop: 8, padding: '5px 11px', fontSize: 12 }}
                          onClick={() => {
                            void navigator.clipboard?.writeText(generatedKey);
                            showToast('Recovery Key copied to clipboard');
                          }}
                        >
                          <Copy size={13} /> Copy Key
                        </button>
                      </div>
                    )}
                  </form>
                </>
              )}

              {tab === 'devices' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {security.devices.map((dev) => (
                    <div key={dev.deviceId} className="device-row">
                      <div className="device-icon">
                        {dev.displayName.toLowerCase().includes('ios') ||
                        dev.displayName.toLowerCase().includes('android') ||
                        dev.displayName.toLowerCase().includes('mobile') ? (
                          <Smartphone size={18} />
                        ) : (
                          <Laptop size={18} />
                        )}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>
                          {dev.displayName}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          <code>{dev.deviceId}</code>
                          {dev.isCurrentDevice ? ' · Current session' : ''}
                        </div>
                      </div>
                      <span
                        className="spec-pill"
                        style={
                          dev.verified
                            ? { background: 'rgba(77, 205, 94, 0.16)', color: 'var(--success)' }
                            : { background: 'var(--bg-chip)', color: 'var(--text-secondary)' }
                        }
                      >
                        {dev.verified ? 'Verified' : 'Unverified'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function StatusRow({
  label,
  ok,
  okText,
  badText,
}: {
  label: string;
  ok: boolean;
  okText: string;
  badText: string;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
      <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
      <span style={{ fontWeight: 600, color: ok ? 'var(--success)' : 'var(--text-muted)' }}>
        {ok ? okText : badText}
      </span>
    </div>
  );
}
