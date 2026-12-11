import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpCircle,
  AtSign,
  Ban,
  Bell,
  Cable,
  Check,
  ExternalLink,
  FileText,
  Film,
  Info,
  Lock,
  LogOut,
  Pencil,
  ShieldCheck,
  StickyNote,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { triggerBlobDownload, useMatrixMedia } from '../hooks/useMatrixMedia';
import type { MatrixRoom, MatrixTimelineEvent, UserId } from '../types/matrix';
import { findDmPeerId } from '../utils/bridgedAccounts';
import { extractUrls, formatBytes, getRoomSubtitle } from '../utils/format';
import { Avatar } from './Avatar';

function MediaThumbItem({
  ev,
  senderName,
}: {
  ev: MatrixTimelineEvent;
  senderName: string;
}) {
  const setLightbox = useChatStore((s) => s.setLightbox);
  const jumpToEvent = useChatStore((s) => s.jumpToEvent);
  const media = ev.content.media!;
  const isVideo = media.kind === 'video';
  const { url } = useMatrixMedia(
    isVideo
      ? media.thumbnailPreviewUrl || media.thumbnailMxcUrl || media.thumbnailEncryptedFile
        ? {
            previewUrl: media.thumbnailPreviewUrl,
            mxcUrl: media.thumbnailMxcUrl,
            encryptedFile: media.thumbnailEncryptedFile,
            mimeType: media.thumbnailMimeType || 'image/jpeg',
            thumbnail: !media.thumbnailEncryptedFile,
          }
        : null
      : {
          previewUrl: media.previewUrl,
          mxcUrl: media.mxcUrl,
          encryptedFile: media.encryptedFile,
          mimeType: media.mimeType,
          thumbnail: !media.encryptedFile,
        }
  );

  return (
    <button
      type="button"
      className="media-thumb"
      onClick={() => {
        if (isVideo) {
          jumpToEvent(ev.eventId);
          return;
        }
        if (!url) return;
        setLightbox({
          url,
          caption: ev.content.body,
          senderName,
          timestamp: ev.originServerTs,
          filename: media.name,
        });
      }}
    >
      {url ? (
        <img src={url} alt={media.name} />
      ) : (
        <div className="media-placeholder" style={{ height: '100%' }}>
          {isVideo ? <Film size={20} /> : '🖼'}
        </div>
      )}
    </button>
  );
}

interface InfoDrawerProps {
  room: MatrixRoom;
  events: MatrixTimelineEvent[];
}

type InfoTab = 'media' | 'files' | 'links' | 'members';

export function InfoDrawer({ room, events }: InfoDrawerProps) {
  const open = useChatStore((s) => s.infoDrawerOpen);
  const setOpen = useChatStore((s) => s.setInfoDrawerOpen);
  const currentUserId = useChatStore((s) => s.currentUserId);
  const users = useChatStore((s) => s.users);
  const toggleMuteRoom = useChatStore((s) => s.toggleMuteRoom);
  const setContactNote = useChatStore((s) => s.setContactNote);
  const resolveMediaUrl = useChatStore((s) => s.resolveMediaUrl);
  const startUserVerification = useChatStore((s) => s.startUserVerification);
  const openUserProfile = useChatStore((s) => s.openUserProfile);
  const leaveRoom = useChatStore((s) => s.leaveRoom);
  const inviteUser = useChatStore((s) => s.inviteUser);
  const kickUser = useChatStore((s) => s.kickUser);
  const banUser = useChatStore((s) => s.banUser);
  const setRoomName = useChatStore((s) => s.setRoomName);
  const setRoomTopic = useChatStore((s) => s.setRoomTopic);
  const setUpgradeTargetId = useChatStore((s) => s.setUpgradeTargetId);
  const showToast = useChatStore((s) => s.showToast);

  const [tab, setTab] = useState<InfoTab>(room.roomKind === 'dm' ? 'media' : 'members');
  const [editingRoom, setEditingRoom] = useState(false);
  const [editName, setEditName] = useState(room.name);
  const [editTopic, setEditTopic] = useState(room.description ?? '');
  const [savingRoom, setSavingRoom] = useState(false);
  const [inviteInput, setInviteInput] = useState('');
  const [inviting, setInviting] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  useEffect(() => {
    setEditingRoom(false);
    setEditName(room.name);
    setEditTopic(room.description ?? '');
    setInviteInput('');
    setConfirmLeave(false);
  }, [room.roomId, room.name, room.description]);

  const myRole = users[currentUserId]?.role;
  const myPower = users[currentUserId]?.powerLevels?.[room.roomId] ?? (myRole === 'admin' ? 100 : myRole === 'moderator' ? 50 : 0);
  const canModerate = room.roomKind !== 'dm' && room.roomKind !== 'saved' && myPower >= 50;

  const peerId = findDmPeerId(room, currentUserId);
  const peer = peerId ? users[peerId] : undefined;
  const subtitle = getRoomSubtitle(room, users, currentUserId);

  const mediaEvents = useMemo(
    () =>
      events.filter(
        (e) =>
          (e.content.msgtype === 'm.image' || e.content.msgtype === 'm.video') &&
          Boolean(
            e.content.media?.previewUrl ||
              e.content.media?.mxcUrl ||
              e.content.media?.encryptedFile
          )
      ),
    [events]
  );

  const fileEvents = useMemo(
    () => events.filter((e) => e.content.msgtype === 'm.file' && e.content.media),
    [events]
  );

  const linkItems = useMemo(() => {
    const out: { eventId: string; url: string; body: string }[] = [];
    for (const ev of events) {
      for (const url of extractUrls(ev.content.body)) {
        out.push({ eventId: ev.eventId, url, body: ev.content.body });
      }
    }
    return out;
  }, [events]);

  if (!open) return null;

  const availableTabs: { id: InfoTab; label: string }[] =
    room.roomKind === 'dm' || room.roomKind === 'saved'
      ? [
          { id: 'media', label: `Media (${mediaEvents.length})` },
          { id: 'files', label: `Files (${fileEvents.length})` },
          { id: 'links', label: `Links (${linkItems.length})` },
        ]
      : [
          { id: 'members', label: `Members (${room.memberIds.length})` },
          { id: 'media', label: `Media (${mediaEvents.length})` },
          { id: 'files', label: `Files (${fileEvents.length})` },
          { id: 'links', label: `Links (${linkItems.length})` },
        ];

  const effectiveTab = availableTabs.some((t) => t.id === tab) ? tab : availableTabs[0].id;

  return (
    <aside className="info-drawer" aria-label="Chat information">
      <div className="info-drawer-header">
        <button
          type="button"
          className="icon-btn"
          onClick={() => setOpen(false)}
          aria-label="Close chat info"
        >
          <X size={20} />
        </button>
        <span>{room.roomKind === 'dm' ? 'User Info' : room.roomKind === 'saved' ? 'Saved Info' : 'Room Info'}</span>
      </div>

      <div className="info-drawer-scroll">
        <div className="info-hero">
          {peer ? (
            <button
              type="button"
              className="user-profile-avatar-btn"
              onClick={() => openUserProfile(peer.userId, room.roomId)}
              title={`Open ${peer.displayName}'s profile`}
            >
              <Avatar
                name={room.name}
                colorIndex={room.avatarColor}
                size={84}
                kind={room.roomKind}
                online={peer.presence === 'online'}
                avatarMxcUrl={room.avatarMxcUrl ?? peer.avatarMxcUrl}
                avatarUrl={peer.avatarUrl}
              />
            </button>
          ) : (
            <Avatar
              name={room.name}
              colorIndex={room.avatarColor}
              size={84}
              kind={room.roomKind}
              avatarMxcUrl={room.avatarMxcUrl}
            />
          )}
          <div className="info-hero-name">{room.name}</div>
          <div className="info-hero-sub" style={subtitle.accent ? { color: 'var(--accent)' } : undefined}>
            {subtitle.text}
          </div>
          {room.roomKind !== 'dm' && room.roomKind !== 'saved' && !editingRoom && (
            <button
              type="button"
              className="info-edit-trigger"
              onClick={() => {
                setEditName(room.name);
                setEditTopic(room.description ?? '');
                setEditingRoom(true);
              }}
            >
              <Pencil size={12} /> Edit name &amp; topic
            </button>
          )}
          {room.canUpgrade && !room.tombstone && room.roomKind !== 'dm' && room.roomKind !== 'saved' && (
            <button
              type="button"
              className="info-edit-trigger"
              onClick={() => setUpgradeTargetId(room.roomId)}
              title="Move this room to a newer room version"
            >
              <ArrowUpCircle size={12} /> Upgrade room{room.roomVersion ? ` (v${room.roomVersion})` : ''}
            </button>
          )}
          {editingRoom && (
            <form
              className="info-edit-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (savingRoom) return;
                setSavingRoom(true);
                try {
                  if (editName.trim() && editName.trim() !== room.name) {
                    await setRoomName(room.roomId, editName.trim());
                  }
                  if (editTopic.trim() !== (room.description ?? '').trim()) {
                    await setRoomTopic(room.roomId, editTopic.trim());
                  }
                  setEditingRoom(false);
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Unable to update room info');
                } finally {
                  setSavingRoom(false);
                }
              }}
            >
              <input
                type="text"
                className="info-edit-input"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder="Room name"
                disabled={savingRoom}
              />
              <input
                type="text"
                className="info-edit-input"
                value={editTopic}
                onChange={(e) => setEditTopic(e.target.value)}
                placeholder="Room topic / description"
                disabled={savingRoom}
              />
              <div className="info-edit-actions">
                <button
                  type="button"
                  className="pill-action-btn"
                  style={{ fontSize: 12, padding: '4px 10px' }}
                  onClick={() => setEditingRoom(false)}
                  disabled={savingRoom}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="pill-action-btn primary"
                  style={{ fontSize: 12, padding: '4px 10px' }}
                  disabled={savingRoom || !editName.trim()}
                >
                  <Check size={13} /> Save
                </button>
              </div>
            </form>
          )}
          {peer?.bridged && (
            <button
              type="button"
              className="info-bridge-chip"
              onClick={() => openUserProfile(peer.userId, room.roomId)}
            >
              Bridged {peer.bridged.protocolName} · Not a Matrix account
            </button>
          )}
        </div>

        <div className="info-section">
          <div className="info-row">
            <AtSign size={18} className="info-row-icon" />
            <div style={{ minWidth: 0 }}>
              <div className="info-row-val">
                {peer?.userId ?? room.canonicalAlias ?? room.roomId}
              </div>
              <div className="info-row-label">
                {peer ? 'Matrix ID' : room.canonicalAlias ? 'Canonical Alias' : 'Matrix Room ID'}
              </div>
            </div>
          </div>

          {room.roomKind !== 'dm' && room.bridgeInfo && (
            <div className="info-row">
              <Cable size={18} className="info-row-icon" color="var(--accent)" />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="info-row-val">
                  Bridged {room.bridgeInfo.protocolName} Group
                  {room.bridgeInfo.networkName ? ` · ${room.bridgeInfo.networkName}` : ''}
                </div>
                <div className="info-row-label">
                  {room.bridgeInfo.channelName
                    ? `Channel: ${room.bridgeInfo.channelName}`
                    : 'Members from this external network cannot be DM’d directly via Matrix invites'}
                </div>
                {room.bridgeInfo.bridgeBot && (
                  <button
                    type="button"
                    className="sticker-section-link"
                    style={{ marginTop: 4, fontSize: 12 }}
                    onClick={() => openUserProfile(room.bridgeInfo!.bridgeBot as UserId, room.roomId)}
                  >
                    Bridge bot: {room.bridgeInfo.bridgeBot}
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="info-row">
            <Info size={18} className="info-row-icon" />
            <div style={{ minWidth: 0 }}>
              <div className="info-row-val">{peer?.bio ?? room.description}</div>
              <div className="info-row-label">{peer ? 'Bio' : 'Description'}</div>
            </div>
          </div>

          <div className="info-row">
            {room.encrypted ? (
              <ShieldCheck size={18} className="info-row-icon" color="var(--success)" />
            ) : (
              <Lock size={18} className="info-row-icon" />
            )}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="info-row-val">
                {room.encrypted
                  ? room.encryptionVerified
                    ? 'End-to-End Encrypted · Verified'
                    : 'End-to-End Encrypted'
                  : 'Public Unencrypted Room'}
              </div>
              <div className="info-row-label">
                {room.encrypted
                  ? 'Matrix Megolm v1 (Rust Vodozemac E2EE)'
                  : 'Messages are visible to room participants'}
              </div>
              {room.encrypted && peer && !peer.bridged && (
                <button
                  type="button"
                  className="pill-action-btn"
                  style={{ marginTop: 8, padding: '5px 11px', fontSize: 12 }}
                  onClick={() => {
                    void startUserVerification(peer.userId, room.roomId).catch((err: unknown) =>
                      showToast(err instanceof Error ? err.message : 'Verification unavailable')
                    );
                  }}
                >
                  <ShieldCheck size={14} color="var(--accent)" />
                  Verify {peer.displayName.split(' ')[0]} with Emojis
                </button>
              )}
            </div>
          </div>

          <div
            className="info-row"
            style={{ alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}
            onClick={() => void toggleMuteRoom(room.roomId)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <Bell size={18} className="info-row-icon" style={{ marginTop: 0 }} />
              <div>
                <div className="info-row-val">Notifications</div>
                <div className="info-row-label">{room.muted ? 'Muted' : 'Enabled'}</div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={!room.muted}
              aria-label="Toggle notifications"
              className={`toggle-switch ${!room.muted ? 'on' : ''}`}
            />
          </div>

          {/* Telegram Oct 2025 feature: private local contact note */}
          {room.roomKind !== 'saved' && (
            <div className="info-row" style={{ flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                <StickyNote size={15} />
                <span>Private Note (only visible to you)</span>
              </div>
              <textarea
                id="contact-private-note"
                name="contact-private-note"
                className="contact-note-input"
                rows={2}
                placeholder="Add a personal note about this contact or room…"
                value={room.contactNote ?? ''}
                onChange={(e) => setContactNote(room.roomId, e.target.value)}
              />
            </div>
          )}
        </div>

        {/* Shared Tabs */}
        <div className="info-tabs" role="tablist">
          {availableTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={effectiveTab === t.id}
              className={`search-tab ${effectiveTab === t.id ? 'active' : ''}`}
              style={{ fontSize: 12.5, padding: '10px 4px' }}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="info-tab-content">
          {effectiveTab === 'members' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <form
                className="info-invite-row"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const target = inviteInput.trim();
                  if (!target || inviting) return;
                  setInviting(true);
                  try {
                    await inviteUser(room.roomId, target as UserId);
                    setInviteInput('');
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Unable to invite user');
                  } finally {
                    setInviting(false);
                  }
                }}
              >
                <input
                  type="text"
                  className="info-edit-input"
                  value={inviteInput}
                  onChange={(e) => setInviteInput(e.target.value)}
                  placeholder="Invite @user:server…"
                  disabled={inviting}
                />
                <button
                  type="submit"
                  className="pill-action-btn primary"
                  style={{ fontSize: 12, padding: '5px 10px', flexShrink: 0 }}
                  disabled={inviting || !inviteInput.trim()}
                >
                  <UserPlus size={13} /> Invite
                </button>
              </form>

              {room.memberIds.map((uid) => {
                const u = users[uid];
                if (!u) return null;
                const canModTarget = canModerate && uid !== currentUserId;
                return (
                  <div key={uid} className="info-member-row-wrap">
                    <button
                      type="button"
                      className="info-member-btn"
                      style={{ flex: 1, minWidth: 0 }}
                      onClick={() => openUserProfile(uid, room.roomId)}
                    >
                      <Avatar
                        name={u.displayName}
                        colorIndex={u.avatarColor}
                        size={38}
                        online={u.presence === 'online'}
                        avatarMxcUrl={u.avatarMxcUrl}
                        avatarUrl={u.avatarUrl}
                      />
                      <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                        <div style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span>{u.displayName}</span>
                          {u.bridged && (
                            <span className="sender-bridge-chip">{u.bridged.protocolName}</span>
                          )}
                          {u.role && u.role !== 'member' && (
                            <span
                              style={{
                                fontSize: 11,
                                color: 'var(--accent)',
                                fontWeight: 600,
                              }}
                            >
                              {u.role}
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            fontSize: 12.5,
                            color: u.presence === 'online' ? 'var(--accent)' : 'var(--text-secondary)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {u.bridged?.externalId
                            ? `${u.bridged.externalId} · bridged`
                            : u.presence === 'online'
                            ? 'online'
                            : u.userId}
                        </div>
                      </div>
                    </button>
                    {canModTarget && (
                      <div className="info-member-mod-btns">
                        <button
                          type="button"
                          className="info-mod-icon-btn"
                          title={`Remove ${u.displayName}`}
                          aria-label={`Remove ${u.displayName}`}
                          onClick={async () => {
                            if (!window.confirm(`Remove ${u.displayName} from ${room.name}?`)) return;
                            try {
                              await kickUser(room.roomId, uid);
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'Unable to remove member');
                            }
                          }}
                        >
                          <UserMinus size={14} />
                        </button>
                        <button
                          type="button"
                          className="info-mod-icon-btn danger"
                          title={`Ban ${u.displayName}`}
                          aria-label={`Ban ${u.displayName}`}
                          onClick={async () => {
                            if (!window.confirm(`Ban ${u.displayName} from ${room.name}?`)) return;
                            try {
                              await banUser(room.roomId, uid);
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'Unable to ban member');
                            }
                          }}
                        >
                          <Ban size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {effectiveTab === 'media' &&
            (mediaEvents.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-secondary)', fontSize: 13.5 }}>
                No shared photos yet
              </div>
            ) : (
              <div className="media-grid">
                {mediaEvents.map((ev) => (
                  <MediaThumbItem
                    key={ev.eventId}
                    ev={ev}
                    senderName={users[ev.senderId]?.displayName ?? ev.senderId}
                  />
                ))}
              </div>
            ))}

          {effectiveTab === 'files' &&
            (fileEvents.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-secondary)', fontSize: 13.5 }}>
                No shared files yet
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {fileEvents.map((ev) => (
                  <button
                    key={ev.eventId}
                    type="button"
                    className="menu-item-btn"
                    style={{ padding: '8px 6px' }}
                    onClick={async () => {
                      const media = ev.content.media!;
                      const dlUrl = await resolveMediaUrl({
                        previewUrl: media.previewUrl,
                        mxcUrl: media.mxcUrl,
                        encryptedFile: media.encryptedFile,
                        mimeType: media.mimeType,
                      }).catch(() => null);
                      if (dlUrl) {
                        triggerBlobDownload(dlUrl, media.name);
                        showToast(`Downloading ${media.name}`);
                      } else {
                        showToast(`Downloaded ${media.name} (demo)`);
                      }
                    }}
                  >
                    <div className="file-icon-circle" style={{ width: 38, height: 38 }}>
                      <FileText size={17} />
                    </div>
                    <div className="file-info">
                      <div className="file-name">{ev.content.media?.name}</div>
                      <div className="file-size">{formatBytes(ev.content.media?.sizeBytes)}</div>
                    </div>
                  </button>
                ))}
              </div>
            ))}

          {effectiveTab === 'links' &&
            (linkItems.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-secondary)', fontSize: 13.5 }}>
                No shared links yet
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {linkItems.map((item, i) => (
                  <a
                    key={`${item.eventId}-${i}`}
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="menu-item-btn"
                    style={{ padding: '8px 6px', textDecoration: 'none' }}
                  >
                    <ExternalLink size={16} color="var(--accent)" style={{ flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13.5,
                          color: 'var(--accent)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {item.url}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--text-secondary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {item.body}
                      </div>
                    </div>
                  </a>
                ))}
              </div>
            ))}
        </div>

        {room.roomKind !== 'saved' && (
          <div className="info-leave-section">
            <button
              type="button"
              className={`info-leave-btn ${confirmLeave ? 'confirming' : ''}`}
              onClick={async () => {
                if (!confirmLeave) {
                  setConfirmLeave(true);
                  return;
                }
                try {
                  await leaveRoom(room.roomId);
                } catch (err) {
                  setConfirmLeave(false);
                  showToast(err instanceof Error ? err.message : 'Unable to leave chat');
                }
              }}
            >
              <LogOut size={16} />
              {confirmLeave
                ? `Tap again to leave ${room.roomKind === 'dm' ? 'chat' : 'room'}`
                : room.roomKind === 'dm'
                ? 'Leave Chat'
                : 'Leave Room'}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
