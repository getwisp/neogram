import { useRef, useState } from 'react';
import {
  Archive,
  Bell,
  BellOff,
  Bookmark,
  Camera,
  Check,
  Eye,
  EyeOff,
  Keyboard,
  Layers,
  Lock,
  Palette,
  Pencil,
  Plus,
  Server,
  ShieldCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getFontMeta, getThemeMeta } from '../config/appearance';
import { DEMO_ONLY } from '../config/hosting';
import {
  getBrowserNotificationPermission,
  playNotificationChime,
  requestBrowserNotificationPermission,
} from '../services/notifications';
import { useChatStore } from '../store/useChatStore';
import type { ThemeMode } from '../types/matrix';
import { Avatar } from './Avatar';

const QUICK_THEMES: { id: ThemeMode; label: string; bg: string }[] = [
  { id: 'night', label: 'Night', bg: 'linear-gradient(135deg, #212121 50%, #8774e1 50%)' },
  { id: 'day', label: 'Day', bg: 'linear-gradient(135deg, #ffffff 50%, #3390ec 50%)' },
  { id: 'tinted', label: 'Tinted', bg: 'linear-gradient(135deg, #17212b 50%, #5288c1 50%)' },
  { id: 'gruvbox-dark', label: 'Gruvbox', bg: 'linear-gradient(135deg, #282828 50%, #fe8019 50%)' },
  { id: 'solarized-dark', label: 'Sol Dark', bg: 'linear-gradient(135deg, #002b36 50%, #268bd2 50%)' },
  { id: 'catppuccin-mocha', label: 'Mocha', bg: 'linear-gradient(135deg, #1e1e2e 50%, #cba6f7 50%)' },
];

export function LeftDrawer() {
  const open = useChatStore((s) => s.leftDrawerOpen);
  const setOpen = useChatStore((s) => s.setLeftDrawerOpen);
  const currentUserId = useChatStore((s) => s.currentUserId);
  const session = useChatStore((s) => s.session);
  const security = useChatStore((s) => s.security);
  const rooms = useChatStore((s) => s.rooms);
  const users = useChatStore((s) => s.users);
  const showToast = useChatStore((s) => s.showToast);
  const theme = useChatStore((s) => s.theme);
  const fontFamily = useChatStore((s) => s.fontFamily);
  const setTheme = useChatStore((s) => s.setTheme);
  const selectRoom = useChatStore((s) => s.selectRoom);
  const setShowArchived = useChatStore((s) => s.setShowArchived);
  const setNewChatOpen = useChatStore((s) => s.setNewChatOpen);
  const setNewChatMode = useChatStore((s) => s.setNewChatMode);
  const setAppearanceOpen = useChatStore((s) => s.setAppearanceOpen);
  const setLoginModalOpen = useChatStore((s) => s.setLoginModalOpen);
  const setSecurityModalOpen = useChatStore((s) => s.setSecurityModalOpen);
  const setShortcutsOpen = useChatStore((s) => s.setShortcutsOpen);
  const openUserProfile = useChatStore((s) => s.openUserProfile);
  const setMyProfile = useChatStore((s) => s.setMyProfile);
  const notificationPrefs = useChatStore((s) => s.notificationPrefs);
  const setNotificationPrefs = useChatStore((s) => s.setNotificationPrefs);

  const [permState, setPermState] = useState(() => getBrowserNotificationPermission());
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileNameDraft, setProfileNameDraft] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;
  const me = users[currentUserId];
  const activeThemeMeta = getThemeMeta(theme);
  const activeFontMeta = getFontMeta(fontFamily);

  const handleToggleDesktopNotif = async () => {
    if (permState === 'unsupported') {
      showToast('This browser does not support desktop notifications');
      return;
    }
    if (notificationPrefs.desktopEnabled && permState === 'granted') {
      setNotificationPrefs({ desktopEnabled: false });
      showToast('Desktop notifications paused');
      return;
    }
    const nextPerm = await requestBrowserNotificationPermission();
    setPermState(nextPerm);
    if (nextPerm === 'granted') {
      setNotificationPrefs({ desktopEnabled: true });
      showToast('Desktop notifications enabled');
    } else if (nextPerm === 'denied') {
      setNotificationPrefs({ desktopEnabled: false });
      showToast('Notifications blocked in browser site settings');
    }
  };

  return (
    <div
      className="drawer-scrim"
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Main navigation"
    >
      <div className="left-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="left-drawer-profile">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <button
              type="button"
              style={{ borderRadius: '50%' }}
              onClick={() => {
                setOpen(false);
                openUserProfile(currentUserId);
              }}
              title="View your profile"
              aria-label="View your profile"
            >
              <Avatar
                name={me?.displayName ?? 'You'}
                colorIndex={me?.avatarColor ?? 4}
                size={56}
                online
                avatarMxcUrl={me?.avatarMxcUrl}
                avatarUrl={me?.avatarUrl}
              />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setOpen(false)}
              aria-label="Close menu"
            >
              <X size={20} />
            </button>
          </div>
          <div>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                setSavingProfile(true);
                try {
                  await setMyProfile({ avatarFile: file });
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Unable to update avatar');
                } finally {
                  setSavingProfile(false);
                }
              }}
            />
            {editingProfile ? (
              <form
                className="drawer-profile-edit"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!profileNameDraft.trim() || savingProfile) return;
                  setSavingProfile(true);
                  try {
                    await setMyProfile({ displayName: profileNameDraft.trim() });
                    setEditingProfile(false);
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Unable to update display name');
                  } finally {
                    setSavingProfile(false);
                  }
                }}
              >
                <input
                  type="text"
                  className="info-edit-input"
                  value={profileNameDraft}
                  onChange={(e) => setProfileNameDraft(e.target.value)}
                  placeholder="Display name"
                  autoFocus
                  disabled={savingProfile}
                />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="pill-action-btn"
                    style={{ fontSize: 11.5, padding: '3px 8px' }}
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={savingProfile}
                  >
                    <Camera size={12} /> Photo
                  </button>
                  <button
                    type="button"
                    className="pill-action-btn"
                    style={{ fontSize: 11.5, padding: '3px 8px' }}
                    onClick={() => setEditingProfile(false)}
                    disabled={savingProfile}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="pill-action-btn primary"
                    style={{ fontSize: 11.5, padding: '3px 8px' }}
                    disabled={savingProfile || !profileNameDraft.trim()}
                  >
                    <Check size={12} /> Save
                  </button>
                </div>
              </form>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>
                    {me?.displayName ?? (session ? session.userId.split(':')[0].replace(/^@/, '') : 'You')}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    {session ? session.userId : currentUserId}
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 30, height: 30 }}
                  title="Edit display name & avatar"
                  aria-label="Edit display name and avatar"
                  onClick={() => {
                    setProfileNameDraft(
                      me?.displayName ??
                        (session ? session.userId.split(':')[0].replace(/^@/, '') : '')
                    );
                    setEditingProfile(true);
                  }}
                >
                  <Pencil size={14} />
                </button>
              </div>
            )}
          </div>
          {DEMO_ONLY ? (
            <div className="demo-pill">
              <Server size={13} />
              Demo Mode
            </div>
          ) : (
            <button
              type="button"
              className={`demo-pill ${session ? 'connected' : ''}`}
              onClick={() => {
                setLoginModalOpen(true);
                setOpen(false);
              }}
            >
              <Server size={13} />
              {session ? `Signed in · ${session.serverName}` : 'Demo Mode · Sign in to Matrix'}
            </button>
          )}
        </div>

        <div style={{ padding: '8px 10px', flex: 1, overflowY: 'auto' }}>
          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              const savedRoom = rooms.find((r) => r.roomKind === 'saved');
              if (savedRoom) {
                selectRoom(savedRoom.roomId);
              } else {
                showToast('No Saved Messages room found yet');
              }
              setOpen(false);
            }}
          >
            <Bookmark size={18} color="var(--accent)" />
            Saved Messages
          </button>

          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              setShowArchived(true);
              setOpen(false);
            }}
          >
            <Archive size={18} color="var(--text-secondary)" />
            Archived Chats
          </button>

          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              setNewChatOpen(true);
              setOpen(false);
            }}
          >
            <Plus size={18} color="var(--text-secondary)" />
            New DM or Group
          </button>

          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              setNewChatMode('space');
              setNewChatOpen(true);
              setOpen(false);
            }}
          >
            <Layers size={18} color="var(--accent)" />
            New Space
          </button>

          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              setAppearanceOpen(true);
              setOpen(false);
            }}
          >
            <Palette size={18} color="var(--accent)" />
            <div style={{ flex: 1 }}>
              <div>Themes & Fonts</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {activeThemeMeta.shortName} · {activeFontMeta.name}
              </div>
            </div>
          </button>

          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              setShortcutsOpen(true);
              setOpen(false);
            }}
          >
            <Keyboard size={18} color="var(--text-secondary)" />
            Keyboard Shortcuts
          </button>

          {!DEMO_ONLY && (
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                setLoginModalOpen(true);
                setOpen(false);
              }}
            >
              <Server size={18} color="var(--accent)" />
              <div style={{ flex: 1 }}>
                <div>{session ? 'Matrix Session' : 'Sign in to Matrix'}</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {session ? `${session.serverName} · ${session.deviceId}` : 'Homeserver discovery & login'}
                </div>
              </div>
            </button>
          )}

          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              setSecurityModalOpen(true);
              setOpen(false);
            }}
          >
            <ShieldCheck size={18} color={security.deviceVerified ? 'var(--success)' : 'var(--accent)'} />
            <div style={{ flex: 1 }}>
              <div>Encryption &amp; Verification</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {security.deviceVerified
                  ? 'Verified · 4S Key Backup active'
                  : DEMO_ONLY
                  ? 'Verify with Emojis'
                  : 'Verify with Emojis or Recovery Key'}
              </div>
            </div>
          </button>

          <div className="drawer-notif-section">
            <div className="drawer-section-label">Notifications</div>
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => void handleToggleDesktopNotif()}
            >
              {notificationPrefs.desktopEnabled && permState === 'granted' ? (
                <Bell size={17} color="var(--accent)" />
              ) : (
                <BellOff size={17} color="var(--text-secondary)" />
              )}
              <span style={{ flex: 1 }}>Desktop Alerts</span>
              <span
                className={`drawer-status-pill ${
                  notificationPrefs.desktopEnabled && permState === 'granted'
                    ? 'on'
                    : permState === 'denied'
                    ? 'blocked'
                    : ''
                }`}
              >
                {permState === 'unsupported'
                  ? 'N/A'
                  : permState === 'denied'
                  ? 'Blocked'
                  : notificationPrefs.desktopEnabled && permState === 'granted'
                  ? 'On'
                  : permState === 'default'
                  ? 'Enable'
                  : 'Off'}
              </span>
            </button>

            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                const next = !notificationPrefs.soundEnabled;
                setNotificationPrefs({ soundEnabled: next });
                if (next) playNotificationChime();
              }}
            >
              {notificationPrefs.soundEnabled ? (
                <Volume2 size={17} color="var(--accent)" />
              ) : (
                <VolumeX size={17} color="var(--text-secondary)" />
              )}
              <span style={{ flex: 1 }}>Message Sound</span>
              <span className={`drawer-status-pill ${notificationPrefs.soundEnabled ? 'on' : ''}`}>
                {notificationPrefs.soundEnabled ? 'On' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              className="menu-item-btn"
              onClick={() =>
                setNotificationPrefs({ showPreview: !notificationPrefs.showPreview })
              }
            >
              {notificationPrefs.showPreview ? (
                <Eye size={17} color="var(--text-secondary)" />
              ) : (
                <EyeOff size={17} color="var(--text-secondary)" />
              )}
              <span style={{ flex: 1 }}>Message Previews</span>
              <span className={`drawer-status-pill ${notificationPrefs.showPreview ? 'on' : ''}`}>
                {notificationPrefs.showPreview ? 'On' : 'Hidden'}
              </span>
            </button>
          </div>

          <div
            style={{
              marginTop: 14,
              paddingTop: 12,
              borderTop: '1px solid var(--border-subtle)',
            }}
          >
            <div
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: 'var(--text-secondary)',
                padding: '0 14px 2px',
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span>Quick Themes</span>
              <button
                type="button"
                style={{ fontSize: 11.5, color: 'var(--accent)', fontWeight: 600, textTransform: 'none' }}
                onClick={() => {
                  setAppearanceOpen(true);
                  setOpen(false);
                }}
              >
                All 11 →
              </button>
            </div>
            <div className="theme-switcher">
              {QUICK_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`theme-option ${theme === t.id ? 'active' : ''}`}
                  onClick={() => setTheme(t.id)}
                  aria-pressed={theme === t.id}
                >
                  <span className="theme-swatch" style={{ background: t.bg }} />
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div
          style={{
            padding: '12px 18px',
            borderTop: '1px solid var(--border-subtle)',
            fontSize: 12,
            color: 'var(--text-muted)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span>Neogram v0.1 UX</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Lock size={12} /> Megolm-ready
          </span>
        </div>
      </div>
    </div>
  );
}
