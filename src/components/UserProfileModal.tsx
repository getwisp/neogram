import { useMemo } from 'react';
import {
  AtSign,
  Ban,
  Bot,
  Cable,
  Copy,
  Globe,
  Hash,
  Info,
  MessageCircle,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixUser } from '../types/matrix';
import {
  classifyBridgedContact,
  detectBridgedAccount,
  getBridgeProtocolColor,
} from '../utils/bridgedAccounts';
import { Avatar } from './Avatar';

function formatPresenceLabel(user: MatrixUser): { text: string; online: boolean } {
  if (user.presence === 'online') return { text: 'online', online: true };
  if (user.lastActiveAgo) {
    const mins = Math.max(1, Math.round(user.lastActiveAgo / 60_000));
    if (mins < 60) return { text: `last seen ${mins}m ago`, online: false };
    const hrs = Math.round(mins / 60);
    if (hrs < 48) return { text: `last seen ${hrs}h ago`, online: false };
    return { text: `last seen ${Math.round(hrs / 24)}d ago`, online: false };
  }
  return {
    text: user.bridged ? `Bridged ${user.bridged.protocolName} contact` : 'last seen recently',
    online: false,
  };
}

function hashColor(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h) % 7;
}

const SOURCE_LABELS: Record<NonNullable<MatrixUser['bridged']>['source'], string> = {
  room_bridge_state: 'Matrix room bridge state (m.bridge)',
  member_metadata: 'Bridge member metadata',
  mxid_pattern: 'Bridge puppet ID convention',
  displayname_tag: 'Bridged display name tag',
};

export function UserProfileModal() {
  const viewingUserId = useChatStore((s) => s.viewingUserId);
  const viewingUserRoomId = useChatStore((s) => s.viewingUserRoomId);
  const closeUserProfile = useChatStore((s) => s.closeUserProfile);
  const currentUserId = useChatStore((s) => s.currentUserId);
  const users = useChatStore((s) => s.users);
  const rooms = useChatStore((s) => s.rooms);
  const selectRoom = useChatStore((s) => s.selectRoom);
  const openOrStartDm = useChatStore((s) => s.openOrStartDm);
  const startUserVerification = useChatStore((s) => s.startUserVerification);
  const resolveMediaUrl = useChatStore((s) => s.resolveMediaUrl);
  const setLightbox = useChatStore((s) => s.setLightbox);
  const showToast = useChatStore((s) => s.showToast);

  const contextRoom = useMemo(
    () => (viewingUserRoomId ? rooms.find((r) => r.roomId === viewingUserRoomId) : undefined),
    [rooms, viewingUserRoomId]
  );

  // Build user object (synthesizing a clean mock/fallback record if not yet in `users`)
  const user: MatrixUser | null = useMemo(() => {
    if (!viewingUserId) return null;
    const existing = users[viewingUserId];
    const bridged =
      existing?.bridged ??
      detectBridgedAccount({
        userId: viewingUserId,
        displayName: existing?.displayName,
        currentUserId,
        roomBridgeInfo: contextRoom?.bridgeInfo,
      });

    if (existing) {
      return bridged && !existing.bridged ? { ...existing, bridged } : existing;
    }

    return {
      userId: viewingUserId,
      displayName: viewingUserId.split(':')[0].replace(/^@/, ''),
      handle: viewingUserId.split(':')[0],
      avatarColor: hashColor(viewingUserId),
      presence: 'offline',
      verified: false,
      bridged,
    };
  }, [viewingUserId, users, currentUserId, contextRoom?.bridgeInfo]);

  const sharedRooms = useMemo(() => {
    if (!viewingUserId) return [];
    return rooms.filter(
      (r) => r.roomKind !== 'saved' && !r.archived && r.memberIds.includes(viewingUserId)
    );
  }, [rooms, viewingUserId]);

  const bridgedStatus = useMemo(() => {
    if (!user?.bridged) return null;
    return classifyBridgedContact({ user, rooms, currentUserId });
  }, [user, rooms, currentUserId]);

  if (!viewingUserId || !user) return null;

  const isMe = user.userId === currentUserId;
  const presence = formatPresenceLabel(user);
  const serverDomain = user.userId.includes(':') ? user.userId.split(':').slice(1).join(':') : '';
  const bridgeColor = user.bridged ? getBridgeProtocolColor(user.bridged.protocolId) : undefined;
  const isGroupOnlyBridged =
    bridgedStatus?.kind === 'group_only' || bridgedStatus?.kind === 'group_only_with_bot';
  const contextPower = viewingUserRoomId ? user.powerLevels?.[viewingUserRoomId] : undefined;
  const roleLabel =
    contextPower !== undefined
      ? contextPower >= 100
        ? `Admin (PL ${contextPower})`
        : contextPower >= 50
        ? `Moderator (PL ${contextPower})`
        : `Member (PL ${contextPower})`
      : user.role && user.role !== 'member'
      ? user.role[0].toUpperCase() + user.role.slice(1)
      : undefined;

  const verifiableRoom =
    contextRoom?.encrypted && contextRoom.memberIds.includes(user.userId)
      ? contextRoom
      : sharedRooms.find((r) => r.encrypted);

  const copyText = (val: string, label: string) => {
    void navigator.clipboard?.writeText(val);
    showToast(`${label} copied`);
  };

  const handleAvatarZoom = async () => {
    if (!user.avatarMxcUrl && !user.avatarUrl) return;
    const url = await resolveMediaUrl({
      previewUrl: user.avatarUrl,
      mxcUrl: user.avatarMxcUrl,
      thumbnail: false,
    }).catch(() => null);
    if (!url) return;
    setLightbox({
      url,
      caption: user.displayName,
      senderName: user.userId,
      timestamp: Date.now(),
      filename: `${user.handle.replace(/^@/, '')}-avatar.png`,
    });
  };

  return (
    <div
      className="modal-backdrop"
      onClick={closeUserProfile}
      role="dialog"
      aria-modal="true"
      aria-label={`Profile for ${user.displayName}`}
    >
      <div className="modal-card user-profile-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>
            {isMe
              ? 'Your Profile'
              : bridgedStatus?.kind === 'bridged_dm'
              ? 'Bridged Contact'
              : isGroupOnlyBridged
              ? 'Bridged Group Member'
              : 'User Profile'}
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={closeUserProfile}
            aria-label="Close profile"
          >
            <X size={19} />
          </button>
        </div>

        <div className="user-profile-scroll">
          {/* Hero */}
          <div className="user-profile-hero">
            <button
              type="button"
              className="user-profile-avatar-btn"
              onClick={() => void handleAvatarZoom()}
              disabled={!user.avatarMxcUrl && !user.avatarUrl}
              title={user.avatarMxcUrl || user.avatarUrl ? 'View full profile photo' : undefined}
            >
              <Avatar
                name={user.displayName}
                colorIndex={user.avatarColor}
                size={88}
                online={presence.online}
                avatarMxcUrl={user.avatarMxcUrl}
                avatarUrl={user.avatarUrl}
              />
            </button>

            <div className="user-profile-name-row">
              <h2 className="user-profile-name">{user.displayName}</h2>
              {isMe && <span className="profile-self-pill">You</span>}
            </div>

            <div
              className="user-profile-sub"
              style={presence.online ? { color: 'var(--accent)' } : undefined}
            >
              {presence.text}
            </div>

            {/* Prominent Non-Matrix / Bridged Account Badge */}
            {user.bridged && bridgedStatus && (
              <div
                className="bridged-account-banner"
                style={{
                  borderColor: `color-mix(in srgb, ${bridgeColor} 42%, var(--border))`,
                  background: `color-mix(in srgb, ${bridgeColor} 12%, var(--bg-input))`,
                }}
              >
                <div className="bridged-banner-top">
                  <span
                    className="bridged-proto-badge"
                    style={{ background: bridgeColor, color: '#ffffff' }}
                  >
                    <Cable size={12} />
                    {user.bridged.protocolName} Bridge
                  </span>
                  <span className="bridged-nonmatrix-tag">
                    {bridgedStatus.kind === 'bridged_dm'
                      ? 'Direct Portal · Not a Matrix account'
                      : 'Group-Only · Not a Matrix account'}
                  </span>
                </div>
                <p className="bridged-banner-desc">
                  {bridgedStatus.kind === 'bridged_dm'
                    ? `You have an active ${user.bridged.protocolName} DM portal with this contact.`
                    : bridgedStatus.kind === 'group_only_with_bot'
                    ? `This user only appears in bridged group chat${
                        bridgedStatus.sharedGroupRooms.length === 1 ? '' : 's'
                      }. Inviting them to a Matrix DM won't reach them — use your ${
                        user.bridged.protocolName
                      } bridge bot to start a DM if supported.`
                    : `This user only sends messages via a bridged ${user.bridged.protocolName} group — direct Matrix messaging isn't available for relay/group-only puppets.`}
                </p>
              </div>
            )}
          </div>

          {/* Metadata Rows */}
          <div className="user-profile-section">
            {user.bridged?.externalId && (
              <div className="profile-meta-row">
                <Globe size={17} className="info-row-icon" style={{ color: bridgeColor }} />
                <div className="profile-meta-content">
                  <div className="info-row-val">{user.bridged.externalId}</div>
                  <div className="info-row-label">{user.bridged.protocolName} Handle / ID</div>
                </div>
                <button
                  type="button"
                  className="icon-btn profile-copy-btn"
                  onClick={() => copyText(user.bridged!.externalId!, `${user.bridged!.protocolName} ID`)}
                  title="Copy external ID"
                  aria-label="Copy external ID"
                >
                  <Copy size={15} />
                </button>
              </div>
            )}

            <div className="profile-meta-row">
              <AtSign size={17} className="info-row-icon" />
              <div className="profile-meta-content">
                <div className="info-row-val" style={{ wordBreak: 'break-all' }}>
                  {user.userId}
                </div>
                <div className="info-row-label">
                  {user.bridged ? 'Matrix Bridge Puppet ID' : 'Matrix ID'}
                </div>
              </div>
              <button
                type="button"
                className="icon-btn profile-copy-btn"
                onClick={() => copyText(user.userId, 'Matrix ID')}
                title="Copy Matrix ID"
                aria-label="Copy Matrix ID"
              >
                <Copy size={15} />
              </button>
            </div>

            {serverDomain && (
              <div className="profile-meta-row">
                <Hash size={17} className="info-row-icon" />
                <div className="profile-meta-content">
                  <div className="info-row-val">{serverDomain}</div>
                  <div className="info-row-label">
                    {user.bridged ? 'Bridge Server Domain' : 'Homeserver'}
                  </div>
                </div>
              </div>
            )}

            {user.bridged?.networkName && (
              <div className="profile-meta-row">
                <Cable size={17} className="info-row-icon" style={{ color: bridgeColor }} />
                <div className="profile-meta-content">
                  <div className="info-row-val">
                    {user.bridged.networkName}
                    {user.bridged.channelName ? ` · ${user.bridged.channelName}` : ''}
                  </div>
                  <div className="info-row-label">Bridged Network & Channel</div>
                </div>
              </div>
            )}

            {user.bridged?.bridgeBot && (
              <div className="profile-meta-row">
                <Bot size={17} className="info-row-icon" />
                <div className="profile-meta-content">
                  <div className="info-row-val" style={{ wordBreak: 'break-all' }}>
                    {user.bridged.bridgeBot}
                  </div>
                  <div className="info-row-label">Bridge Bot</div>
                </div>
              </div>
            )}

            {user.bridged?.extraFields &&
              Object.entries(user.bridged.extraFields).map(([label, val]) => (
                <div key={label} className="profile-meta-row">
                  <Info size={17} className="info-row-icon" />
                  <div className="profile-meta-content">
                    <div className="info-row-val">{val}</div>
                    <div className="info-row-label">{label}</div>
                  </div>
                </div>
              ))}

            {user.bridged && (
              <div className="profile-meta-row">
                <ShieldAlert size={17} className="info-row-icon" color="var(--text-muted)" />
                <div className="profile-meta-content">
                  <div className="info-row-val" style={{ fontSize: 12.5 }}>
                    {SOURCE_LABELS[user.bridged.source]}
                  </div>
                  <div className="info-row-label">
                    Bridge detection · End-to-end encryption terminates at the bridge
                  </div>
                </div>
              </div>
            )}

            {user.bio && (
              <div className="profile-meta-row">
                <Info size={17} className="info-row-icon" />
                <div className="profile-meta-content">
                  <div className="info-row-val">{user.bio}</div>
                  <div className="info-row-label">Bio</div>
                </div>
              </div>
            )}

            {roleLabel && contextRoom && (
              <div className="profile-meta-row">
                <Users size={17} className="info-row-icon" />
                <div className="profile-meta-content">
                  <div className="info-row-val">{roleLabel}</div>
                  <div className="info-row-label">Role in {contextRoom.name}</div>
                </div>
              </div>
            )}

            {!user.bridged && !isMe && (
              <div className="profile-meta-row">
                <ShieldCheck
                  size={17}
                  className="info-row-icon"
                  color={user.verified ? 'var(--success)' : 'var(--text-muted)'}
                />
                <div className="profile-meta-content">
                  <div className="info-row-val">
                    {user.verified ? 'Verified Account' : 'Unverified Account'}
                  </div>
                  <div className="info-row-label">Supports native Matrix E2EE & cross-signing</div>
                  {verifiableRoom && (
                    <button
                      type="button"
                      className="pill-action-btn"
                      style={{ marginTop: 7, padding: '5px 11px', fontSize: 12 }}
                      onClick={() => {
                        closeUserProfile();
                        void startUserVerification(user.userId, verifiableRoom.roomId).catch(
                          (err: unknown) =>
                            showToast(err instanceof Error ? err.message : 'Verification unavailable')
                        );
                      }}
                    >
                      <ShieldCheck size={14} color="var(--accent)" />
                      Verify with Emojis (SAS)
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Shared Rooms */}
          {sharedRooms.length > 0 && (
            <div className="user-profile-shared">
              <div className="user-profile-shared-title">
                Shared Chats ({sharedRooms.length})
              </div>
              <div className="user-profile-shared-list">
                {sharedRooms.slice(0, 8).map((r) => (
                  <button
                    key={r.roomId}
                    type="button"
                    className="menu-item-btn"
                    style={{ padding: '7px 8px' }}
                    onClick={() => {
                      selectRoom(r.roomId);
                      closeUserProfile();
                    }}
                  >
                    <Avatar
                      name={r.name}
                      colorIndex={r.avatarColor}
                      size={32}
                      kind={r.roomKind}
                      avatarMxcUrl={r.avatarMxcUrl}
                    />
                    <div style={{ minWidth: 0, textAlign: 'left', flex: 1 }}>
                      <div
                        style={{
                          fontSize: 13.5,
                          fontWeight: 600,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {r.name}
                      </div>
                      <div
                        style={{
                          fontSize: 11.5,
                          color: 'var(--text-secondary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {r.roomKind === 'dm'
                          ? r.bridgeInfo
                            ? `Bridged ${r.bridgeInfo.protocolName} DM`
                            : 'Direct Message'
                          : r.bridgeInfo
                          ? `Bridged ${r.bridgeInfo.protocolName} group · ${r.memberIds.length} members`
                          : `${r.memberIds.length} members`}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <button
            type="button"
            className="pill-action-btn"
            onClick={() =>
              user.bridged?.externalId
                ? copyText(user.bridged.externalId, `${user.bridged.protocolName} ID`)
                : copyText(user.userId, 'Matrix ID')
            }
          >
            <Copy size={14} />
            {user.bridged?.externalId ? `Copy ${user.bridged.protocolName} ID` : 'Copy ID'}
          </button>

          {bridgedStatus?.kind === 'bridged_dm' && bridgedStatus.existingDmRoom ? (
            <button
              type="button"
              className="pill-action-btn primary"
              onClick={() => {
                selectRoom(bridgedStatus.existingDmRoom!.roomId);
                closeUserProfile();
              }}
            >
              <MessageCircle size={15} />
              Open Bridged DM
            </button>
          ) : bridgedStatus?.kind === 'group_only_with_bot' && bridgedStatus.bridgeBotRoom ? (
            <button
              type="button"
              className="pill-action-btn primary"
              onClick={() => {
                selectRoom(bridgedStatus.bridgeBotRoom!.roomId);
                closeUserProfile();
              }}
              title="Open your management chat with the bridge bot to start a DM"
            >
              <Bot size={15} />
              Open Bridge Bot
            </button>
          ) : bridgedStatus?.kind === 'group_only' ? (
            <button
              type="button"
              className="pill-action-btn"
              disabled
              style={{ opacity: 0.6, cursor: 'not-allowed' }}
              title="Direct messaging isn't supported for group-only bridged users"
            >
              <Ban size={14} />
              DM Unavailable
            </button>
          ) : (
            <button
              type="button"
              className="pill-action-btn primary"
              onClick={() => void openOrStartDm(user.userId)}
            >
              <MessageCircle size={15} />
              {isMe ? 'Saved Messages' : 'Message'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
