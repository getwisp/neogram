import { useRef, useState } from 'react';
import {
  Archive,
  Bookmark,
  Camera,
  Check,
  Layers,
  Moon,
  Pencil,
  Plus,
  Server,
  Settings,
  X,
} from 'lucide-react';
import { THEME_CATALOG, getThemeMeta } from '../config/appearance';
import { DEMO_ONLY } from '../config/hosting';
import { haptic } from '../services/haptics';
import { useChatStore } from '../store/useChatStore';
import type { ThemeMode } from '../types/matrix';
import { Avatar } from './Avatar';

const NIGHT_MODE_THEMES_KEY = 'neogram:nightModeThemes:v1';

/**
 * The dark theme Night Mode turns on, or the light one it goes back to: the one last used of that
 * kind, so a Gruvbox fan who turns Night Mode off and on again gets Gruvbox back, not Night
 */
function lastThemeOfKind(dark: boolean): ThemeMode {
  try {
    const saved = JSON.parse(localStorage.getItem(NIGHT_MODE_THEMES_KEY) ?? '{}') as Record<string, unknown>;
    const id = saved[dark ? 'dark' : 'light'];
    const meta = THEME_CATALOG.find((t) => t.id === id);
    if (meta && meta.isDark === dark) return meta.id;
  } catch {
    // ignore storage errors
  }
  return dark ? 'night' : 'day';
}

function rememberTheme(theme: ThemeMode) {
  try {
    const saved = JSON.parse(localStorage.getItem(NIGHT_MODE_THEMES_KEY) ?? '{}') as Record<string, unknown>;
    saved[getThemeMeta(theme).isDark ? 'dark' : 'light'] = theme;
    localStorage.setItem(NIGHT_MODE_THEMES_KEY, JSON.stringify(saved));
  } catch {
    // ignore storage errors
  }
}

/**
 * Telegram's side menu: the profile, the places to go and Settings, where every setting lives
 * (SettingsModal.tsx), plus Night Mode as a switch
 */
export function LeftDrawer() {
  const open = useChatStore((s) => s.leftDrawerOpen);
  const setOpen = useChatStore((s) => s.setLeftDrawerOpen);
  const currentUserId = useChatStore((s) => s.currentUserId);
  const session = useChatStore((s) => s.session);
  const rooms = useChatStore((s) => s.rooms);
  const users = useChatStore((s) => s.users);
  const showToast = useChatStore((s) => s.showToast);
  const theme = useChatStore((s) => s.theme);
  const setTheme = useChatStore((s) => s.setTheme);
  const selectRoom = useChatStore((s) => s.selectRoom);
  const setShowArchived = useChatStore((s) => s.setShowArchived);
  const setNewChatOpen = useChatStore((s) => s.setNewChatOpen);
  const setNewChatMode = useChatStore((s) => s.setNewChatMode);
  const setSettingsOpen = useChatStore((s) => s.setSettingsOpen);
  const setLoginModalOpen = useChatStore((s) => s.setLoginModalOpen);
  const openUserProfile = useChatStore((s) => s.openUserProfile);
  const setMyProfile = useChatStore((s) => s.setMyProfile);

  const [editingProfile, setEditingProfile] = useState(false);
  const [profileNameDraft, setProfileNameDraft] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;
  const me = users[currentUserId];
  const nightMode = getThemeMeta(theme).isDark;

  const toggleNightMode = () => {
    rememberTheme(theme);
    setTheme(lastThemeOfKind(!nightMode));
    haptic('tick');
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
              setSettingsOpen(true);
              setOpen(false);
            }}
          >
            <Settings size={18} color="var(--text-secondary)" />
            Settings
          </button>

          <button
            type="button"
            className="menu-item-btn"
            role="switch"
            aria-checked={nightMode}
            onClick={toggleNightMode}
          >
            <Moon size={18} color="var(--text-secondary)" />
            <span style={{ flex: 1 }}>Night Mode</span>
            <span className={`settings-switch${nightMode ? ' on' : ''}`} aria-hidden="true" />
          </button>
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
          <span>Neogram 0.1</span>
        </div>
      </div>
    </div>
  );
}
