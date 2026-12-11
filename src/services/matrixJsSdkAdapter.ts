import type * as MatrixSdk from 'matrix-js-sdk';
import type * as MatrixCryptoApi from 'matrix-js-sdk/lib/crypto-api/index.js';
import type {
  ActiveVerificationState,
  CreatePollInput,
  CreateRoomInput,
  CreateSpaceInput,
  DeliveryStatus,
  DirectoryUserResult,
  EventId,
  MatrixDeviceInfo,
  MatrixEncryptedFile,
  MatrixImagePack,
  MatrixImagePackItem,
  MatrixImagePackRoomsAccountData,
  MatrixMessageContent,
  MatrixRoom,
  MatrixRoomInvite,
  MatrixKnockRequest,
  MatrixSpace,
  MatrixSpaceChild,
  MatrixSpaceRoomPreview,
  MatrixRoomPreview,
  MatrixStickerContent,
  MatrixTimelineEvent,
  MatrixUser,
  MediaSourceDescriptor,
  MessageContact,
  MessageLinkPreview,
  MessagePoll,
  PollAnswerOption,
  ReactionGroup,
  RecoveryKeySetupResult,
  RoomId,
  RoomKind,
  RoomVersionInfo,
  SaveImagePackInput,
  SecurityStatus,
  SendAttachmentInput,
  SendMessageInput,
  SendStickerInput,
  ServerMessageSearchResult,
  StartLiveLocationInput,
  UserId,
} from '../types/matrix';
import type {
  AdapterListener,
  MatrixClientAdapter,
  MatrixSnapshot,
  SyncState,
} from './matrixAdapter';
import type { MatrixSession } from './sessionStorage';
import { TYPING_TIMEOUT_MS, TypingNotifier } from './typingNotifier';
import {
  clearMediaCache,
  downloadMatrixMedia,
  downloadMatrixMediaBytes,
  encryptMatrixAttachment,
  uploadMatrixMedia,
} from './matrixMedia';
import { parseGeoUri } from '../utils/location';
import { compileTelegramMarkdownToMatrixHtml } from '../utils/markdownToMatrixHtml';
import {
  extractEmojisFromText,
  USER_ACCOUNT_PACK_ROOM_ID,
} from '../utils/emojiStickers';
import {
  detectBridgedAccount,
  parseRoomBridgeEvent,
} from '../utils/bridgedAccounts';
import {
  buildVCardString,
  parseBeeperLinkPreviews,
  parseVCardContact,
} from '../utils/richEmbeds';

const NOTES_STORAGE_KEY = 'neogram:contactNotes:v1';

function hashColorIndex(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 7;
}

type SdkHierarchyRoom = Awaited<ReturnType<MatrixSdk.MatrixClient['getRoomHierarchy']>>['rooms'][number];

/** `m.space.child` `order` is at most 50 printable ASCII chars; anything else counts as absent (spec) */
function isValidSpaceOrder(order: unknown): order is string {
  return typeof order === 'string' && order.length <= 50 && /^[\x20-\x7E]*$/.test(order);
}

/** Code-point comparison (not locale-aware), as the Spaces ordering rules require */
function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Spec ordering: valid `order` values lexicographically first, then by `origin_server_ts`, ties by room ID */
function compareSpaceChildren(a: MatrixSpaceChild, b: MatrixSpaceChild): number {
  if (a.order !== undefined && b.order !== undefined) {
    return (
      compareCodePoints(a.order, b.order) ||
      a.originServerTs - b.originServerTs ||
      compareCodePoints(a.roomId, b.roomId)
    );
  }
  if (a.order !== undefined) return -1;
  if (b.order !== undefined) return 1;
  return a.originServerTs - b.originServerTs || compareCodePoints(a.roomId, b.roomId);
}

/** Reads the `m.space.child` events of a space-room. An entry without a usable `via` is not part of the space (spec). */
function readSpaceChildren(client: MatrixSdk.MatrixClient, spaceRoom: MatrixSdk.Room): MatrixSpaceChild[] {
  const children: MatrixSpaceChild[] = [];
  for (const ev of spaceRoom.currentState.getStateEvents('m.space.child')) {
    const childId = ev.getStateKey();
    const content = (ev.getContent() ?? {}) as { via?: unknown; suggested?: unknown; order?: unknown };
    const via = Array.isArray(content.via)
      ? content.via.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [];
    if (!childId || !childId.startsWith('!') || via.length === 0) continue;
    children.push({
      roomId: childId as RoomId,
      via,
      suggested: content.suggested === true,
      order: isValidSpaceOrder(content.order) ? content.order : undefined,
      originServerTs: ev.getTs(),
      isSpace: client.getRoom(childId)?.isSpaceRoom() ?? false,
    });
  }
  return children.sort(compareSpaceChildren);
}

/** Server name part of a Matrix identifier (`@user:server`, `!room:server`, `#alias:server`) */
function serverNameOf(id: string | null | undefined): string | null {
  const colon = id?.indexOf(':') ?? -1;
  if (!id || colon < 0) return null;
  return id.slice(colon + 1) || null;
}

/** Members whose membership is `knock`, with what the current user may do about each of them */
function readKnockRequests(room: MatrixSdk.Room, myUserId: string): MatrixKnockRequest[] {
  const state = room.currentState;
  const myMember = state.getMember(myUserId);
  // Approving is an invite and declining is a kick, so each needs its own permission
  const canInvite = room.canInvite(myUserId);
  return room
    .getMembersWithMembership('knock')
    .map((member) => {
      const content = (member.events.member?.getContent() ?? {}) as Record<string, unknown>;
      const reason = typeof content.reason === 'string' ? content.reason.trim() : '';
      return {
        userId: member.userId as UserId,
        displayName: member.name || member.userId.split(':')[0].replace(/^@/, ''),
        avatarColor: hashColorIndex(member.userId),
        avatarMxcUrl: member.getMxcAvatarUrl() || undefined,
        reason: reason || undefined,
        originServerTs: member.events.member?.getTs() ?? 0,
        canApprove: canInvite,
        canDecline:
          myMember !== null &&
          state.hasSufficientPowerLevelFor('kick', myMember.powerLevel) &&
          myMember.powerLevel > member.powerLevel,
      };
    })
    .sort((a, b) => a.originServerTs - b.originServerTs);
}

function loadSavedNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(NOTES_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveNotes(notes: Record<string, string>) {
  try {
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // ignore storage errors
  }
}

/** Strips Matrix's legacy `> <@user:server> quoted line\n\n` reply fallback prefix */
function extractExtensibleText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (!raw || typeof raw !== 'object') return '';
  const obj = raw as Record<string, unknown>;
  if (typeof obj['org.matrix.msc1767.text'] === 'string') return obj['org.matrix.msc1767.text'];
  if (typeof obj['m.text'] === 'string') return obj['m.text'];
  if (typeof obj.body === 'string') return obj.body;
  return '';
}

function stripMatrixReplyFallback(body: string): string {
  if (!body.startsWith('> ')) return body;
  const lines = body.split('\n');
  let i = 0;
  while (i < lines.length && lines[i].startsWith('>')) {
    i += 1;
  }
  if (i < lines.length && lines[i].trim() === '') {
    i += 1;
  }
  const rest = lines.slice(i).join('\n');
  return rest.length > 0 ? rest : body;
}

function stickerExtFromMime(mimeType: string): string {
  const m = mimeType.toLowerCase();
  if (m.includes('webm')) return 'webm';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('tgsticker') || m.includes('gzip')) return 'tgs';
  if (m.includes('gif')) return 'gif';
  if (m.includes('png')) return 'png';
  if (m.includes('svg')) return 'svg';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  return 'webp';
}

interface RawPackContent {
  pack?: {
    display_name?: string;
    avatar_url?: string;
    usage?: ('sticker' | 'emoticon')[];
    attribution?: string;
  };
  images?: Record<
    string,
    {
      url?: string;
      body?: string;
      info?: {
        w?: number;
        h?: number;
        mimetype?: string;
        size?: number;
        is_animated?: boolean;
        thumbnail_url?: string;
        thumbnail_info?: {
          w?: number;
          h?: number;
          mimetype?: string;
          size?: number;
        };
        'xyz.amorgan.emoji'?: string;
      };
      usage?: ('sticker' | 'emoticon')[];
      keywords?: string[];
      'org.neogram.emojis'?: string[];
    }
  >;
}

/** Formats Matrix room state / call timeline events into crisp Telegram-style service notices */
function formatRoomSystemNotice(
  ev: MatrixSdk.MatrixEvent,
  users: Record<UserId, MatrixUser>
): string | null {
  const evType = ev.getType();
  const senderId = (ev.getSender() ?? '') as UserId;
  const senderName = users[senderId]?.displayName || senderId.split(':')[0].replace(/^@/, '') || 'Someone';
  const content = ev.getContent() as Record<string, unknown>;
  const prev = (ev.getPrevContent?.() ?? {}) as Record<string, unknown>;

  if (evType === 'm.room.member') {
    const targetId = (ev.getStateKey() ?? '') as UserId;
    const membership = typeof content.membership === 'string' ? content.membership : '';
    const prevMembership = typeof prev.membership === 'string' ? prev.membership : '';
    const targetName =
      (typeof content.displayname === 'string' && content.displayname.trim()) ||
      users[targetId]?.displayName ||
      targetId.split(':')[0].replace(/^@/, '') ||
      'Someone';

    if (membership === 'join' && prevMembership !== 'join') {
      return `${targetName} joined the room`;
    }
    if (membership === 'invite' && prevMembership !== 'invite') {
      return `${senderName} invited ${targetName}`;
    }
    if (membership === 'knock' && prevMembership !== 'knock') {
      const reason = typeof content.reason === 'string' && content.reason.trim() ? ` (${content.reason.trim()})` : '';
      return `${targetName} requested to join${reason}`;
    }
    if (membership === 'leave') {
      if (prevMembership === 'knock') {
        return senderId === targetId
          ? `${targetName} cancelled their join request`
          : `${senderName} declined ${targetName}'s join request`;
      }
      if (prevMembership === 'invite') {
        return senderId === targetId
          ? `${targetName} declined the invite`
          : `${senderName} withdrew ${targetName}'s invite`;
      }
      if (prevMembership === 'ban') {
        return `${senderName} unbanned ${targetName}`;
      }
      if (senderId === targetId) {
        return `${targetName} left the room`;
      }
      const reason = typeof content.reason === 'string' && content.reason.trim() ? ` (${content.reason.trim()})` : '';
      return `${senderName} removed ${targetName}${reason}`;
    }
    if (membership === 'ban') {
      const reason = typeof content.reason === 'string' && content.reason.trim() ? ` (${content.reason.trim()})` : '';
      return `${senderName} banned ${targetName}${reason}`;
    }
    if (membership === 'join' && prevMembership === 'join') {
      // Display name changes are worth a line (as in Element); avatar changes are not
      const prevName = typeof prev.displayname === 'string' ? prev.displayname.trim() : '';
      const nextName = typeof content.displayname === 'string' ? content.displayname.trim() : '';
      if (prevName && nextName && prevName !== nextName) {
        return `${prevName} changed their name to ${nextName}`;
      }
    }
    return null;
  }

  if (evType === 'm.room.name') {
    const name = typeof content.name === 'string' ? content.name.trim() : '';
    return name ? `${senderName} changed the room name to "${name}"` : `${senderName} cleared the room name`;
  }

  if (evType === 'm.room.topic') {
    const topic = typeof content.topic === 'string' ? content.topic.trim() : '';
    return topic ? `${senderName} changed the topic: ${topic}` : `${senderName} cleared the room topic`;
  }

  if (evType === 'm.room.encryption') {
    return '🔒 End-to-end encryption enabled (Megolm v1 AES-SHA2)';
  }

  if (evType === 'm.room.pinned_events') {
    const pinned = Array.isArray(content.pinned) ? content.pinned : [];
    const prevPinned = Array.isArray(prev.pinned) ? prev.pinned : [];
    if (pinned.length > prevPinned.length) return `📌 ${senderName} pinned a message`;
    if (pinned.length < prevPinned.length) return `📌 ${senderName} unpinned a message`;
    return `📌 ${senderName} updated pinned messages`;
  }

  if (evType === 'm.room.avatar') {
    const hasAvatar = typeof content.url === 'string' && content.url.length > 0;
    return hasAvatar ? `${senderName} updated the group photo` : `${senderName} removed the group photo`;
  }

  if (evType === 'm.room.create') {
    return `${senderName} created the chat`;
  }

  if (evType === 'm.room.tombstone') {
    const body = typeof content.body === 'string' && content.body.trim() ? content.body.trim() : 'This chat has been upgraded';
    return `⚠️ ${body}`;
  }

  if (evType === 'm.call.invite') {
    return `📞 ${senderName} started a call`;
  }

  if (evType === 'm.call.reject') {
    return '📞 Missed call';
  }

  if (evType === 'm.call.hangup') {
    return '📞 Call ended';
  }

  if (evType === 'm.call.notify' || evType === 'org.matrix.msc3401.call') {
    return `📞 ${senderName} started a group call`;
  }

  if (evType === 'm.room.power_levels') {
    const nextUsers = (content.users as Record<string, number> | undefined) ?? {};
    const prevUsers = (prev.users as Record<string, number> | undefined) ?? {};
    const changedKeys = Array.from(
      new Set([...Object.keys(nextUsers), ...Object.keys(prevUsers)])
    ).filter((uid) => (nextUsers[uid] ?? 0) !== (prevUsers[uid] ?? 0));
    if (changedKeys.length === 1) {
      const uid = changedKeys[0] as UserId;
      const targetName =
        users[uid]?.displayName || uid.split(':')[0].replace(/^@/, '') || uid;
      const lvl = nextUsers[uid] ?? 0;
      const roleLabel = lvl >= 100 ? 'an admin' : lvl >= 50 ? 'a moderator' : 'a regular member';
      return `🛡️ ${senderName} made ${targetName} ${roleLabel}`;
    }
    return `🛡️ ${senderName} updated room permissions`;
  }

  if (evType === 'm.room.join_rules') {
    const rule = typeof content.join_rule === 'string' ? content.join_rule : '';
    const label =
      rule === 'public'
        ? 'public (anyone can join)'
        : rule === 'invite'
        ? 'invite-only'
        : rule === 'knock'
        ? 'request to join'
        : rule === 'restricted'
        ? 'space members only'
        : rule || 'updated';
    return `${senderName} made this room ${label}`;
  }

  if (evType === 'm.room.canonical_alias') {
    const alias = typeof content.alias === 'string' ? content.alias.trim() : '';
    return alias
      ? `${senderName} set the room address to ${alias}`
      : `${senderName} removed the main room address`;
  }

  if (evType === 'm.room.history_visibility') {
    const vis = typeof content.history_visibility === 'string' ? content.history_visibility : '';
    const label =
      vis === 'world_readable'
        ? 'anyone (world readable)'
        : vis === 'shared'
        ? 'all members'
        : vis === 'invited'
        ? 'members since invited'
        : vis === 'joined'
        ? 'members since joined'
        : vis || 'updated';
    return `${senderName} set history visibility to ${label}`;
  }

  return null;
}

/**
 * Live Matrix adapter backed by `matrix-js-sdk` + `@matrix-org/matrix-sdk-crypto-wasm`.
 * Dynamically imports the SDK so Demo Mode never loads the 7.8 MB WASM crypto bundle.
 */
export class MatrixJsSdkAdapter implements MatrixClientAdapter {
  readonly mode = 'live' as const;

  private readonly session: MatrixSession;
  private sdkModule: typeof MatrixSdk | null = null;
  private cryptoApiModule: typeof MatrixCryptoApi | null = null;
  private client: MatrixSdk.MatrixClient | null = null;
  private listeners = new Set<AdapterListener>();
  private snapshot: MatrixSnapshot;
  private drafts: Record<string, string> = {};
  private typingNotifier = new TypingNotifier((roomId, typing) => {
    void this.client?.sendTyping(roomId, typing, TYPING_TIMEOUT_MS).catch(() => {});
  });
  private notes: Record<string, string> = {};
  private syncState: SyncState = 'idle';
  private syncError?: string;
  private cryptoReady = false;
  /** Users whose cross-signing identity this device trusts (`CryptoApi.getUserVerificationStatus`) */
  private trustedUserIds = new Set<string>();
  private trustCheckedIds = new Set<string>();
  private trustRefreshTimer: number | null = null;
  private security: SecurityStatus;
  private activeVerification: ActiveVerificationState | null = null;
  private currentVerificationRequest: MatrixCryptoApi.VerificationRequest | null = null;
  private currentVerifier: MatrixCryptoApi.Verifier | null = null;
  private currentSasCallbacks: MatrixCryptoApi.ShowSasCallbacks | null = null;
  private pendingSecretStorageKey: Uint8Array<ArrayBuffer> | null = null;
  private optimisticPacks: MatrixImagePack[] = [];
  private profileCache = new Map<UserId, { displayName?: string; avatarMxcUrl?: string }>();
  private urlPreviewCache = new Map<string, MessageLinkPreview | null>();
  private urlPreviewInFlight = new Map<string, Promise<MessageLinkPreview | null>>();
  private roomPreviewCache = new Map<string, MatrixRoomPreview | null>();
  private roomPreviewInFlight = new Map<string, Promise<MatrixRoomPreview | null>>();
  private fetchedReplyEvents = new Map<EventId, MatrixTimelineEvent>();
  private fetchingReplyIds = new Set<EventId>();
  private failedReplyIds = new Set<EventId>();
  private rebuildTimer: number | null = null;
  private stopped = false;

  constructor(session: MatrixSession) {
    this.session = session;
    this.notes = loadSavedNotes();
    this.security = {
      deviceId: session.deviceId,
      deviceVerified: false,
      crossSigningReady: false,
      secretStorageReady: false,
      keyBackupEnabled: false,
      devices: [
        {
          deviceId: session.deviceId,
          displayName: 'Neogram Web (This Device)',
          verified: false,
          isCurrentDevice: true,
        },
      ],
    };
    this.snapshot = {
      currentUserId: session.userId,
      homeserverUrl: session.baseUrl,
      syncState: 'connecting',
      cryptoReady: false,
      security: this.security,
      activeVerification: null,
      users: {
        [session.userId]: {
          userId: session.userId,
          displayName: session.userId.split(':')[0].replace(/^@/, ''),
          handle: session.userId.split(':')[0],
          avatarColor: hashColorIndex(session.userId),
          presence: 'online',
          verified: true,
        },
      },
      rooms: [],
      invites: [],
      spaces: [],
      timelines: {},
      resolvedEvents: {},
      imagePacks: [],
      enabledPackRooms: { rooms: {} },
    };
  }

  getSnapshot(): MatrixSnapshot {
    return this.snapshot;
  }

  subscribe(listener: AdapterListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private scheduleRebuild() {
    if (this.stopped) return;
    if (this.rebuildTimer !== null) return;
    this.rebuildTimer = window.setTimeout(() => {
      this.rebuildTimer = null;
      if (!this.stopped) {
        this.rebuildSnapshot();
      }
    }, 60);
  }

  /** Cross-signing trust for a user; accounts nobody has verified yet are never shown as verified */
  private isTrustedUser(userId: string): boolean {
    return userId === this.session.userId || this.trustedUserIds.has(userId);
  }

  /** Records one user's trust result and republishes that user when the flag moved */
  private applyUserTrust(userId: string, verified: boolean): void {
    this.trustCheckedIds.add(userId);
    if (verified) {
      this.trustedUserIds.add(userId);
    } else {
      this.trustedUserIds.delete(userId);
    }
    const user = this.snapshot.users[userId as UserId];
    if (!user || user.bridged || user.verified === verified) return;
    this.snapshot = {
      ...this.snapshot,
      users: { ...this.snapshot.users, [userId]: { ...user, verified } },
    };
    this.notify();
  }

  /** Snapshots are built synchronously while trust needs async crypto calls, so users are checked just after */
  private scheduleTrustRefresh() {
    if (this.stopped || this.trustRefreshTimer !== null) return;
    this.trustRefreshTimer = window.setTimeout(() => {
      this.trustRefreshTimer = null;
      void this.refreshUserTrust();
    }, 300);
  }

  private async refreshUserTrust(): Promise<void> {
    if (this.stopped) return;
    const crypto = this.client?.getCrypto();
    if (!crypto) return;
    const pending = Object.keys(this.snapshot.users).filter(
      (uid) => uid !== this.session.userId && !this.trustCheckedIds.has(uid),
    );
    const results = new Map<string, boolean>();
    for (const uid of pending.slice(0, 100)) {
      try {
        results.set(uid, (await crypto.getUserVerificationStatus(uid)).isVerified());
      } catch {
        // Crypto is not ready for this user yet: leave it unchecked for the next pass
      }
    }
    // Applied together against the latest snapshot, which may have been rebuilt while awaiting
    let users = this.snapshot.users;
    let changed = false;
    for (const [uid, verified] of results) {
      this.trustCheckedIds.add(uid);
      if (verified) {
        this.trustedUserIds.add(uid);
      } else {
        this.trustedUserIds.delete(uid);
      }
      const user = users[uid as UserId];
      if (user && !user.bridged && user.verified !== verified) {
        if (!changed) {
          users = { ...users };
          changed = true;
        }
        users[uid as UserId] = { ...user, verified };
      }
    }
    if (changed) {
      this.snapshot = { ...this.snapshot, users };
      this.notify();
    }
    if (pending.length > 100) this.scheduleTrustRefresh();
  }

  private fetchMissingReplyTarget(roomId: RoomId, eventId: EventId): void {
    if (
      this.stopped ||
      !this.client ||
      !this.sdkModule ||
      this.fetchedReplyEvents.has(eventId) ||
      this.fetchingReplyIds.has(eventId) ||
      this.failedReplyIds.has(eventId)
    ) {
      return;
    }

    const client = this.client;
    const sdk = this.sdkModule;
    this.fetchingReplyIds.add(eventId);

    void (async () => {
      try {
        const raw = await client.fetchRoomEvent(roomId, eventId);
        const mxEv = new sdk.MatrixEvent(raw);
        if (mxEv.isEncrypted()) {
          await client.decryptEventIfNeeded(mxEv).catch(() => {});
        }
        const evType = mxEv.getType();
        const senderId = (mxEv.getSender() ?? this.session.userId) as UserId;
        const ts = mxEv.getTs() || Date.now();
        const content = (mxEv.getContent() as Record<string, unknown>) ?? {};
        const info = (content.info as Record<string, unknown> | undefined) ?? {};
        const rawUrl = typeof content.url === 'string' ? content.url : '';
        const encFile = content.file as MatrixEncryptedFile | undefined;
        const mxcUrl = encFile?.url ?? (rawUrl.startsWith('mxc://') ? rawUrl : undefined);

        let mapped: MatrixTimelineEvent;
        if (mxEv.isRedacted()) {
          mapped = {
            eventId,
            roomId,
            senderId,
            originServerTs: ts,
            type: 'm.room.message',
            content: { msgtype: 'm.text', body: 'Message deleted' },
            redacted: true,
            reactions: [],
          };
        } else if (evType === 'm.sticker') {
          mapped = {
            eventId,
            roomId,
            senderId,
            originServerTs: ts,
            type: 'm.sticker',
            content: { msgtype: 'm.text', body: typeof content.body === 'string' ? content.body : 'Sticker' },
            sticker: {
              body: typeof content.body === 'string' ? content.body : 'Sticker',
              url: !encFile && rawUrl && !rawUrl.startsWith('mxc://') ? rawUrl : '',
              mxcUrl,
              encryptedFile: encFile,
              info: {
                w: typeof info.w === 'number' ? info.w : 256,
                h: typeof info.h === 'number' ? info.h : 256,
                mimetype: typeof info.mimetype === 'string' ? info.mimetype : 'image/webp',
                size: typeof info.size === 'number' ? info.size : undefined,
              },
            },
            reactions: [],
          };
        } else if (evType === 'org.matrix.msc3381.poll.start' || evType === 'm.poll.start') {
          const pollBody = (content['org.matrix.msc3381.poll.start'] ?? content['m.poll.start']) as
            | { question?: unknown }
            | undefined;
          const question = extractExtensibleText(pollBody?.question) || extractExtensibleText(content) || 'Poll';
          mapped = {
            eventId,
            roomId,
            senderId,
            originServerTs: ts,
            type: 'm.room.message',
            content: {
              msgtype: 'm.poll',
              body: `Poll: ${question}`,
              poll: {
                question,
                kind: 'disclosed',
                maxSelections: 1,
                answers: [],
                ended: false,
                totalVoters: 0,
              },
            },
            reactions: [],
          };
        } else {
          const rawMsgtype = typeof content.msgtype === 'string' ? content.msgtype : 'm.text';
          const rawBody = typeof content.body === 'string' ? content.body : '';
          const cleanBody = stripMatrixReplyFallback(rawBody);
          const hasSpoilerFlag = Boolean(
            content['fi.mau.spoiler'] || content['xyz.amorgan.spoiler'] || content['org.neogram.spoiler']
          );

          if (rawMsgtype === 'm.image' && (rawUrl || encFile)) {
            const imgMime = typeof info.mimetype === 'string' ? info.mimetype : 'image/png';
            const imgFilename =
              (typeof content.filename === 'string' ? content.filename : undefined) || cleanBody || 'Image';
            const imgCaption =
              typeof content.filename === 'string' && cleanBody === content.filename ? '' : cleanBody;
            mapped = {
              eventId,
              roomId,
              senderId,
              originServerTs: ts,
              type: 'm.room.message',
              content: {
                msgtype: 'm.image',
                body: imgCaption,
                media: {
                  kind: 'image',
                  name: imgFilename,
                  mimeType: imgMime,
                  width: typeof info.w === 'number' ? info.w : undefined,
                  height: typeof info.h === 'number' ? info.h : undefined,
                  isGif: imgMime.toLowerCase() === 'image/gif' || Boolean(content['fi.mau.gif']) || undefined,
                  spoiler: hasSpoilerFlag || undefined,
                  blurhash: typeof info['xyz.amorgan.blurhash'] === 'string' ? info['xyz.amorgan.blurhash'] : undefined,
                  previewUrl: !encFile && rawUrl && !rawUrl.startsWith('mxc://') ? rawUrl : undefined,
                  mxcUrl,
                  encryptedFile: encFile,
                },
              },
              reactions: [],
            };
          } else if (rawMsgtype === 'm.video' && (rawUrl || encFile)) {
            const thumbFile = info.thumbnail_file as MatrixEncryptedFile | undefined;
            const rawThumbUrl = typeof info.thumbnail_url === 'string' ? info.thumbnail_url : undefined;
            const thumbInfo = info.thumbnail_info as { mimetype?: string } | undefined;
            const vidFilename =
              (typeof content.filename === 'string' ? content.filename : undefined) || cleanBody || 'Video';
            const vidCaption =
              typeof content.filename === 'string' && cleanBody === content.filename ? '' : cleanBody;
            mapped = {
              eventId,
              roomId,
              senderId,
              originServerTs: ts,
              type: 'm.room.message',
              content: {
                msgtype: 'm.video',
                body: vidCaption,
                media: {
                  kind: 'video',
                  name: vidFilename,
                  mimeType: typeof info.mimetype === 'string' ? info.mimetype : 'video/mp4',
                  isGif: Boolean(content['fi.mau.gif'] || content['org.neogram.gif']) || undefined,
                  isVideoNote: Boolean(content['fi.mau.telegram.video_note'] || content['org.neogram.video_note']) || undefined,
                  spoiler: hasSpoilerFlag || undefined,
                  blurhash: typeof info['xyz.amorgan.blurhash'] === 'string' ? info['xyz.amorgan.blurhash'] : undefined,
                  previewUrl: !encFile && rawUrl && !rawUrl.startsWith('mxc://') ? rawUrl : undefined,
                  mxcUrl,
                  encryptedFile: encFile,
                  thumbnailPreviewUrl:
                    !thumbFile && rawThumbUrl && !rawThumbUrl.startsWith('mxc://') ? rawThumbUrl : undefined,
                  thumbnailMxcUrl:
                    thumbFile?.url ?? (rawThumbUrl?.startsWith('mxc://') ? rawThumbUrl : undefined),
                  thumbnailEncryptedFile: thumbFile,
                  thumbnailMimeType: thumbInfo?.mimetype,
                },
              },
              reactions: [],
            };
          } else if (rawMsgtype === 'm.audio') {
            const isVoice = Boolean(content['org.matrix.msc3245.voice'] !== undefined || content['m.voice'] !== undefined);
            mapped = {
              eventId,
              roomId,
              senderId,
              originServerTs: ts,
              type: 'm.room.message',
              content: {
                msgtype: 'm.audio',
                body: cleanBody || (isVoice ? 'Voice message' : 'Audio'),
                media: {
                  kind: 'audio',
                  name: (typeof content.filename === 'string' ? content.filename : undefined) || cleanBody || 'audio',
                  mimeType: typeof info.mimetype === 'string' ? info.mimetype : 'audio/ogg',
                  isVoice,
                  mxcUrl,
                  encryptedFile: encFile,
                },
              },
              reactions: [],
            };
          } else if (rawMsgtype === 'm.file') {
            mapped = {
              eventId,
              roomId,
              senderId,
              originServerTs: ts,
              type: 'm.room.message',
              content: {
                msgtype: 'm.file',
                body: cleanBody,
                media: {
                  kind: 'file',
                  name: (typeof content.filename === 'string' ? content.filename : undefined) || cleanBody || 'File',
                  mimeType: typeof info.mimetype === 'string' ? info.mimetype : 'application/octet-stream',
                  mxcUrl,
                  encryptedFile: encFile,
                },
              },
              reactions: [],
            };
          } else {
            mapped = {
              eventId,
              roomId,
              senderId,
              originServerTs: ts,
              type: 'm.room.message',
              content: {
                msgtype: rawMsgtype === 'm.emote' ? 'm.emote' : rawMsgtype === 'm.notice' ? 'm.notice' : 'm.text',
                body: cleanBody || (evType === 'm.room.encrypted' ? 'Encrypted message' : 'Message'),
              },
              reactions: [],
            };
          }
        }

        if (this.fetchedReplyEvents.size > 400) {
          this.fetchedReplyEvents.clear();
        }
        this.fetchedReplyEvents.set(eventId, mapped);
        this.scheduleRebuild();
      } catch {
        this.failedReplyIds.add(eventId);
      } finally {
        this.fetchingReplyIds.delete(eventId);
      }
    })();
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.syncState = 'connecting';
    this.syncError = undefined;
    this.snapshot = { ...this.snapshot, syncState: 'connecting', syncError: undefined };
    this.notify();

    try {
      const [sdk, cryptoApiMod] = await Promise.all([
        import('matrix-js-sdk'),
        import('matrix-js-sdk/lib/crypto-api/index.js'),
      ]);
      if (this.stopped) return;
      this.sdkModule = sdk;
      this.cryptoApiModule = cryptoApiMod;

      const client = sdk.createClient({
        baseUrl: this.session.baseUrl,
        accessToken: this.session.accessToken,
        userId: this.session.userId,
        deviceId: this.session.deviceId,
        timelineSupport: true,
        cryptoCallbacks: {
          getSecretStorageKey: async ({ keys }) => {
            if (!this.pendingSecretStorageKey) return null;
            const keyId = Object.keys(keys)[0];
            if (!keyId) return null;
            return [keyId, this.pendingSecretStorageKey];
          },
        },
      });
      this.client = client;

      // Initialize Rust WASM E2EE crypto (with IndexedDB persistence, falling back to memory)
      try {
        await client.initRustCrypto({
          useIndexedDB: true,
          cryptoDatabasePrefix: `neogram-crypto-${this.session.deviceId}`,
        });
        this.cryptoReady = true;
      } catch (cryptoErr) {
        try {
          await client.initRustCrypto({ useIndexedDB: false });
          this.cryptoReady = true;
        } catch (fallbackErr) {
          console.warn('[Neogram] Rust crypto init failed, continuing without E2EE:', cryptoErr, fallbackErr);
          this.cryptoReady = false;
        }
      }

      if (this.stopped) {
        client.stopClient();
        return;
      }

      // Listen for incoming device/user SAS verification requests
      const { CryptoEvent } = cryptoApiMod;
      client.on(CryptoEvent.VerificationRequestReceived, (req: MatrixCryptoApi.VerificationRequest) => {
        this.attachVerificationRequest(req, true);
      });
      client.on(CryptoEvent.UserTrustStatusChanged, (userId: string, status: { isVerified(): boolean }) => {
        this.applyUserTrust(userId, status.isVerified());
        void this.refreshSecurityStatus();
      });
      client.on(CryptoEvent.KeyBackupStatus, () => {
        void this.refreshSecurityStatus();
      });
      client.on(CryptoEvent.KeysChanged, () => {
        void this.refreshSecurityStatus();
      });

      const {
        BeaconEvent,
        ClientEvent,
        RoomEvent,
        RoomStateEvent,
        RoomMemberEvent,
        MatrixEventEvent,
        UserEvent,
      } = sdk;

      client.on(ClientEvent.Sync, (state: string, _prevState: string | null, data?: { error?: Error }) => {
        if (state === 'PREPARED' || state === 'SYNCING') {
          this.syncState = 'synced';
          this.syncError = undefined;
          if (state === 'PREPARED') {
            void this.refreshSecurityStatus();
          }
        } else if (state === 'RECONNECTING' || state === 'CATCHUP') {
          this.syncState = 'reconnecting';
        } else if (state === 'ERROR') {
          this.syncState = 'error';
          this.syncError = data?.error?.message ?? 'Sync error';
        } else if (state === 'STOPPED') {
          this.syncState = 'idle';
        }
        this.scheduleRebuild();
      });

      const trigger = () => this.scheduleRebuild();
      client.on(RoomEvent.Timeline, trigger);
      client.on(RoomEvent.Redaction, trigger);
      client.on(RoomEvent.Name, trigger);
      client.on(RoomEvent.Receipt, trigger);
      client.on(RoomEvent.AccountData, trigger);
      client.on(RoomEvent.MyMembership, trigger);
      client.on(RoomEvent.LocalEchoUpdated, trigger);
      client.on(RoomStateEvent.Events, trigger);
      client.on(RoomMemberEvent.Typing, trigger);
      client.on(MatrixEventEvent.Decrypted, trigger);
      client.on(ClientEvent.AccountData, trigger);
      client.on(UserEvent.Presence, trigger);
      client.on(BeaconEvent.New, (_ev: unknown, beacon: MatrixSdk.Beacon) => {
        beacon.monitorLiveness();
        this.scheduleRebuild();
      });
      client.on(BeaconEvent.Update, trigger);
      client.on(BeaconEvent.LivenessChange, trigger);
      client.on(BeaconEvent.LocationUpdate, trigger);
      client.on(BeaconEvent.Destroy, trigger);

      this.syncState = 'syncing';
      this.snapshot = {
        ...this.snapshot,
        syncState: 'syncing',
        cryptoReady: this.cryptoReady,
      };
      this.notify();

      await client.startClient({
        initialSyncLimit: 40,
        lazyLoadMembers: true,
      });
    } catch (err) {
      this.syncState = 'error';
      this.syncError = err instanceof Error ? err.message : 'Failed to start Matrix client';
      this.snapshot = {
        ...this.snapshot,
        syncState: 'error',
        syncError: this.syncError,
        cryptoReady: this.cryptoReady,
      };
      this.notify();
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.rebuildTimer !== null) {
      window.clearTimeout(this.rebuildTimer);
      this.rebuildTimer = null;
    }
    if (this.trustRefreshTimer !== null) {
      window.clearTimeout(this.trustRefreshTimer);
      this.trustRefreshTimer = null;
    }
    this.typingNotifier.dispose();
    if (this.client) {
      this.client.removeAllListeners();
      this.client.stopClient();
      this.client = null;
    }
    clearMediaCache();
  }

  sendTyping(roomId: RoomId, typing: boolean): void {
    if (!this.client) return;
    this.typingNotifier.notify(roomId, typing);
  }

  async loadMoreMessages(roomId: RoomId): Promise<boolean> {
    if (!this.client || !this.sdkModule) return false;
    const room = this.client.getRoom(roomId);
    if (!room) return false;
    const timeline = room.getLiveTimeline();
    const tokenBefore = timeline.getPaginationToken(this.sdkModule.EventTimeline.BACKWARDS);
    if (!tokenBefore) return false;
    const countBefore = timeline.getEvents().length;
    await this.client.scrollback(room, 30);
    // Rebuild immediately so MessageList can preserve exact scroll position on prepend
    this.rebuildSnapshot();
    const tokenAfter = timeline.getPaginationToken(this.sdkModule.EventTimeline.BACKWARDS);
    const countAfter = timeline.getEvents().length;
    return Boolean(tokenAfter) && (countAfter > countBefore || tokenAfter !== tokenBefore);
  }

  private getDirectRoomIds(): Set<string> {
    const ids = new Set<string>();
    const directEv = this.client?.getAccountData('m.direct' as never);
    const content = directEv?.getContent() as Record<string, string[]> | undefined;
    if (!content) return ids;
    for (const roomList of Object.values(content)) {
      if (Array.isArray(roomList)) {
        for (const rid of roomList) ids.add(rid);
      }
    }
    return ids;
  }

  private readEnabledPackRooms(): MatrixImagePackRoomsAccountData {
    if (!this.client) return { rooms: {} };
    // Matrix v1.19 stable `m.image_pack.rooms`, falling back to legacy `im.ponies.emote_rooms`
    const stableEv = this.client.getAccountData('m.image_pack.rooms' as never);
    const unstableEv = this.client.getAccountData('im.ponies.emote_rooms' as never);
    const merged: Record<RoomId, Record<string, Record<string, never>>> = {};

    for (const ev of [unstableEv, stableEv]) {
      const roomsObj = (ev?.getContent()?.rooms ?? {}) as Record<
        string,
        Record<string, Record<string, never>>
      >;
      for (const [rid, packs] of Object.entries(roomsObj)) {
        if (packs && typeof packs === 'object') {
          merged[rid as RoomId] = { ...(merged[rid as RoomId] ?? {}), ...packs };
        }
      }
    }
    return { rooms: merged };
  }

  private extractRoomImagePacks(room: MatrixSdk.Room): MatrixImagePack[] {
    const packs: MatrixImagePack[] = [];
    const state = room.currentState;
    const seen = new Set<string>();

    const collect = (eventType: 'm.room.image_pack' | 'im.ponies.room_emotes') => {
      const stateEvents = state.getStateEvents(eventType);
      const list = Array.isArray(stateEvents) ? stateEvents : stateEvents ? [stateEvents] : [];
      for (const ev of list) {
        const stateKey = ev.getStateKey() ?? '';
        if (seen.has(stateKey)) continue;
        const raw = ev.getContent() as RawPackContent;
        if (!raw?.images || Object.keys(raw.images).length === 0) continue;

        const images: Record<string, MatrixImagePackItem> = {};
        for (const [shortcode, img] of Object.entries(raw.images)) {
          if (!img?.url) continue;
          const usage = img.usage ?? raw.pack?.usage;
          // Include packs usable as stickers (absent/empty usage means all usages per MSC2545)
          if (usage && usage.length > 0 && !usage.includes('sticker')) continue;
          const extraKeywords = [
            ...(Array.isArray(img['org.neogram.emojis']) ? img['org.neogram.emojis'] : []),
            ...(typeof img.info?.['xyz.amorgan.emoji'] === 'string'
              ? [img.info['xyz.amorgan.emoji']]
              : []),
            ...(Array.isArray(img.keywords) ? img.keywords : []),
          ].filter((k): k is string => typeof k === 'string' && k.length > 0);
          images[shortcode] = {
            shortcode,
            body: img.body ?? shortcode,
            url: img.url.startsWith('mxc://') ? '' : img.url,
            mxcUrl: img.url.startsWith('mxc://') ? img.url : undefined,
            info: {
              w: img.info?.w ?? 512,
              h: img.info?.h ?? 512,
              mimetype: img.info?.mimetype ?? 'image/png',
              size: img.info?.size,
              ...(img.info?.is_animated ? { is_animated: true } : {}),
              ...(typeof img.info?.thumbnail_url === 'string'
                ? { thumbnail_url: img.info.thumbnail_url }
                : {}),
              ...(img.info?.thumbnail_info?.mimetype
                ? {
                    thumbnail_info: {
                      w: img.info.thumbnail_info.w ?? 128,
                      h: img.info.thumbnail_info.h ?? 128,
                      mimetype: img.info.thumbnail_info.mimetype,
                      size: img.info.thumbnail_info.size,
                    },
                  }
                : {}),
            },
            usage: usage ?? ['sticker'],
            keywords: Array.from(
              new Set([shortcode, ...(img.body ? [img.body] : []), ...extraKeywords])
            ),
          };
        }

        if (Object.keys(images).length === 0) continue;
        seen.add(stateKey);
        const rawAvatar = raw.pack?.avatar_url;
        packs.push({
          roomId: room.roomId as RoomId,
          stateKey,
          eventType,
          pack: {
            display_name: raw.pack?.display_name || room.name || 'Image Pack',
            avatar_url: rawAvatar && !rawAvatar.startsWith('mxc://') ? rawAvatar : undefined,
            avatarMxcUrl: rawAvatar && rawAvatar.startsWith('mxc://') ? rawAvatar : undefined,
            usage: raw.pack?.usage ?? ['sticker'],
            attribution: raw.pack?.attribution,
          },
          images,
        });
      }
    };

    // Stable Matrix v1.19 first, then legacy im.ponies fallback
    collect('m.room.image_pack');
    collect('im.ponies.room_emotes');
    return packs;
  }

  /**
   * Reads user-level MSC2545 (`m.image_pack`) and legacy (`im.ponies.user_emotes`)
   * sticker packs stored directly in Matrix user account data (used by Cinny, FluffyChat, Nheko).
   */
  private extractAccountDataImagePacks(client: MatrixSdk.MatrixClient): MatrixImagePack[] {
    const packs: MatrixImagePack[] = [];
    const candidates: {
      accountDataType: string;
      eventType: 'm.room.image_pack' | 'im.ponies.room_emotes';
      stateKey: string;
      fallbackName: string;
    }[] = [
      {
        accountDataType: 'm.image_pack',
        eventType: 'm.room.image_pack',
        stateKey: 'user_image_pack',
        fallbackName: 'My Personal Stickers',
      },
      {
        accountDataType: 'im.ponies.user_emotes',
        eventType: 'im.ponies.room_emotes',
        stateKey: 'user_emotes',
        fallbackName: 'My Personal Stickers',
      },
    ];

    for (const c of candidates) {
      const ev = client.getAccountData(c.accountDataType as never);
      const raw = ev?.getContent() as RawPackContent | undefined;
      if (!raw?.images || Object.keys(raw.images).length === 0) continue;

      const images: Record<string, MatrixImagePackItem> = {};
      for (const [shortcode, img] of Object.entries(raw.images)) {
        if (!img?.url) continue;
        const usage = img.usage ?? raw.pack?.usage;
        if (usage && usage.length > 0 && !usage.includes('sticker')) continue;
        const extraKeywords = [
          ...(Array.isArray(img['org.neogram.emojis']) ? img['org.neogram.emojis'] : []),
          ...(typeof img.info?.['xyz.amorgan.emoji'] === 'string'
            ? [img.info['xyz.amorgan.emoji']]
            : []),
          ...(Array.isArray(img.keywords) ? img.keywords : []),
        ].filter((k): k is string => typeof k === 'string' && k.length > 0);
        images[shortcode] = {
          shortcode,
          body: img.body ?? shortcode,
          url: img.url.startsWith('mxc://') ? '' : img.url,
          mxcUrl: img.url.startsWith('mxc://') ? img.url : undefined,
          info: {
            w: img.info?.w ?? 512,
            h: img.info?.h ?? 512,
            mimetype: img.info?.mimetype ?? 'image/png',
            size: img.info?.size,
            ...(img.info?.is_animated ? { is_animated: true } : {}),
            ...(typeof img.info?.thumbnail_url === 'string'
              ? { thumbnail_url: img.info.thumbnail_url }
              : {}),
            ...(img.info?.thumbnail_info?.mimetype
              ? {
                  thumbnail_info: {
                    w: img.info.thumbnail_info.w ?? 128,
                    h: img.info.thumbnail_info.h ?? 128,
                    mimetype: img.info.thumbnail_info.mimetype,
                    size: img.info.thumbnail_info.size,
                  },
                }
              : {}),
          },
          usage: usage ?? ['sticker'],
          keywords: Array.from(
            new Set([shortcode, ...(img.body ? [img.body] : []), ...extraKeywords])
          ),
        };
      }

      if (Object.keys(images).length === 0) continue;
      const rawAvatar = raw.pack?.avatar_url;
      packs.push({
        roomId: USER_ACCOUNT_PACK_ROOM_ID,
        stateKey: c.stateKey,
        eventType: c.eventType,
        pack: {
          display_name: raw.pack?.display_name || c.fallbackName,
          avatar_url: rawAvatar && !rawAvatar.startsWith('mxc://') ? rawAvatar : undefined,
          avatarMxcUrl: rawAvatar && rawAvatar.startsWith('mxc://') ? rawAvatar : undefined,
          usage: raw.pack?.usage ?? ['sticker'],
          attribution: raw.pack?.attribution ?? `Account Data · ${c.accountDataType}`,
        },
        images,
      });
      // Prefer stable m.image_pack if both contain identical personal stickers
      if (c.accountDataType === 'm.image_pack') break;
    }

    return packs;
  }

  private rebuildSnapshot() {
    const client = this.client;
    const sdk = this.sdkModule;
    if (!client || !sdk) return;

    const myUserId = this.session.userId;
    const directIds = this.getDirectRoomIds();
    const users: Record<UserId, MatrixUser> = { ...this.snapshot.users };
    const rooms: MatrixRoom[] = [];
    const invites: MatrixRoomInvite[] = [];
    const timelines: Record<RoomId, MatrixTimelineEvent[]> = {};
    const imagePacks: MatrixImagePack[] = [...this.extractAccountDataImagePacks(client)];

    const allClientRooms = client.getRooms();

    // Joined spaces become Telegram-style folders. Membership is driven by the space's own
    // `m.space.child` events, so map child room ID -> listing spaces before walking the rooms.
    const spaceRooms = allClientRooms.filter((r) => r.getMyMembership() === 'join' && r.isSpaceRoom());
    const parentSpacesByChild = new Map<string, RoomId[]>();
    for (const spaceRoom of spaceRooms) {
      for (const child of readSpaceChildren(client, spaceRoom)) {
        const parents = parentSpacesByChild.get(child.roomId);
        if (parents) parents.push(spaceRoom.roomId as RoomId);
        else parentSpacesByChild.set(child.roomId, [spaceRoom.roomId as RoomId]);
      }
    }
    const spaces: MatrixSpace[] = spaceRooms
      .map((spaceRoom) => {
        const spaceId = spaceRoom.roomId as RoomId;
        const topicEv = spaceRoom.currentState.getStateEvents('m.room.topic', '');
        const rawAvatar = spaceRoom.currentState.getStateEvents('m.room.avatar', '')?.getContent()?.url as
          | string
          | undefined;
        return {
          roomId: spaceId,
          name: spaceRoom.name || spaceRoom.getCanonicalAlias() || spaceId,
          avatarColor: hashColorIndex(spaceId),
          avatarMxcUrl: rawAvatar && rawAvatar.startsWith('mxc://') ? rawAvatar : undefined,
          topic:
            typeof topicEv?.getContent()?.topic === 'string'
              ? (topicEv.getContent().topic as string)
              : undefined,
          canonicalAlias: spaceRoom.getCanonicalAlias() ?? undefined,
          parentSpaceIds: parentSpacesByChild.get(spaceId) ?? [],
          children: readSpaceChildren(client, spaceRoom),
          canEditChildren: spaceRoom.currentState.mayClientSendStateEvent('m.space.child', client),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    // Collect pending room invites (`membership === 'invite'`) and knocks (`membership === 'knock'`)
    for (const invRoom of allClientRooms) {
      const myMembership = invRoom.getMyMembership();
      if (myMembership !== 'invite' && myMembership !== 'knock') continue;
      // A knock is the user's own request to join: there is no inviter, only an optional reason
      const isKnock = myMembership === 'knock';
      const invRoomId = invRoom.roomId as RoomId;
      const invRoomType = invRoom.currentState.getStateEvents('m.room.create', '')?.getContent()?.type;
      const myMemberEv = invRoom.currentState.getStateEvents('m.room.member', myUserId);
      const myMemberContent = (myMemberEv?.getContent() ?? {}) as Record<string, unknown>;
      const inviterId = isKnock ? undefined : (myMemberEv?.getSender() as UserId | undefined);
      const inviterMember = inviterId ? invRoom.getMember(inviterId) : null;
      const inviterName = isKnock
        ? undefined
        : inviterMember?.name ||
          (inviterId ? inviterId.split(':')[0].replace(/^@/, '') : undefined);
      const invAvatarEv = invRoom.currentState.getStateEvents('m.room.avatar', '');
      const rawInvAvatar = invAvatarEv?.getContent()?.url as string | undefined;
      const inviterAvatar = inviterMember?.getMxcAvatarUrl() ?? undefined;
      const avatarMxcUrl =
        (rawInvAvatar && rawInvAvatar.startsWith('mxc://') ? rawInvAvatar : undefined) ??
        (inviterAvatar && inviterAvatar.startsWith('mxc://') ? inviterAvatar : undefined);
      const encEv = invRoom.currentState.getStateEvents('m.room.encryption', '');
      const topicEv = invRoom.currentState.getStateEvents('m.room.topic', '');
      const knockReason = typeof myMemberContent.reason === 'string' ? myMemberContent.reason.trim() : '';
      invites.push({
        roomId: invRoomId,
        name: invRoom.name || inviterName || invRoom.getCanonicalAlias() || invRoomId,
        avatarColor: hashColorIndex(invRoomId),
        avatarMxcUrl,
        inviterId,
        inviterName,
        isDirect: Boolean(myMemberContent.is_direct),
        encrypted: Boolean(encEv),
        topic: typeof topicEv?.getContent()?.topic === 'string' ? (topicEv.getContent().topic as string) : undefined,
        invitedAt: myMemberEv?.getTs() || Date.now(),
        isSpace: invRoomType === 'm.space' ? true : undefined,
        spaceIds: parentSpacesByChild.get(invRoomId),
        isKnock: isKnock ? true : undefined,
        reason: isKnock && knockReason ? knockReason : undefined,
      });
    }
    invites.sort((a, b) => b.invitedAt - a.invitedAt);

    const sdkRooms = allClientRooms.filter((r) => r.getMyMembership() === 'join');
    const packRoomAccountData = client
      .getAccountData('org.neogram.sticker_pack_room' as never)
      ?.getContent() as { room_id?: string } | undefined;
    const privatePackRoomId = packRoomAccountData?.room_id;

    for (const room of sdkRooms) {
      const roomId = room.roomId as RoomId;
      imagePacks.push(...this.extractRoomImagePacks(room));

      const createEv = room.currentState.getStateEvents('m.room.create', '');
      const roomType = createEv?.getContent()?.type as string | undefined;
      const isSpace = roomType === 'm.space';
      const isStickerVault =
        roomType === 'org.neogram.sticker_packs' ||
        (Boolean(privatePackRoomId) && roomId === privatePackRoomId);
      // Skip pure meta-Space containers & private MSC2545 sticker vault rooms from the flat chat list
      if (isSpace || isStickerVault) continue;

      // Read Matrix bridge state (`m.bridge` or `uk.half-shot.bridge`) to identify bridged external networks
      const bridgeEvents = [
        ...room.currentState.getStateEvents('m.bridge'),
        ...room.currentState.getStateEvents('uk.half-shot.bridge'),
      ];
      let roomBridgeInfo = undefined;
      for (const bev of bridgeEvents) {
        const parsed = parseRoomBridgeEvent(bev.getContent() as Record<string, unknown>);
        if (parsed) {
          roomBridgeInfo = parsed;
          break;
        }
      }

      const joinedMembers = room.getJoinedMembers();
      const memberIds: UserId[] = [];
      const typingUserIds: UserId[] = [];

      for (const m of joinedMembers) {
        const uid = m.userId as UserId;
        memberIds.push(uid);
        if (m.typing && uid !== myUserId) {
          typingUserIds.push(uid);
        }
        const sdkUser = client.getUser(uid);
        const cachedProfile = this.profileCache.get(uid);
        const existingUser = users[uid];
        const presenceRaw = sdkUser?.presence;
        const presence: MatrixUser['presence'] =
          presenceRaw === 'online'
            ? 'online'
            : presenceRaw === 'unavailable'
            ? 'unavailable'
            : 'offline';
        const powerLevel = m.powerLevel ?? 0;
        const rawMxcAvatar =
          m.getMxcAvatarUrl() ||
          (typeof sdkUser?.avatarUrl === 'string' && sdkUser.avatarUrl.startsWith('mxc://')
            ? sdkUser.avatarUrl
            : undefined) ||
          cachedProfile?.avatarMxcUrl ||
          existingUser?.avatarMxcUrl;
        const displayName =
          m.name || cachedProfile?.displayName || uid.split(':')[0].replace(/^@/, '');
        const memberEvContent = m.events?.member?.getContent() as Record<string, unknown> | undefined;
        const detectedBridge =
          detectBridgedAccount({
            userId: uid,
            displayName,
            currentUserId: myUserId,
            roomBridgeInfo,
            memberContent: memberEvContent,
          }) ?? existingUser?.bridged;

        users[uid] = {
          userId: uid,
          displayName,
          handle: uid.split(':')[0],
          avatarColor: hashColorIndex(uid),
          avatarMxcUrl: rawMxcAvatar || undefined,
          bio: existingUser?.bio,
          presence,
          lastActiveAgo: sdkUser?.lastActiveAgo,
          verified: !detectedBridge && this.isTrustedUser(uid),
          role: powerLevel >= 100 ? 'admin' : powerLevel >= 50 ? 'moderator' : 'member',
          powerLevels: {
            ...(existingUser?.powerLevels ?? {}),
            [roomId]: powerLevel,
          },
          bridged: detectedBridge,
        };
      }

      // Also ensure any non-joined message senders in the live timeline have user entries (e.g. departed or bridged members)
      for (const rawEv of room.getLiveTimeline().getEvents()) {
        const sender = rawEv.getSender() as UserId | undefined;
        if (!sender || users[sender]) continue;
        const memberObj = room.getMember(sender);
        const sdkUser = client.getUser(sender);
        const displayName =
          memberObj?.name || sdkUser?.displayName || sender.split(':')[0].replace(/^@/, '');
        const rawMxc =
          memberObj?.getMxcAvatarUrl() ||
          (typeof sdkUser?.avatarUrl === 'string' && sdkUser.avatarUrl.startsWith('mxc://')
            ? sdkUser.avatarUrl
            : undefined);
        const detectedBridge = detectBridgedAccount({
          userId: sender,
          displayName,
          currentUserId: myUserId,
          roomBridgeInfo,
          memberContent: memberObj?.events?.member?.getContent() as Record<string, unknown> | undefined,
        });
        users[sender] = {
          userId: sender,
          displayName,
          handle: sender.split(':')[0],
          avatarColor: hashColorIndex(sender),
          avatarMxcUrl: rawMxc || undefined,
          presence: 'offline',
          verified: !detectedBridge && this.isTrustedUser(sender),
          bridged: detectedBridge,
        };
      }

      // If no explicit `m.bridge` state event exists, infer room bridge info when members are bridged puppets
      const nonSelfMemberIds = memberIds.filter((id) => id !== myUserId);
      if (!roomBridgeInfo && nonSelfMemberIds.length > 0) {
        const bridgedMembers = nonSelfMemberIds
          .map((id) => users[id]?.bridged)
          .filter((b): b is NonNullable<typeof b> => Boolean(b));
        if (
          bridgedMembers.length > 0 &&
          (bridgedMembers.length === nonSelfMemberIds.length || bridgedMembers.length >= 2)
        ) {
          const protoCounts = new Map<string, { count: number; name: string; bot?: string }>();
          for (const b of bridgedMembers) {
            const prev = protoCounts.get(b.protocolId);
            protoCounts.set(b.protocolId, {
              count: (prev?.count ?? 0) + 1,
              name: prev?.name ?? b.protocolName,
              bot: prev?.bot ?? b.bridgeBot,
            });
          }
          const topProto = Array.from(protoCounts.entries()).sort((a, b) => b[1].count - a[1].count)[0];
          if (topProto) {
            roomBridgeInfo = {
              protocolId: topProto[0],
              protocolName: topProto[1].name,
              bridgeBot: topProto[1].bot,
            };
          }
        }
      }

      const isSelfOnly = memberIds.length === 1 && memberIds[0] === myUserId;
      // Exclude bridge bot when counting DM participants so 3-member mautrix DM portals [you, puppet, bot] classify as DM
      const humanMemberIds = roomBridgeInfo?.bridgeBot
        ? memberIds.filter((id) => id !== roomBridgeInfo?.bridgeBot)
        : memberIds;
      const isDm = !isSelfOnly && (directIds.has(roomId) || humanMemberIds.length === 2);
      const canSend = room.maySendMessage();
      const roomKind: RoomKind = isSelfOnly
        ? 'saved'
        : isDm
        ? 'dm'
        : !canSend
        ? 'channel'
        : 'group';

      const roomAvatarEv = room.currentState.getStateEvents('m.room.avatar', '');
      const rawRoomAvatar = roomAvatarEv?.getContent()?.url as string | undefined;
      const dmPeerId =
        roomKind === 'dm'
          ? humanMemberIds.find((id) => id !== myUserId) ?? memberIds.find((id) => id !== myUserId)
          : undefined;
      const roomAvatarMxcUrl =
        (rawRoomAvatar && rawRoomAvatar.startsWith('mxc://') ? rawRoomAvatar : undefined) ??
        (dmPeerId ? users[dmPeerId]?.avatarMxcUrl : undefined);

      // MSC2867 explicit `m.marked_unread` (plus legacy `com.famedly.marked_unread`)
      const markedUnreadEv =
        room.getAccountData('m.marked_unread' as never) ??
        room.getAccountData('com.famedly.marked_unread' as never);
      const markedUnread = Boolean(markedUnreadEv?.getContent()?.unread);

      const topicEv = room.currentState.getStateEvents('m.room.topic', '');
      const description =
        (topicEv?.getContent()?.topic as string | undefined) ||
        (roomKind === 'dm' ? `Matrix encrypted chat` : room.getCanonicalAlias() || roomId);

      const pinnedEv = room.currentState.getStateEvents('m.room.pinned_events', '');
      const pinnedRaw = pinnedEv?.getContent()?.pinned;
      const pinnedEventIds: EventId[] = Array.isArray(pinnedRaw) ? (pinnedRaw as EventId[]) : [];

      const favTag = room.tags?.['m.favourite'];
      const lowPrioTag = room.tags?.['m.lowpriority'];
      const pushRule = client.getRoomPushRule('global', roomId);
      const muted = Boolean(
        pushRule &&
          Array.isArray(pushRule.actions) &&
          pushRule.actions.includes('dont_notify' as never)
      );

      const unreadCount = room.getUnreadNotificationCount(sdk.NotificationCountType.Total) ?? 0;
      const mentionCount = room.getUnreadNotificationCount(sdk.NotificationCountType.Highlight) ?? 0;

      // Build room timeline (aggregating m.replace edits, m.annotation reactions, MSC3381 polls, MSC3440 threads, and MSC3672 live beacons)
      const liveRawEvents = room.getLiveTimeline().getEvents();
      const rawEvents = [...liveRawEvents];
      const seenRawIds = new Set(liveRawEvents.map((e) => e.getId()).filter(Boolean));
      const roomThreads = typeof room.getThreads === 'function' ? room.getThreads() : [];
      let addedThreadEvents = false;
      for (const th of roomThreads) {
        for (const tev of th.events) {
          const tid = tev.getId();
          if (tid && !seenRawIds.has(tid)) {
            seenRawIds.add(tid);
            rawEvents.push(tev);
            addedThreadEvents = true;
          }
        }
      }
      if (addedThreadEvents) {
        rawEvents.sort((a, b) => a.getTs() - b.getTs());
      }
      const editsByTarget = new Map<string, { body: string; ts: number; content: Record<string, unknown> }>();
      const reactionsByTarget = new Map<string, Map<string, Set<UserId>>>();
      const pollResponsesByPollId = new Map<
        string,
        Map<UserId, { answers: string[]; ts: number }>
      >();
      const pollEndByPollId = new Map<string, number>();
      const latestBeaconUpdateByInfoId = new Map<
        string,
        { uri: string; ts: number; description?: string }
      >();

      // Seed latest beacon locations from matrix-js-sdk's room.currentState.beacons tracker
      const activeRoomBeacons = new Map<string, MatrixSdk.Beacon>();
      for (const beacon of room.currentState.beacons.values()) {
        beacon.monitorLiveness();
        activeRoomBeacons.set(beacon.beaconInfoId, beacon);
        if (beacon.latestLocationState?.uri) {
          latestBeaconUpdateByInfoId.set(beacon.beaconInfoId, {
            uri: beacon.latestLocationState.uri,
            ts: beacon.latestLocationState.timestamp ?? Date.now(),
            description: beacon.latestLocationState.description ?? undefined,
          });
        }
      }

      for (const ev of rawEvents) {
        if (ev.isRedacted()) continue;
        const evType = ev.getType();
        const content = ev.getContent() as Record<string, unknown>;
        const relates = content['m.relates_to'] as
          | { rel_type?: string; event_id?: string; key?: string }
          | undefined;

        if (
          (evType === 'org.matrix.msc3672.beacon' || evType === 'm.beacon') &&
          relates?.event_id
        ) {
          const mscLoc = (content['org.matrix.msc3488.location'] ?? content['m.location']) as
            | { uri?: string; description?: string }
            | undefined;
          const uri = mscLoc?.uri;
          const ts =
            (typeof content['org.matrix.msc3488.ts'] === 'number'
              ? content['org.matrix.msc3488.ts']
              : undefined) ?? ev.getTs();
          if (uri) {
            const prev = latestBeaconUpdateByInfoId.get(relates.event_id);
            if (!prev || ts >= prev.ts) {
              latestBeaconUpdateByInfoId.set(relates.event_id, {
                uri,
                ts,
                description: mscLoc?.description,
              });
            }
          }
          continue;
        }

        if (evType === 'm.reaction' && relates?.rel_type === 'm.annotation' && relates.event_id && relates.key) {
          let byEmoji = reactionsByTarget.get(relates.event_id);
          if (!byEmoji) {
            byEmoji = new Map();
            reactionsByTarget.set(relates.event_id, byEmoji);
          }
          let senders = byEmoji.get(relates.key);
          if (!senders) {
            senders = new Set();
            byEmoji.set(relates.key, senders);
          }
          const sender = ev.getSender() as UserId | undefined;
          if (sender) senders.add(sender);
          continue;
        }

        if (
          (evType === 'org.matrix.msc3381.poll.end' || evType === 'm.poll.end') &&
          relates?.rel_type === 'm.reference' &&
          relates.event_id
        ) {
          const ts = ev.getTs();
          const prev = pollEndByPollId.get(relates.event_id);
          if (prev === undefined || ts < prev) {
            pollEndByPollId.set(relates.event_id, ts);
          }
          continue;
        }

        if (
          (evType === 'org.matrix.msc3381.poll.response' || evType === 'm.poll.response') &&
          relates?.rel_type === 'm.reference' &&
          relates.event_id
        ) {
          const respBody = (content['org.matrix.msc3381.poll.response'] ??
            content['m.poll.response']) as { answers?: unknown } | undefined;
          const sender = ev.getSender() as UserId | undefined;
          if (sender && Array.isArray(respBody?.answers)) {
            const answers = respBody.answers.filter((a): a is string => typeof a === 'string');
            let byUser = pollResponsesByPollId.get(relates.event_id);
            if (!byUser) {
              byUser = new Map();
              pollResponsesByPollId.set(relates.event_id, byUser);
            }
            const ts = ev.getTs();
            const prev = byUser.get(sender);
            if (!prev || ts >= prev.ts) {
              byUser.set(sender, { answers, ts });
            }
          }
          continue;
        }

        if (evType === 'm.room.message' && relates?.rel_type === 'm.replace' && relates.event_id) {
          const newContent = (content['m.new_content'] as Record<string, unknown> | undefined) ?? content;
          const body = typeof newContent.body === 'string' ? newContent.body : '';
          const ts = ev.getTs();
          const prev = editsByTarget.get(relates.event_id);
          if (!prev || ts >= prev.ts) {
            editsByTarget.set(relates.event_id, { body, ts, content: newContent });
          }
        }
      }

      // Compute per-user read high-water marks across rawEvents (`m.read` / `m.read.private` receipts
      // plus implicit read when a member sends a message, sticker, or reaction).
      // Matrix read receipts sit only on the latest read event, so every earlier event is also read.
      const readerHighWater = new Map<UserId, { idx: number; ts: number }>();
      let lastReadIdxByOther = -1;
      for (let i = rawEvents.length - 1; i >= 0; i -= 1) {
        const rev = rawEvents[i];
        const receipts = room.getReceiptsForEvent(rev);
        for (const rc of receipts) {
          if (rc.type !== 'm.read' && rc.type !== 'm.read.private') continue;
          const uid = rc.userId as UserId;
          if (!readerHighWater.has(uid)) {
            const rcTs = typeof rc.data?.ts === 'number' ? rc.data.ts : rev.getTs();
            readerHighWater.set(uid, { idx: i, ts: rcTs });
          }
          if (uid !== myUserId && lastReadIdxByOther < 0) {
            lastReadIdxByOther = i;
          }
        }
        const readUsers = room.getUsersReadUpTo(rev);
        for (const rawUid of readUsers) {
          const uid = rawUid as UserId;
          if (!readerHighWater.has(uid)) {
            readerHighWater.set(uid, { idx: i, ts: rev.getTs() });
          }
          if (uid !== myUserId && lastReadIdxByOther < 0) {
            lastReadIdxByOther = i;
          }
        }
        const revSender = rev.getSender() as UserId | undefined;
        const revType = rev.getType();
        if (
          revSender &&
          (revType === 'm.room.message' ||
            revType === 'm.sticker' ||
            revType === 'm.reaction' ||
            revType === 'm.room.encrypted')
        ) {
          if (!readerHighWater.has(revSender)) {
            readerHighWater.set(revSender, { idx: i, ts: rev.getTs() });
          }
          if (revSender !== myUserId && lastReadIdxByOther < 0) {
            lastReadIdxByOther = i;
          }
        }
      }
      const otherMemberIds = memberIds.filter((id) => id !== myUserId);
      const getReadersForIndex = (rawIdx: number, senderId: UserId) => {
        if (isSelfOnly || readerHighWater.size === 0) return undefined;
        const list: { userId: UserId; ts: number }[] = [];
        for (const [uid, info] of readerHighWater.entries()) {
          if (uid === senderId || info.idx < rawIdx) continue;
          list.push({ userId: uid, ts: info.ts });
        }
        if (list.length === 0) return undefined;
        list.sort((a, b) => b.ts - a.ts);
        return list.slice(0, 50);
      };

      const renderedBeaconInfoIds = new Set<string>();
      const mappedEvents: MatrixTimelineEvent[] = [];
      for (let rawIdx = 0; rawIdx < rawEvents.length; rawIdx += 1) {
        const ev = rawEvents[rawIdx];
        if (ev.isRedacted()) continue;
        const evType = ev.getType();
        const isBeaconInfo =
          evType === 'org.matrix.msc3672.beacon_info' || evType === 'm.beacon_info';
        const isPollStart =
          evType === 'org.matrix.msc3381.poll.start' || evType === 'm.poll.start';
        const isSystemNoticeType =
          evType === 'm.room.member' ||
          evType === 'm.room.name' ||
          evType === 'm.room.topic' ||
          evType === 'm.room.avatar' ||
          evType === 'm.room.create' ||
          evType === 'm.room.tombstone' ||
          evType === 'm.room.encryption' ||
          evType === 'm.room.pinned_events' ||
          evType === 'm.room.power_levels' ||
          evType === 'm.room.join_rules' ||
          evType === 'm.room.canonical_alias' ||
          evType === 'm.room.history_visibility' ||
          evType === 'm.call.invite' ||
          evType === 'm.call.reject' ||
          evType === 'm.call.hangup' ||
          evType === 'm.call.notify' ||
          evType === 'org.matrix.msc3401.call';

        if (isSystemNoticeType) {
          const noticeText = formatRoomSystemNotice(ev, users);
          if (noticeText) {
            const rawSysContent = ev.getContent() as Record<string, unknown>;
            const replacementRoomId =
              evType === 'm.room.tombstone' && typeof rawSysContent.replacement_room === 'string'
                ? (rawSysContent.replacement_room as RoomId)
                : undefined;
            mappedEvents.push({
              eventId: (ev.getId() ?? `$sys_${ev.getTs()}_${rawIdx}`) as EventId,
              roomId,
              senderId: (ev.getSender() ?? myUserId) as UserId,
              originServerTs: ev.getTs(),
              type: 'm.room.message',
              isSystemNotice: true,
              replacementRoomId,
              content: {
                msgtype: 'm.notice',
                body: noticeText,
              },
              reactions: [],
            });
          }
          continue;
        }

        if (
          evType !== 'm.room.message' &&
          evType !== 'm.sticker' &&
          evType !== 'm.room.encrypted' &&
          evType !== 'm.location' &&
          evType !== 'org.matrix.msc3488.location' &&
          !isBeaconInfo &&
          !isPollStart
        ) {
          continue;
        }

        const content = ev.getContent() as Record<string, unknown>;
        const relates = content['m.relates_to'] as
          | {
              rel_type?: string;
              event_id?: string;
              is_falling_back?: boolean;
              'm.in_reply_to'?: { event_id?: string };
            }
          | undefined;

        // Skip replacement carrier events (their payload is merged into the original event)
        if (relates?.rel_type === 'm.replace') continue;

        const eventId = (ev.getId() ?? `$local_${ev.getTs()}`) as EventId;
        const senderId = (ev.getSender() ?? myUserId) as UserId;
        const threadRootId =
          relates?.rel_type === 'm.thread' && typeof relates.event_id === 'string'
            ? (relates.event_id as EventId)
            : undefined;
        const rawReplyTo = relates?.['m.in_reply_to']?.event_id as EventId | undefined;
        const replyToEventId =
          threadRootId && relates?.is_falling_back === true
            ? threadRootId
            : rawReplyTo ?? threadRootId;

        const reactionMap = reactionsByTarget.get(eventId);
        const reactions: ReactionGroup[] = reactionMap
          ? Array.from(reactionMap.entries()).map(([emoji, senders]) => ({
              emoji,
              senders: Array.from(senders),
            }))
          : [];

        let status: DeliveryStatus | undefined;
        if (senderId === myUserId) {
          const evStatus = ev.status;
          if (
            evStatus === sdk.EventStatus.SENDING ||
            evStatus === sdk.EventStatus.ENCRYPTING ||
            evStatus === sdk.EventStatus.QUEUED
          ) {
            status = 'sending';
          } else {
            const readByOther =
              isSelfOnly ||
              rawIdx <= lastReadIdxByOther ||
              (otherMemberIds.length <= 50 &&
                otherMemberIds.some((u) => room.hasUserReadEvent(u, eventId)));
            status = readByOther ? 'read' : 'sent';
          }
        }

        if (isPollStart) {
          const pollBody = (content['org.matrix.msc3381.poll.start'] ??
            content['m.poll.start']) as
            | {
                question?: unknown;
                kind?: string;
                max_selections?: number;
                answers?: { id?: string; [k: string]: unknown }[];
              }
            | undefined;
          if (!pollBody || !Array.isArray(pollBody.answers) || pollBody.answers.length === 0) {
            continue;
          }
          const question =
            extractExtensibleText(pollBody.question) ||
            extractExtensibleText(content) ||
            'Poll';
          const kind: MessagePoll['kind'] =
            typeof pollBody.kind === 'string' && pollBody.kind.includes('undisclosed')
              ? 'undisclosed'
              : 'disclosed';
          const maxSelections = Math.max(
            1,
            typeof pollBody.max_selections === 'number' ? pollBody.max_selections : 1
          );
          const endedAt = pollEndByPollId.get(eventId);
          const ended = endedAt !== undefined;

          const validAnswerIds = new Set<string>();
          const answerOptions: PollAnswerOption[] = [];
          for (let i = 0; i < pollBody.answers.length; i += 1) {
            const rawAns = pollBody.answers[i];
            const id = typeof rawAns?.id === 'string' && rawAns.id ? rawAns.id : `ans_${i}`;
            const text = extractExtensibleText(rawAns) || `Option ${i + 1}`;
            validAnswerIds.add(id);
            answerOptions.push({ id, text, voters: [] });
          }

          const votersByAnswer = new Map<string, UserId[]>();
          const uniqueVoters = new Set<UserId>();
          const rawResponses = pollResponsesByPollId.get(eventId);
          if (rawResponses) {
            for (const [voterId, resp] of rawResponses.entries()) {
              // Ignore votes cast after poll.end per MSC3381
              if (endedAt !== undefined && resp.ts > endedAt) continue;
              const filtered = Array.from(
                new Set(resp.answers.filter((a) => validAnswerIds.has(a)))
              ).slice(0, maxSelections);
              if (filtered.length === 0) continue;
              uniqueVoters.add(voterId);
              for (const ansId of filtered) {
                const list = votersByAnswer.get(ansId) ?? [];
                list.push(voterId);
                votersByAnswer.set(ansId, list);
              }
            }
          }

          const poll: MessagePoll = {
            question,
            kind,
            maxSelections,
            answers: answerOptions.map((a) => ({
              ...a,
              voters: votersByAnswer.get(a.id) ?? [],
            })),
            ended,
            endedAt,
            totalVoters: uniqueVoters.size,
          };

          mappedEvents.push({
            eventId,
            roomId,
            senderId,
            originServerTs: ev.getTs(),
            type: 'm.room.message',
            content: {
              msgtype: 'm.poll',
              body: question,
              poll,
            },
            replyToEventId,
            threadRootId,
            reactions,
            readBy: getReadersForIndex(rawIdx, senderId),
            status,
          });
          continue;
        }

        if (isBeaconInfo) {
          // Only render the start/active beacon_info state event (skip pure `live: false` stop markers that have no coords)
          const liveFlag = Boolean(content.live);
          const timeoutMs = typeof content.timeout === 'number' ? content.timeout : 900_000;
          const startTs =
            (typeof content['org.matrix.msc3488.ts'] === 'number'
              ? content['org.matrix.msc3488.ts']
              : undefined) ?? ev.getTs();
          const expiresAt = startTs + timeoutMs;
          const desc = typeof content.description === 'string' && content.description.trim()
            ? content.description.trim()
            : 'Live Location';
          const sdkBeacon = activeRoomBeacons.get(eventId);
          const latest = latestBeaconUpdateByInfoId.get(eventId);
          const isCurrentlyLive = sdkBeacon ? sdkBeacon.isLive : liveFlag && Date.now() < expiresAt;

          // Skip stop-state events (`live: false`) with no coordinate updates referencing them
          if (!liveFlag && !latest && !sdkBeacon) continue;

          const parsedLoc = latest?.uri ? parseGeoUri(latest.uri, desc) : null;
          renderedBeaconInfoIds.add(eventId);
          mappedEvents.push({
            eventId,
            roomId,
            senderId,
            originServerTs: ev.getTs(),
            type: 'm.room.message',
            isSystemNotice: !parsedLoc || undefined,
            content: parsedLoc
              ? {
                  msgtype: 'm.location',
                  body: desc,
                  location: {
                    ...parsedLoc,
                    isLive: isCurrentlyLive,
                    ended: !isCurrentlyLive,
                    beaconInfoEventId: eventId,
                    expiresAt,
                    lastUpdatedTs: latest?.ts ?? startTs,
                  },
                }
              : {
                  msgtype: 'm.notice',
                  body: isCurrentlyLive
                    ? `📍 ${users[senderId]?.displayName ?? senderId} started sharing live location (waiting for GPS fix…)`
                    : `📍 ${users[senderId]?.displayName ?? senderId}'s live location share ended`,
                },
            reactions,
            status,
          });
          continue;
        }

        if (evType === 'm.room.encrypted') {
          mappedEvents.push({
            eventId,
            roomId,
            senderId,
            originServerTs: ev.getTs(),
            type: 'm.room.message',
            isSystemNotice: true,
            content: {
              msgtype: 'm.notice',
              body: ev.isDecryptionFailure()
                ? '🔒 Unable to decrypt message (keys not yet shared with this device).'
                : '🔒 Decrypting message…',
            },
            reactions,
            status,
          });
          continue;
        }

        if (evType === 'm.sticker') {
          const info = (content.info as Record<string, unknown> | undefined) ?? {};
          const rawUrl = typeof content.url === 'string' ? content.url : '';
          const encFile = content.file as MatrixEncryptedFile | undefined;
          const mxcUrl = encFile?.url ?? (rawUrl.startsWith('mxc://') ? rawUrl : undefined);
          const thumbInfo = info.thumbnail_info as
            | { w?: number; h?: number; mimetype?: string; size?: number }
            | undefined;
          const sticker: MatrixStickerContent = {
            body: typeof content.body === 'string' ? content.body : 'Sticker',
            // Leave `url` empty for Matrix mxc:// / encrypted files so `useMatrixMedia`
            // fetches via Matrix v1.11+ authenticated media download with Bearer token.
            url: !encFile && rawUrl && !rawUrl.startsWith('mxc://') ? rawUrl : '',
            mxcUrl,
            encryptedFile: encFile,
            info: {
              w: typeof info.w === 'number' ? info.w : 256,
              h: typeof info.h === 'number' ? info.h : 256,
              mimetype: typeof info.mimetype === 'string' ? info.mimetype : 'image/png',
              size: typeof info.size === 'number' ? info.size : undefined,
              ...(info.is_animated === true ? { is_animated: true } : {}),
              ...(typeof info.thumbnail_url === 'string'
                ? { thumbnail_url: info.thumbnail_url }
                : {}),
              ...(thumbInfo && typeof thumbInfo.mimetype === 'string'
                ? {
                    thumbnail_info: {
                      w: typeof thumbInfo.w === 'number' ? thumbInfo.w : 128,
                      h: typeof thumbInfo.h === 'number' ? thumbInfo.h : 128,
                      mimetype: thumbInfo.mimetype,
                      size: typeof thumbInfo.size === 'number' ? thumbInfo.size : undefined,
                    },
                  }
                : {}),
            },
          };
          const stickerFwd =
            typeof content['org.neogram.forwarded_from'] === 'string' &&
            content['org.neogram.forwarded_from'].trim()
              ? content['org.neogram.forwarded_from'].trim()
              : undefined;
          mappedEvents.push({
            eventId,
            roomId,
            senderId,
            originServerTs: ev.getTs(),
            type: 'm.sticker',
            content: { msgtype: 'm.text', body: sticker.body },
            sticker,
            replyToEventId,
            threadRootId,
            forwardedFrom: stickerFwd,
            reactions,
            readBy: getReadersForIndex(rawIdx, senderId),
            status,
          });
          continue;
        }

        const edit = editsByTarget.get(eventId);
        const effContent = edit?.content ?? content;
        const rawMsgtype = typeof effContent.msgtype === 'string' ? effContent.msgtype : 'm.text';
        const rawBody = typeof effContent.body === 'string' ? effContent.body : '';
        const cleanBody = replyToEventId ? stripMatrixReplyFallback(rawBody) : rawBody;
        const info = (effContent.info as Record<string, unknown> | undefined) ?? {};
        const rawUrl = typeof effContent.url === 'string' ? effContent.url : undefined;
        const encFile = effContent.file as MatrixEncryptedFile | undefined;
        const mxcUrl = encFile?.url ?? (rawUrl?.startsWith('mxc://') ? rawUrl : undefined);

        const effFormat =
          effContent.format === 'org.matrix.custom.html' &&
          typeof effContent.formatted_body === 'string' &&
          effContent.formatted_body.trim().length > 0
            ? ('org.matrix.custom.html' as const)
            : undefined;
        const effFormattedBody = effFormat ? (effContent.formatted_body as string) : undefined;

        const hasSpoilerFlag = Boolean(
          effContent['fi.mau.spoiler'] ||
            effContent['xyz.amorgan.spoiler'] ||
            effContent['org.neogram.spoiler'] ||
            info['fi.mau.spoiler'] ||
            info['xyz.amorgan.spoiler']
        );

        const linkPreviews = parseBeeperLinkPreviews(effContent);

        const rawMediaGroupId =
          effContent['fi.mau.telegram.media_group_id'] ?? effContent['org.neogram.media_group_id'];
        const mediaGroupId =
          typeof rawMediaGroupId === 'string' && rawMediaGroupId.trim()
            ? rawMediaGroupId.trim()
            : typeof rawMediaGroupId === 'number'
            ? String(rawMediaGroupId)
            : undefined;

        const parseForwardedFrom = (): string | undefined => {
          if (typeof effContent['org.neogram.forwarded_from'] === 'string') {
            const f = effContent['org.neogram.forwarded_from'].trim();
            if (f) return f;
          }
          const tgFwd = effContent['fi.mau.telegram.forward_info'];
          if (tgFwd && typeof tgFwd === 'object') {
            const obj = tgFwd as Record<string, unknown>;
            const name =
              (typeof obj.from_name === 'string' && obj.from_name.trim()) ||
              (typeof obj.sender_name === 'string' && obj.sender_name.trim()) ||
              (typeof obj.chat_name === 'string' && obj.chat_name.trim()) ||
              (typeof obj.channel_name === 'string' && obj.channel_name.trim()) ||
              (typeof obj.name === 'string' && obj.name.trim()) ||
              (typeof obj.username === 'string' && `@${obj.username.trim()}`);
            if (name) return name;
            return 'Telegram';
          }
          const beeperFwd = effContent['com.beeper.forwarded'];
          if (typeof beeperFwd === 'string' && beeperFwd.trim()) return beeperFwd.trim();
          if (beeperFwd === true) return 'another chat';
          return undefined;
        };
        const forwardedFrom = parseForwardedFrom();

        const parseBridgedContact = (): MessageContact | undefined => {
          if (rawMsgtype === 'org.neogram.contact' && effContent.contact && typeof effContent.contact === 'object') {
            const c = effContent.contact as Record<string, unknown>;
            if (typeof c.displayName === 'string' && c.displayName.trim()) {
              return {
                displayName: c.displayName.trim(),
                phone: typeof c.phone === 'string' ? c.phone : undefined,
                email: typeof c.email === 'string' ? c.email : undefined,
                userId: typeof c.userId === 'string' ? (c.userId as UserId) : undefined,
                organization: typeof c.organization === 'string' ? c.organization : undefined,
                note: typeof c.note === 'string' ? c.note : undefined,
                avatarMxcUrl: typeof c.avatarMxcUrl === 'string' ? c.avatarMxcUrl : undefined,
                vcard: typeof c.vcard === 'string' ? c.vcard : typeof effContent.vcard === 'string' ? effContent.vcard : undefined,
              };
            }
          }
          const tgContact = effContent['fi.mau.telegram.contact'] ?? effContent['com.beeper.contact'];
          if (tgContact && typeof tgContact === 'object') {
            const c = tgContact as Record<string, unknown>;
            const rawVcard = typeof c.vcard === 'string' ? c.vcard : undefined;
            const parsedVcard = rawVcard ? parseVCardContact(rawVcard) : null;
            const first = typeof c.first_name === 'string' ? c.first_name.trim() : '';
            const last = typeof c.last_name === 'string' ? c.last_name.trim() : '';
            const fullName =
              [first, last].filter(Boolean).join(' ') ||
              parsedVcard?.displayName ||
              (typeof c.display_name === 'string' ? c.display_name.trim() : '') ||
              'Shared Contact';
            const phone =
              (typeof c.phone_number === 'string' && c.phone_number.trim()) ||
              (typeof c.phone === 'string' && c.phone.trim()) ||
              parsedVcard?.phone;
            return {
              displayName: fullName,
              phone: phone || undefined,
              email: parsedVcard?.email,
              organization: parsedVcard?.organization,
              note: parsedVcard?.note,
              userId: parsedVcard?.userId,
              vcard: rawVcard,
            };
          }
          return undefined;
        };
        const bridgedContact = parseBridgedContact();

        let msgContent: MatrixMessageContent;
        if (rawMsgtype === 'm.image' && (rawUrl || encFile)) {
          const imgMime = typeof info.mimetype === 'string' ? info.mimetype : 'image/png';
          const imgFilename =
            (typeof effContent.filename === 'string' ? effContent.filename : undefined) ||
            cleanBody ||
            'Image';
          const imgCaption =
            typeof effContent.filename === 'string' && cleanBody === effContent.filename
              ? ''
              : cleanBody;
          const isGif =
            imgMime.toLowerCase() === 'image/gif' ||
            Boolean(
              effContent['fi.mau.gif'] ||
                effContent['org.neogram.gif'] ||
                info['xyz.amorgan.gif']
            );
          msgContent = {
            msgtype: 'm.image',
            body: imgCaption,
            format: imgCaption ? effFormat : undefined,
            formattedBody: imgCaption ? effFormattedBody : undefined,
            media: {
              kind: 'image',
              name: imgFilename,
              mimeType: imgMime,
              width: typeof info.w === 'number' ? info.w : undefined,
              height: typeof info.h === 'number' ? info.h : undefined,
              sizeBytes: typeof info.size === 'number' ? info.size : undefined,
              isGif: isGif || undefined,
              spoiler: hasSpoilerFlag || undefined,
              blurhash: typeof info['xyz.amorgan.blurhash'] === 'string' ? info['xyz.amorgan.blurhash'] : undefined,
              previewUrl: !encFile && rawUrl && !rawUrl.startsWith('mxc://') ? rawUrl : undefined,
              mxcUrl,
              encryptedFile: encFile,
            },
          };
        } else if (rawMsgtype === 'm.video' && (rawUrl || encFile)) {
          const thumbFile = info.thumbnail_file as MatrixEncryptedFile | undefined;
          const rawThumbUrl =
            typeof info.thumbnail_url === 'string' ? info.thumbnail_url : undefined;
          const thumbInfo = info.thumbnail_info as
            | { mimetype?: string; 'xyz.amorgan.blurhash'?: string }
            | undefined;
          const filename =
            (typeof effContent.filename === 'string' ? effContent.filename : undefined) ||
            cleanBody ||
            'Video';
          const caption =
            typeof effContent.filename === 'string' && cleanBody && cleanBody !== effContent.filename
              ? cleanBody
              : '';
          const isGif = Boolean(
            effContent['fi.mau.gif'] ||
              effContent['org.neogram.gif'] ||
              effContent['org.matrix.msc3553.gif'] ||
              info['fi.mau.gif'] ||
              info['xyz.amorgan.gif']
          );
          const isVideoNote = Boolean(
            effContent['fi.mau.telegram.video_note'] ||
              effContent['org.matrix.msc3245.video_note'] ||
              effContent['org.neogram.video_note'] ||
              info['fi.mau.telegram.video_note']
          );
          msgContent = {
            msgtype: 'm.video',
            body: caption,
            format: caption ? effFormat : undefined,
            formattedBody: caption ? effFormattedBody : undefined,
            media: {
              kind: 'video',
              name: filename,
              mimeType: typeof info.mimetype === 'string' ? info.mimetype : 'video/mp4',
              width: typeof info.w === 'number' ? info.w : undefined,
              height: typeof info.h === 'number' ? info.h : undefined,
              durationSec:
                typeof info.duration === 'number'
                  ? Math.max(1, Math.round(info.duration / 1000))
                  : undefined,
              sizeBytes: typeof info.size === 'number' ? info.size : undefined,
              isGif: isGif || undefined,
              isVideoNote: isVideoNote || undefined,
              spoiler: hasSpoilerFlag || undefined,
              previewUrl: !encFile && rawUrl && !rawUrl.startsWith('mxc://') ? rawUrl : undefined,
              mxcUrl,
              encryptedFile: encFile,
              thumbnailMxcUrl:
                thumbFile?.url ??
                (rawThumbUrl && rawThumbUrl.startsWith('mxc://') ? rawThumbUrl : undefined),
              thumbnailPreviewUrl:
                !thumbFile && rawThumbUrl && !rawThumbUrl.startsWith('mxc://')
                  ? rawThumbUrl
                  : undefined,
              thumbnailEncryptedFile: thumbFile,
              thumbnailMimeType: thumbInfo?.mimetype || 'image/jpeg',
              blurhash:
                (typeof info['xyz.amorgan.blurhash'] === 'string'
                  ? info['xyz.amorgan.blurhash']
                  : undefined) ??
                (typeof thumbInfo?.['xyz.amorgan.blurhash'] === 'string'
                  ? thumbInfo['xyz.amorgan.blurhash']
                  : undefined),
            },
          };
        } else if (rawMsgtype === 'm.file') {
          const fileName =
            (typeof effContent.filename === 'string' ? effContent.filename : undefined) ||
            cleanBody ||
            'Attachment';
          const fileMime =
            typeof info.mimetype === 'string' ? info.mimetype : 'application/octet-stream';
          const isVcardFile =
            fileMime.toLowerCase() === 'text/vcard' ||
            fileMime.toLowerCase() === 'text/x-vcard' ||
            /\.vcf$/i.test(fileName);
          const vcardInline =
            typeof effContent.vcard === 'string' ? parseVCardContact(effContent.vcard) : null;
          if (isVcardFile) {
            const cleanContactName =
              vcardInline?.displayName ||
              fileName.replace(/\.vcf$/i, '').replace(/[_-]+/g, ' ').trim() ||
              'Shared Contact';
            msgContent = {
              msgtype: 'org.neogram.contact',
              body: `Contact: ${cleanContactName}`,
              contact: vcardInline ?? {
                displayName: cleanContactName,
                note: 'vCard attachment (.vcf)',
              },
              media: {
                kind: 'file',
                name: fileName,
                mimeType: fileMime,
                sizeBytes: typeof info.size === 'number' ? info.size : undefined,
                mxcUrl,
                encryptedFile: encFile,
              },
            };
          } else {
            const fileCaption =
              typeof effContent.filename === 'string' && cleanBody && cleanBody !== effContent.filename
                ? cleanBody
                : '';
            msgContent = {
              msgtype: 'm.file',
              body: fileCaption,
              format: fileCaption ? effFormat : undefined,
              formattedBody: fileCaption ? effFormattedBody : undefined,
              media: {
                kind: 'file',
                name: fileName,
                mimeType: fileMime,
                sizeBytes: typeof info.size === 'number' ? info.size : undefined,
                mxcUrl,
                encryptedFile: encFile,
              },
            };
          }
        } else if (rawMsgtype === 'm.audio') {
          const mscAudio = effContent['org.matrix.msc1767.audio'] as
            | { duration?: number; waveform?: number[] }
            | undefined;
          const rawWave = mscAudio?.waveform;
          const normalizedWave = Array.isArray(rawWave) && rawWave.length > 0
            ? rawWave.slice(0, 32).map((n) => Math.max(16, Math.min(100, Math.round((Number(n) / 1024) * 100))))
            : undefined;
          const isVoice = Boolean(
            effContent['org.matrix.msc3245.voice'] !== undefined ||
              effContent['m.voice'] !== undefined ||
              normalizedWave
          );
          const audioFilename =
            (typeof effContent.filename === 'string' ? effContent.filename : undefined) ||
            cleanBody ||
            (isVoice ? 'voice.ogg' : 'audio.mp3');
          const audioCaption =
            !isVoice && typeof effContent.filename === 'string' && cleanBody && cleanBody !== effContent.filename
              ? cleanBody
              : '';
          msgContent = {
            msgtype: 'm.audio',
            body: isVoice ? cleanBody || 'Voice message' : audioCaption,
            media: {
              kind: 'audio',
              name: audioFilename,
              mimeType: typeof info.mimetype === 'string' ? info.mimetype : isVoice ? 'audio/ogg' : 'audio/mpeg',
              sizeBytes: typeof info.size === 'number' ? info.size : undefined,
              durationSec:
                typeof info.duration === 'number'
                  ? Math.max(1, Math.round(info.duration / 1000))
                  : typeof mscAudio?.duration === 'number'
                  ? Math.max(1, Math.round(mscAudio.duration / 1000))
                  : isVoice
                  ? 10
                  : undefined,
              waveform: normalizedWave,
              isVoice,
              artist: typeof info.artist === 'string' ? info.artist : undefined,
              mxcUrl,
              encryptedFile: encFile,
            },
          };
        } else if (rawMsgtype === 'm.key.verification.request') {
          msgContent = {
            msgtype: 'm.notice',
            body: `🔐 ${users[senderId]?.displayName ?? senderId} requested device verification`,
          };
        } else if (bridgedContact) {
          msgContent = {
            msgtype: 'org.neogram.contact',
            body: cleanBody || `Contact: ${bridgedContact.displayName}`,
            contact: bridgedContact,
          };
        } else if (rawMsgtype === 'org.neogram.checklist' && effContent.checklist) {
          msgContent = {
            msgtype: 'org.neogram.checklist',
            body: cleanBody,
            checklist: effContent.checklist as MatrixMessageContent['checklist'],
          };
        } else if (
          rawMsgtype === 'm.location' ||
          evType === 'm.location' ||
          evType === 'org.matrix.msc3488.location' ||
          typeof effContent.geo_uri === 'string' ||
          Boolean(effContent['org.matrix.msc3488.location']) ||
          Boolean(effContent['m.location'])
        ) {
          const mscLoc = (effContent['org.matrix.msc3488.location'] ??
            effContent['m.location']) as { uri?: string; description?: string } | undefined;
          const geoUri =
            (typeof effContent.geo_uri === 'string' ? effContent.geo_uri : undefined) ??
            mscLoc?.uri;
          const desc =
            mscLoc?.description ||
            (cleanBody && !/^location\s+geo:/i.test(cleanBody) && !/^geo:/i.test(cleanBody)
              ? cleanBody
              : undefined);
          const parsedLoc = parseGeoUri(geoUri, desc);
          msgContent = parsedLoc
            ? {
                msgtype: 'm.location',
                body: parsedLoc.description || cleanBody || parsedLoc.geoUri,
                location: parsedLoc,
              }
            : { msgtype: 'm.text', body: cleanBody };
        } else if (rawMsgtype === 'm.notice') {
          msgContent = {
            msgtype: 'm.notice',
            body: cleanBody,
            format: effFormat,
            formattedBody: effFormattedBody,
            linkPreviews,
          };
        } else if (rawMsgtype === 'm.emote') {
          msgContent = {
            msgtype: 'm.emote',
            body: cleanBody,
            format: effFormat,
            formattedBody: effFormattedBody,
            linkPreviews,
          };
        } else {
          // Also gracefully parse bridged vCard text or standalone geo: URIs
          const parsedVcard = parseVCardContact(cleanBody);
          const inlineGeoMatch = !parsedVcard
            ? /\b(geo:-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?(?:,-?\d+(?:\.\d+)?)?(?:;[^\s]+)?)/i.exec(
                cleanBody
              )
            : null;
          const parsedInline = inlineGeoMatch
            ? parseGeoUri(
                inlineGeoMatch[1],
                cleanBody
                  .replace(inlineGeoMatch[1], '')
                  .replace(/^location[:\s-]*/i, '')
                  .trim()
              )
            : null;
          msgContent = parsedVcard
            ? {
                msgtype: 'org.neogram.contact',
                body: `Contact: ${parsedVcard.displayName}`,
                contact: parsedVcard,
              }
            : parsedInline
            ? {
                msgtype: 'm.location',
                body: parsedInline.description || cleanBody,
                location: parsedInline,
              }
            : {
                msgtype: 'm.text',
                body: cleanBody,
                format: effFormat,
                formattedBody: effFormattedBody,
                linkPreviews,
              };
        }

        const rawMentions = effContent['m.mentions'] as
          | { user_ids?: unknown; room?: unknown }
          | undefined;
        const parsedMentionedUserIds =
          Array.isArray(rawMentions?.user_ids) && rawMentions.user_ids.length > 0
            ? rawMentions.user_ids.filter(
                (id): id is UserId => typeof id === 'string' && id.startsWith('@')
              )
            : undefined;
        const parsedMentionRoom = rawMentions?.room === true || undefined;

        if (parsedMentionedUserIds && parsedMentionedUserIds.length > 0) {
          msgContent.mentionedUserIds = parsedMentionedUserIds;
        }
        if (parsedMentionRoom) {
          msgContent.mentionRoom = true;
        }

        mappedEvents.push({
          eventId,
          roomId,
          senderId,
          originServerTs: ev.getTs(),
          type: 'm.room.message',
          isSystemNotice: rawMsgtype === 'm.key.verification.request' || undefined,
          content: msgContent,
          replyToEventId,
          threadRootId,
          replyQuote:
            typeof effContent['org.neogram.reply_quote'] === 'string' &&
            effContent['org.neogram.reply_quote'].trim()
              ? effContent['org.neogram.reply_quote'].trim()
              : undefined,
          forwardedFrom,
          mediaGroupId,
          editedAt: edit?.ts,
          reactions,
          readBy: getReadersForIndex(rawIdx, senderId),
          status,
        });
      }

      // Aggregate MSC3440 thread summaries onto root messages
      const threadStatsByRoot = new Map<
        EventId,
        { count: number; participants: UserId[]; lastTs: number }
      >();
      for (const me of mappedEvents) {
        if (!me.threadRootId) continue;
        const entry = threadStatsByRoot.get(me.threadRootId) ?? {
          count: 0,
          participants: [],
          lastTs: 0,
        };
        entry.count += 1;
        if (me.originServerTs >= entry.lastTs) {
          entry.lastTs = me.originServerTs;
        }
        entry.participants = [
          me.senderId,
          ...entry.participants.filter((u) => u !== me.senderId),
        ];
        threadStatsByRoot.set(me.threadRootId, entry);
      }
      if (threadStatsByRoot.size > 0) {
        for (const me of mappedEvents) {
          const stats = threadStatsByRoot.get(me.eventId);
          if (stats) {
            me.threadReplyCount = stats.count;
            me.threadParticipants = stats.participants;
            me.threadLastReplyTs = stats.lastTs;
          }
        }
      }

      // Fetch any reply target or thread root events that predate the loaded live timeline window
      const liveEventIds = new Set(mappedEvents.map((e) => e.eventId));
      for (const me of mappedEvents) {
        if (me.replyToEventId && !liveEventIds.has(me.replyToEventId)) {
          this.fetchMissingReplyTarget(roomId, me.replyToEventId);
        }
        if (me.threadRootId && !liveEventIds.has(me.threadRootId)) {
          this.fetchMissingReplyTarget(roomId, me.threadRootId);
        }
      }

      // Surface any active room beacon whose beacon_info state predates the current live timeline window
      for (const beacon of room.currentState.beacons.values()) {
        if (!beacon.isLive || renderedBeaconInfoIds.has(beacon.beaconInfoId)) continue;
        const latest = beacon.latestLocationState;
        const desc = beacon.beaconInfo?.description || 'Live Location';
        const parsedLoc = latest?.uri ? parseGeoUri(latest.uri, desc) : null;
        if (!parsedLoc) continue;
        const startTs = beacon.beaconInfo?.timestamp ?? Date.now();
        const timeoutMs = beacon.beaconInfo?.timeout ?? 900_000;
        mappedEvents.push({
          eventId: beacon.beaconInfoId as EventId,
          roomId,
          senderId: beacon.beaconInfoOwner as UserId,
          originServerTs: latest?.timestamp ?? startTs,
          type: 'm.room.message',
          content: {
            msgtype: 'm.location',
            body: desc,
            location: {
              ...parsedLoc,
              isLive: true,
              ended: false,
              beaconInfoEventId: beacon.beaconInfoId as EventId,
              expiresAt: startTs + timeoutMs,
              lastUpdatedTs: latest?.timestamp ?? startTs,
            },
          },
          reactions: [],
        });
      }

      timelines[roomId] = mappedEvents;

      // Only knock / knock_restricted rooms can hold pending knocks
      const joinRule = room.getJoinRule();
      const knockRequests =
        joinRule === 'knock' || joinRule === 'knock_restricted'
          ? readKnockRequests(room, myUserId)
          : [];
      // `m.room.tombstone` means an upgrade replaced this room; it is kept only as a signpost
      const tombstoneEv = room.currentState.getStateEvents('m.room.tombstone', '');
      const tombstoneContent = tombstoneEv?.getContent() as { replacement_room?: unknown; body?: unknown } | undefined;
      const replacementRoomId =
        typeof tombstoneContent?.replacement_room === 'string'
          ? (tombstoneContent.replacement_room as RoomId)
          : undefined;

      rooms.push({
        roomId,
        canonicalAlias: room.getCanonicalAlias() ?? undefined,
        name: room.name || room.getCanonicalAlias() || roomId,
        roomKind,
        avatarColor: hashColorIndex(roomId),
        avatarMxcUrl: roomAvatarMxcUrl,
        encrypted: client.isRoomEncrypted(roomId),
        encryptionVerified: this.cryptoReady && client.isRoomEncrypted(roomId),
        description,
        memberIds,
        unreadCount,
        mentionCount,
        markedUnread,
        muted,
        pinnedOrder: favTag ? (typeof favTag.order === 'number' ? favTag.order : 0.5) : null,
        archived: Boolean(lowPrioTag),
        pinnedEventIds,
        spaceIds: parentSpacesByChild.get(roomId),
        typingUserIds,
        bridgeInfo: roomBridgeInfo,
        contactNote: this.notes[roomId],
        draft: this.drafts[roomId],
        readOnly: !canSend || Boolean(replacementRoomId),
        knockRequests: knockRequests.length > 0 ? knockRequests : undefined,
        tombstone: replacementRoomId
          ? {
              replacementRoomId,
              body:
                typeof tombstoneContent?.body === 'string' && tombstoneContent.body.trim()
                  ? tombstoneContent.body.trim()
                  : 'This room has been upgraded',
              // The spec says to route through the tombstone sender's server; the room's own server helps too
              viaServers: Array.from(
                new Set(
                  [serverNameOf(tombstoneEv?.getSender()), serverNameOf(replacementRoomId)].filter(
                    (s): s is string => Boolean(s),
                  ),
                ),
              ),
            }
          : undefined,
        roomVersion: room.getVersion(),
        canUpgrade:
          !replacementRoomId && room.currentState.maySendStateEvent('m.room.tombstone', myUserId),
      });
    }

    // Preserve optimistically saved packs until `/sync` echoes the exact updated state event
    for (const optPack of this.optimisticPacks) {
      const syncedIdx = imagePacks.findIndex(
        (p) => p.roomId === optPack.roomId && p.stateKey === optPack.stateKey
      );
      if (syncedIdx < 0) {
        imagePacks.unshift(optPack);
      } else if (
        optPack.pack.avatarMxcUrl &&
        imagePacks[syncedIdx].pack.avatarMxcUrl !== optPack.pack.avatarMxcUrl
      ) {
        imagePacks[syncedIdx] = optPack;
      }
    }

    this.snapshot = {
      currentUserId: myUserId,
      homeserverUrl: this.session.baseUrl,
      syncState: this.syncState,
      syncError: this.syncError,
      cryptoReady: this.cryptoReady,
      security: this.security,
      activeVerification: this.activeVerification,
      users,
      rooms,
      invites,
      spaces,
      timelines,
      resolvedEvents: Object.fromEntries(this.fetchedReplyEvents),
      imagePacks,
      enabledPackRooms: this.readEnabledPackRooms(),
    };
    this.notify();
    // New faces in the snapshot get their cross-signing trust resolved just after publishing
    this.scheduleTrustRefresh();
  }

  private buildRelatesToPayload(opts: {
    roomId: RoomId;
    replyToEventId?: EventId;
    threadRootId?: EventId;
  }): Record<string, unknown> | undefined {
    const { roomId, replyToEventId, threadRootId } = opts;
    if (threadRootId) {
      const explicitNonRootReply =
        replyToEventId && replyToEventId !== threadRootId ? replyToEventId : undefined;
      if (explicitNonRootReply) {
        return {
          rel_type: 'm.thread',
          event_id: threadRootId,
          is_falling_back: false,
          'm.in_reply_to': { event_id: explicitNonRootReply },
        };
      }
      // MSC3440: point fallback m.in_reply_to at the latest event in the thread (or root)
      const roomTimeline = this.snapshot.timelines[roomId] ?? [];
      let latestInThread: EventId = threadRootId;
      for (let i = roomTimeline.length - 1; i >= 0; i -= 1) {
        if (roomTimeline[i].threadRootId === threadRootId) {
          latestInThread = roomTimeline[i].eventId;
          break;
        }
      }
      return {
        rel_type: 'm.thread',
        event_id: threadRootId,
        is_falling_back: true,
        'm.in_reply_to': { event_id: latestInThread },
      };
    }
    if (replyToEventId) {
      return {
        'm.in_reply_to': {
          event_id: replyToEventId,
        },
      };
    }
    return undefined;
  }

  async sendMessage(input: SendMessageInput): Promise<MatrixTimelineEvent> {
    if (!this.client) throw new Error('Matrix client is not connected.');

    const payload: Record<string, unknown> = {
      msgtype: input.content.msgtype,
      body: input.content.body,
    };

    if (input.content.format === 'org.matrix.custom.html' && input.content.formattedBody) {
      payload.format = 'org.matrix.custom.html';
      payload.formatted_body = input.content.formattedBody;
    }

    if (
      (input.content.mentionedUserIds && input.content.mentionedUserIds.length > 0) ||
      input.content.mentionRoom
    ) {
      const mentionsPayload: Record<string, unknown> = {};
      if (input.content.mentionedUserIds && input.content.mentionedUserIds.length > 0) {
        mentionsPayload.user_ids = input.content.mentionedUserIds;
      }
      if (input.content.mentionRoom) {
        mentionsPayload.room = true;
      }
      payload['m.mentions'] = mentionsPayload;
    }

    if (input.content.checklist) {
      payload.checklist = input.content.checklist;
    }

    if (input.content.msgtype === 'org.neogram.contact' && input.content.contact) {
      payload.contact = input.content.contact;
      payload.vcard = input.content.contact.vcard ?? buildVCardString(input.content.contact);
    }

    if (input.forwardedFrom) {
      payload['org.neogram.forwarded_from'] = input.forwardedFrom;
    }

    if (input.content.msgtype === 'm.location' && input.content.location) {
      const loc = input.content.location;
      payload.geo_uri = loc.geoUri;
      payload['org.matrix.msc3488.location'] = {
        uri: loc.geoUri,
        ...(loc.description ? { description: loc.description } : {}),
      };
      payload['org.matrix.msc3488.asset'] = { type: 'm.self' };
      payload['org.matrix.msc3488.ts'] = Date.now();
      payload['org.matrix.msc1767.text'] = loc.description
        ? `${loc.description} (${loc.geoUri})`
        : `Location ${loc.geoUri}`;
    }

    const relatesTo = this.buildRelatesToPayload({
      roomId: input.roomId,
      replyToEventId: input.replyToEventId,
      threadRootId: input.threadRootId,
    });
    if (relatesTo) {
      payload['m.relates_to'] = relatesTo;
      if (input.replyQuote) {
        payload['org.neogram.reply_quote'] = input.replyQuote;
      }
    }

    const res = await this.client.sendEvent(
      input.roomId,
      'm.room.message' as never,
      payload as never
    );

    delete this.drafts[input.roomId];
    this.scheduleRebuild();

    return {
      eventId: res.event_id as EventId,
      roomId: input.roomId,
      senderId: this.session.userId,
      originServerTs: Date.now(),
      type: 'm.room.message',
      content: input.content,
      replyToEventId: input.replyToEventId ?? input.threadRootId,
      threadRootId: input.threadRootId,
      replyQuote: input.replyQuote,
      forwardedFrom: input.forwardedFrom,
      reactions: [],
      status: 'sent',
    };
  }

  async sendSticker(input: SendStickerInput): Promise<MatrixTimelineEvent> {
    if (!this.client) throw new Error('Matrix client is not connected.');

    const isEncrypted = this.client.isRoomEncrypted(input.roomId);
    let mxcUri =
      input.sticker.mxcUrl ||
      (input.sticker.url.startsWith('mxc://') ? input.sticker.url : undefined);
    let encryptedFile: MatrixEncryptedFile | undefined;
    const stickerInfo: Record<string, unknown> = { ...input.sticker.info };

    if (isEncrypted) {
      // Matrix E2EE spec v2: encrypt sticker payload (and optional thumbnail) before upload
      let plaintextBuf: ArrayBuffer | null = null;
      let resolvedMime = input.sticker.info.mimetype || 'image/webp';

      if (input.sticker.encryptedFile?.url) {
        const dl = await downloadMatrixMediaBytes({
          baseUrl: this.session.baseUrl,
          accessToken: this.session.accessToken,
          mxcUrl: input.sticker.encryptedFile.url,
          encryptedFile: input.sticker.encryptedFile,
          mimeType: resolvedMime,
        });
        plaintextBuf = dl.bytes;
        resolvedMime = dl.mimeType;
      } else if (mxcUri) {
        const dl = await downloadMatrixMediaBytes({
          baseUrl: this.session.baseUrl,
          accessToken: this.session.accessToken,
          mxcUrl: mxcUri,
          mimeType: resolvedMime,
        });
        plaintextBuf = dl.bytes;
        resolvedMime = dl.mimeType;
      } else if (
        input.sticker.url.startsWith('data:') ||
        input.sticker.url.startsWith('blob:') ||
        input.sticker.url.startsWith('https://')
      ) {
        const fetched = await fetch(input.sticker.url);
        const blob = await fetched.blob();
        plaintextBuf = await blob.arrayBuffer();
        resolvedMime = input.sticker.info.mimetype || blob.type || resolvedMime;
      }

      if (plaintextBuf) {
        const { ciphertext, encryptedFile: encMeta } = await encryptMatrixAttachment(plaintextBuf);
        const encMxcUri = await uploadMatrixMedia({
          baseUrl: this.session.baseUrl,
          accessToken: this.session.accessToken,
          blob: ciphertext,
          filename: `${input.sticker.shortcode || 'sticker'}.${stickerExtFromMime(resolvedMime)}`,
          contentType: 'application/octet-stream',
        });
        mxcUri = encMxcUri;
        encryptedFile = { ...encMeta, url: encMxcUri };
        stickerInfo.mimetype = resolvedMime;
        stickerInfo.size = plaintextBuf.byteLength;

        // Encrypt static thumbnail too if present so no unencrypted mxc:// leaks in E2EE rooms
        if (
          typeof input.sticker.info.thumbnail_url === 'string' &&
          input.sticker.info.thumbnail_url.startsWith('mxc://')
        ) {
          try {
            const thumbDl = await downloadMatrixMediaBytes({
              baseUrl: this.session.baseUrl,
              accessToken: this.session.accessToken,
              mxcUrl: input.sticker.info.thumbnail_url,
              mimeType: input.sticker.info.thumbnail_info?.mimetype,
            });
            const { ciphertext: thumbCipher, encryptedFile: thumbEnc } =
              await encryptMatrixAttachment(thumbDl.bytes);
            const thumbEncMxc = await uploadMatrixMedia({
              baseUrl: this.session.baseUrl,
              accessToken: this.session.accessToken,
              blob: thumbCipher,
              filename: 'thumbnail.webp',
              contentType: 'application/octet-stream',
            });
            delete stickerInfo.thumbnail_url;
            stickerInfo.thumbnail_file = { ...thumbEnc, url: thumbEncMxc };
          } catch {
            delete stickerInfo.thumbnail_url;
            delete stickerInfo.thumbnail_info;
          }
        }
      }
    } else if (input.sticker.encryptedFile?.url) {
      // Forwarding an encrypted sticker into an unencrypted room: decrypt & upload plaintext
      const dl = await downloadMatrixMediaBytes({
        baseUrl: this.session.baseUrl,
        accessToken: this.session.accessToken,
        mxcUrl: input.sticker.encryptedFile.url,
        encryptedFile: input.sticker.encryptedFile,
        mimeType: input.sticker.info.mimetype,
      });
      mxcUri = await uploadMatrixMedia({
        baseUrl: this.session.baseUrl,
        accessToken: this.session.accessToken,
        blob: new Blob([dl.bytes], { type: dl.mimeType }),
        filename: `${input.sticker.shortcode || 'sticker'}.${stickerExtFromMime(dl.mimeType)}`,
        contentType: dl.mimeType,
      });
      stickerInfo.mimetype = dl.mimeType;
      stickerInfo.size = dl.bytes.byteLength;
    } else if (
      !mxcUri &&
      (input.sticker.url.startsWith('data:') || input.sticker.url.startsWith('blob:'))
    ) {
      // If a sticker only has an inline data:/blob: URL, upload it to the homeserver first
      const fetched = await fetch(input.sticker.url);
      const blob = await fetched.blob();
      const mimeType = input.sticker.info.mimetype || blob.type || 'image/webp';
      mxcUri = await uploadMatrixMedia({
        baseUrl: this.session.baseUrl,
        accessToken: this.session.accessToken,
        blob,
        filename: `${input.sticker.shortcode || 'sticker'}.${stickerExtFromMime(mimeType)}`,
        contentType: mimeType,
      });
    }

    const payload: Record<string, unknown> = {
      body: input.sticker.body,
      info: stickerInfo,
    };
    if (encryptedFile) {
      payload.file = encryptedFile;
    } else {
      payload.url = mxcUri ?? input.sticker.url;
    }

    if (input.forwardedFrom) {
      payload['org.neogram.forwarded_from'] = input.forwardedFrom;
    }

    const relatesTo = this.buildRelatesToPayload({
      roomId: input.roomId,
      replyToEventId: input.replyToEventId,
      threadRootId: input.threadRootId,
    });
    if (relatesTo) {
      payload['m.relates_to'] = relatesTo;
      if (input.replyQuote) {
        payload['org.neogram.reply_quote'] = input.replyQuote;
      }
    }

    const res = await this.client.sendEvent(input.roomId, 'm.sticker' as never, payload as never);
    this.scheduleRebuild();

    return {
      eventId: res.event_id as EventId,
      roomId: input.roomId,
      senderId: this.session.userId,
      originServerTs: Date.now(),
      type: 'm.sticker',
      content: { msgtype: 'm.text', body: input.sticker.body },
      sticker: {
        ...input.sticker,
        url: encryptedFile ? '' : input.sticker.url,
        mxcUrl: mxcUri ?? input.sticker.mxcUrl,
        encryptedFile,
      },
      replyToEventId: input.replyToEventId ?? input.threadRootId,
      threadRootId: input.threadRootId,
      forwardedFrom: input.forwardedFrom,
      reactions: [],
      status: 'sent',
    };
  }

  async sendAttachment(input: SendAttachmentInput): Promise<MatrixTimelineEvent> {
    if (!this.client) throw new Error('Matrix client is not connected.');

    const isEncrypted = this.client.isRoomEncrypted(input.roomId);
    const mimeType = input.mimeType || input.file.type || 'application/octet-stream';
    const msgtype =
      input.kind === 'image'
        ? 'm.image'
        : input.kind === 'video'
        ? 'm.video'
        : input.kind === 'audio'
        ? 'm.audio'
        : 'm.file';

    let mxcUri: string;
    let encryptedFile: MatrixEncryptedFile | undefined;

    if (isEncrypted) {
      const plaintextBuf = await input.file.arrayBuffer();
      const { ciphertext, encryptedFile: encMeta } = await encryptMatrixAttachment(plaintextBuf);
      mxcUri = await uploadMatrixMedia({
        baseUrl: this.session.baseUrl,
        accessToken: this.session.accessToken,
        blob: ciphertext,
        filename: 'attachment.bin',
        contentType: 'application/octet-stream',
      });
      encryptedFile = { ...encMeta, url: mxcUri };
    } else {
      mxcUri = await uploadMatrixMedia({
        baseUrl: this.session.baseUrl,
        accessToken: this.session.accessToken,
        blob: input.file,
        filename: input.filename,
        contentType: mimeType,
      });
    }

    const info: Record<string, unknown> = {
      mimetype: mimeType,
      size: input.file.size,
    };
    if (input.kind === 'image' || input.kind === 'video') {
      if (input.width) info.w = input.width;
      if (input.height) info.h = input.height;
    }
    if ((input.kind === 'audio' || input.kind === 'video') && input.durationSec) {
      info.duration = Math.round(input.durationSec * 1000);
    }

    // Upload poster thumbnail for m.video so Element & Neogram display a crisp preview immediately
    let thumbMxcUri: string | undefined;
    let thumbEncryptedFile: MatrixEncryptedFile | undefined;
    if (input.kind === 'video' && input.thumbnailBlob) {
      const thumbMime = input.thumbnailMimeType || input.thumbnailBlob.type || 'image/jpeg';
      if (isEncrypted) {
        const thumbBuf = await input.thumbnailBlob.arrayBuffer();
        const { ciphertext, encryptedFile: encThumb } = await encryptMatrixAttachment(thumbBuf);
        thumbMxcUri = await uploadMatrixMedia({
          baseUrl: this.session.baseUrl,
          accessToken: this.session.accessToken,
          blob: ciphertext,
          filename: 'thumbnail.bin',
          contentType: 'application/octet-stream',
        });
        thumbEncryptedFile = { ...encThumb, url: thumbMxcUri };
        info.thumbnail_file = thumbEncryptedFile;
      } else {
        thumbMxcUri = await uploadMatrixMedia({
          baseUrl: this.session.baseUrl,
          accessToken: this.session.accessToken,
          blob: input.thumbnailBlob,
          filename: 'thumbnail.jpg',
          contentType: thumbMime,
        });
        info.thumbnail_url = thumbMxcUri;
      }
      info.thumbnail_info = {
        mimetype: thumbMime,
        size: input.thumbnailBlob.size,
        w: input.thumbnailWidth ?? input.width,
        h: input.thumbnailHeight ?? input.height,
      };
    }

    const roomMeta = this.snapshot.rooms.find((r) => r.roomId === input.roomId);
    const compiledCaption = input.caption
      ? compileTelegramMarkdownToMatrixHtml(
          input.caption,
          this.snapshot.users,
          roomMeta?.memberIds
        )
      : null;

    const payload: Record<string, unknown> = {
      msgtype,
      body: compiledCaption?.body || input.filename,
      filename: input.filename,
      info,
    };

    if (compiledCaption?.format && compiledCaption.formattedBody) {
      payload.format = compiledCaption.format;
      payload.formatted_body = compiledCaption.formattedBody;
    }
    if (
      (compiledCaption?.mentionedUserIds && compiledCaption.mentionedUserIds.length > 0) ||
      compiledCaption?.mentionRoom
    ) {
      const mentionsPayload: Record<string, unknown> = {};
      if (compiledCaption.mentionedUserIds && compiledCaption.mentionedUserIds.length > 0) {
        mentionsPayload.user_ids = compiledCaption.mentionedUserIds;
      }
      if (compiledCaption.mentionRoom) {
        mentionsPayload.room = true;
      }
      payload['m.mentions'] = mentionsPayload;
    }
    if (input.blurhash) {
      info['xyz.amorgan.blurhash'] = input.blurhash;
    }
    if (input.mediaGroupId) {
      payload['org.neogram.media_group_id'] = input.mediaGroupId;
    }
    if (input.forwardedFrom) {
      payload['org.neogram.forwarded_from'] = input.forwardedFrom;
    }

    if (encryptedFile) {
      payload.file = encryptedFile;
    } else {
      payload.url = mxcUri;
    }

    // Matrix MSC3245 / MSC1767 audio & voice metadata (both unstable & stable keys for Element / Element X)
    if (input.kind === 'audio') {
      const durationMs = Math.round((input.durationSec ?? 1) * 1000);
      if (input.isVoice) {
        const mscWaveform = (input.waveform ?? []).map((v) => Math.round((v / 100) * 1024));
        const audioMeta = { duration: durationMs, waveform: mscWaveform };
        payload['org.matrix.msc3245.voice'] = {};
        payload['m.voice'] = {};
        payload['org.matrix.msc1767.audio'] = audioMeta;
        payload['m.audio'] = audioMeta;
      } else if (input.durationSec) {
        const audioMeta = { duration: durationMs };
        payload['org.matrix.msc1767.audio'] = audioMeta;
        payload['m.audio'] = audioMeta;
      }
    }

    // Spoiler media interop (mautrix-telegram / Beeper / Neogram)
    if (input.spoiler && (input.kind === 'image' || input.kind === 'video')) {
      payload['fi.mau.spoiler'] = true;
      payload['org.neogram.spoiler'] = true;
    }

    // Animated GIF & circular Video Note interop (mautrix-telegram / Element / Neogram)
    if (input.kind === 'video' && input.isGif) {
      payload['fi.mau.gif'] = true;
      payload['org.neogram.gif'] = true;
      info['xyz.amorgan.gif'] = true;
    }
    if (input.kind === 'video' && input.isVideoNote) {
      payload['fi.mau.telegram.video_note'] = true;
      payload['org.neogram.video_note'] = true;
    }

    const relatesTo = this.buildRelatesToPayload({
      roomId: input.roomId,
      replyToEventId: input.replyToEventId,
      threadRootId: input.threadRootId,
    });
    if (relatesTo) {
      payload['m.relates_to'] = relatesTo;
      if (input.replyQuote) {
        payload['org.neogram.reply_quote'] = input.replyQuote;
      }
    }

    const res = await this.client.sendEvent(
      input.roomId,
      'm.room.message' as never,
      payload as never
    );
    this.scheduleRebuild();

    const effectiveGif =
      input.isGif || (input.kind === 'image' && mimeType.toLowerCase() === 'image/gif');

    return {
      eventId: res.event_id as EventId,
      roomId: input.roomId,
      senderId: this.session.userId,
      originServerTs: Date.now(),
      type: 'm.room.message',
      mediaGroupId: input.mediaGroupId,
      content: {
        msgtype,
        body: compiledCaption?.body || (input.kind === 'image' || input.kind === 'video' || input.kind === 'file' || (input.kind === 'audio' && !input.isVoice) ? '' : input.filename),
        format: compiledCaption?.format,
        formattedBody: compiledCaption?.formattedBody,
        mentionedUserIds: compiledCaption?.mentionedUserIds,
        mentionRoom: compiledCaption?.mentionRoom,
        media: {
          kind: input.kind,
          name: input.filename,
          mimeType,
          sizeBytes: input.file.size,
          width: input.width,
          height: input.height,
          durationSec: input.durationSec,
          waveform: input.waveform,
          isVoice: input.kind === 'audio' ? Boolean(input.isVoice) : undefined,
          isGif: effectiveGif || undefined,
          isVideoNote: input.kind === 'video' && input.isVideoNote ? true : undefined,
          spoiler: input.spoiler || undefined,
          artist: input.artist,
          mxcUrl: mxcUri,
          encryptedFile,
          thumbnailMxcUrl: thumbMxcUri,
          thumbnailEncryptedFile: thumbEncryptedFile,
          thumbnailMimeType: input.thumbnailMimeType,
        },
      },
      replyToEventId: input.replyToEventId,
      reactions: [],
      status: 'sent',
    };
  }

  async resolveMediaUrl(source: MediaSourceDescriptor): Promise<string | null> {
    if (source.previewUrl && !source.previewUrl.startsWith('mxc://')) {
      return source.previewUrl;
    }
    const targetMxc = source.encryptedFile?.url ?? source.mxcUrl;
    if (!targetMxc) return null;
    return downloadMatrixMedia({
      baseUrl: this.session.baseUrl,
      accessToken: this.session.accessToken,
      mxcUrl: targetMxc,
      encryptedFile: source.encryptedFile,
      mimeType: source.mimeType,
      thumbnail: source.thumbnail,
    });
  }

  async startLiveLocation(input: StartLiveLocationInput): Promise<EventId> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    const now = Date.now();
    const infoContent: Record<string, unknown> = {
      description: input.description?.trim() || 'Live Location',
      timeout: input.durationMs,
      live: true,
      'org.matrix.msc3488.ts': now,
      'org.matrix.msc3488.asset': { type: 'm.self' },
    };

    const res = await this.client.sendStateEvent(
      input.roomId,
      'org.matrix.msc3672.beacon_info' as never,
      infoContent as never,
      this.session.userId
    );
    const beaconInfoEventId = res.event_id as EventId;

    // Immediately publish the initial coordinate tick
    await this.updateLiveLocation(
      input.roomId,
      beaconInfoEventId,
      input.lat,
      input.lon,
      input.uncertaintyMeters
    );
    this.scheduleRebuild();
    return beaconInfoEventId;
  }

  async updateLiveLocation(
    roomId: RoomId,
    beaconInfoEventId: EventId,
    lat: number,
    lon: number,
    uncertaintyMeters?: number
  ): Promise<void> {
    if (!this.client) return;
    const acc = uncertaintyMeters ? `;u=${Math.round(uncertaintyMeters)}` : '';
    const uri = `geo:${lat.toFixed(6)},${lon.toFixed(6)}${acc}`;

    await this.client.sendEvent(
      roomId,
      'org.matrix.msc3672.beacon' as never,
      {
        'org.matrix.msc3488.location': { uri },
        'org.matrix.msc3488.ts': Date.now(),
        'm.relates_to': {
          rel_type: 'm.reference',
          event_id: beaconInfoEventId,
        },
      } as never
    );
    this.scheduleRebuild();
  }

  async stopLiveLocation(roomId: RoomId): Promise<void> {
    if (!this.client) return;
    const room = this.client.getRoom(roomId);
    const prevState = room?.currentState
      .getStateEvents('org.matrix.msc3672.beacon_info', this.session.userId)
      ?.getContent() as Record<string, unknown> | undefined;

    await this.client.sendStateEvent(
      roomId,
      'org.matrix.msc3672.beacon_info' as never,
      {
        description:
          typeof prevState?.description === 'string' ? prevState.description : 'Live Location',
        timeout: typeof prevState?.timeout === 'number' ? prevState.timeout : 900_000,
        live: false,
        'org.matrix.msc3488.ts':
          typeof prevState?.['org.matrix.msc3488.ts'] === 'number'
            ? prevState['org.matrix.msc3488.ts']
            : Date.now(),
        'org.matrix.msc3488.asset': { type: 'm.self' },
      } as never,
      this.session.userId
    );
    this.scheduleRebuild();
  }

  async createPoll(input: CreatePollInput): Promise<MatrixTimelineEvent> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    const question = input.question.trim();
    const cleanAnswers = input.answers.map((a) => a.trim()).filter(Boolean);
    if (!question || cleanAnswers.length < 2) {
      throw new Error('A poll needs a question and at least 2 options.');
    }

    const answerEntries = cleanAnswers.map((text, idx) => ({
      id: `ans_${Date.now().toString(36)}_${idx}`,
      'org.matrix.msc1767.text': text,
    }));
    const maxSelections = Math.min(
      cleanAnswers.length,
      Math.max(1, input.maxSelections ?? 1)
    );
    const kindKey =
      input.kind === 'undisclosed'
        ? 'org.matrix.msc3381.poll.undisclosed'
        : 'org.matrix.msc3381.poll.disclosed';

    const fallbackText = `${question}\n${cleanAnswers.map((a, i) => `${i + 1}. ${a}`).join('\n')}`;
    const payload: Record<string, unknown> = {
      'org.matrix.msc3381.poll.start': {
        question: {
          'org.matrix.msc1767.text': question,
          body: question,
          mimetype: 'text/plain',
        },
        kind: kindKey,
        max_selections: maxSelections,
        answers: answerEntries,
      },
      'org.matrix.msc1767.text': fallbackText,
    };

    const relatesTo = this.buildRelatesToPayload({
      roomId: input.roomId,
      replyToEventId: input.replyToEventId,
      threadRootId: input.threadRootId,
    });
    if (relatesTo) {
      payload['m.relates_to'] = relatesTo;
      if (input.replyQuote) {
        payload['org.neogram.reply_quote'] = input.replyQuote;
      }
    }

    const res = await this.client.sendEvent(
      input.roomId,
      'org.matrix.msc3381.poll.start' as never,
      payload as never
    );
    this.scheduleRebuild();

    return {
      eventId: res.event_id as EventId,
      roomId: input.roomId,
      senderId: this.session.userId,
      originServerTs: Date.now(),
      type: 'm.room.message',
      content: {
        msgtype: 'm.poll',
        body: question,
        poll: {
          question,
          kind: input.kind,
          maxSelections,
          answers: answerEntries.map((a) => ({
            id: a.id,
            text: a['org.matrix.msc1767.text'],
            voters: [],
          })),
          ended: false,
          totalVoters: 0,
        },
      },
      replyToEventId: input.replyToEventId,
      reactions: [],
      status: 'sent',
    };
  }

  async votePoll(roomId: RoomId, pollEventId: EventId, answerIds: string[]): Promise<void> {
    if (!this.client) return;
    await this.client.sendEvent(
      roomId,
      'org.matrix.msc3381.poll.response' as never,
      {
        'org.matrix.msc3381.poll.response': {
          answers: answerIds,
        },
        'm.relates_to': {
          rel_type: 'm.reference',
          event_id: pollEventId,
        },
      } as never
    );
    this.scheduleRebuild();
  }

  async endPoll(roomId: RoomId, pollEventId: EventId): Promise<void> {
    if (!this.client) return;
    const ev = this.snapshot.timelines[roomId]?.find((e) => e.eventId === pollEventId);
    const poll = ev?.content.poll;
    let summary = 'Ended poll';
    if (poll) {
      const sorted = [...poll.answers].sort((a, b) => b.voters.length - a.voters.length);
      const top = sorted[0];
      summary = top && top.voters.length > 0
        ? `Ended poll: "${poll.question}" — Top answer: ${top.text} (${top.voters.length} vote${top.voters.length === 1 ? '' : 's'})`
        : `Ended poll: "${poll.question}"`;
    }
    await this.client.sendEvent(
      roomId,
      'org.matrix.msc3381.poll.end' as never,
      {
        'org.matrix.msc3381.poll.end': {},
        'org.matrix.msc1767.text': summary,
        'm.relates_to': {
          rel_type: 'm.reference',
          event_id: pollEventId,
        },
      } as never
    );
    this.scheduleRebuild();
  }

  async editMessage(roomId: RoomId, eventId: EventId, newBody: string): Promise<void> {
    if (!this.client) return;
    const room = this.snapshot.rooms.find((r) => r.roomId === roomId);
    const sdkRoom = this.client.getRoom(roomId);
    const originalEv = sdkRoom?.findEventById(eventId);
    const origContent = (originalEv?.getContent() ?? {}) as Record<string, unknown>;
    const origMsgtype =
      typeof origContent.msgtype === 'string' ? origContent.msgtype : 'm.text';
    const isMediaEdit =
      origMsgtype === 'm.image' ||
      origMsgtype === 'm.video' ||
      origMsgtype === 'm.file' ||
      origMsgtype === 'm.audio';

    const trimmedBody = newBody.trim();
    const compiled = compileTelegramMarkdownToMatrixHtml(
      trimmedBody,
      this.snapshot.users,
      room?.memberIds
    );
    const origFilename =
      typeof origContent.filename === 'string' && origContent.filename
        ? origContent.filename
        : undefined;

    const newContent: Record<string, unknown> = isMediaEdit
      ? {
          ...origContent,
          msgtype: origMsgtype,
          body: compiled.body || origFilename || 'Attachment',
          ...(origFilename ? { filename: origFilename } : {}),
        }
      : {
          msgtype: origMsgtype === 'm.emote' ? 'm.emote' : 'm.text',
          body: compiled.body,
        };
    // Clear stale formatting/relations from cloned original content
    delete newContent['m.relates_to'];
    delete newContent['m.new_content'];
    delete newContent.format;
    delete newContent.formatted_body;
    delete newContent['m.mentions'];

    if (compiled.body && compiled.format && compiled.formattedBody) {
      newContent.format = compiled.format;
      newContent.formatted_body = compiled.formattedBody;
    }
    if (
      (compiled.mentionedUserIds && compiled.mentionedUserIds.length > 0) ||
      compiled.mentionRoom
    ) {
      const mentionsPayload: Record<string, unknown> = {};
      if (compiled.mentionedUserIds && compiled.mentionedUserIds.length > 0) {
        mentionsPayload.user_ids = compiled.mentionedUserIds;
      }
      if (compiled.mentionRoom) {
        mentionsPayload.room = true;
      }
      newContent['m.mentions'] = mentionsPayload;
    }

    const payload: Record<string, unknown> = {
      msgtype: isMediaEdit ? origMsgtype : origMsgtype === 'm.emote' ? 'm.emote' : 'm.text',
      body: `* ${compiled.body || origFilename || ''}`,
      'm.new_content': newContent,
      'm.relates_to': {
        rel_type: 'm.replace',
        event_id: eventId,
      },
    };
    if (compiled.body && compiled.format && compiled.formattedBody) {
      payload.format = compiled.format;
      payload.formatted_body = `* ${compiled.formattedBody}`;
    }

    await this.client.sendEvent(roomId, 'm.room.message' as never, payload as never);
    this.scheduleRebuild();
  }

  async redactMessage(roomId: RoomId, eventId: EventId): Promise<void> {
    if (!this.client) return;
    await this.client.redactEvent(roomId, eventId);
    this.scheduleRebuild();
  }

  async toggleReaction(roomId: RoomId, eventId: EventId, emoji: string): Promise<void> {
    if (!this.client) return;
    const room = this.client.getRoom(roomId);
    const existing = room?.getLiveTimeline().getEvents().find((ev) => {
      if (ev.isRedacted() || ev.getType() !== 'm.reaction') return false;
      if (ev.getSender() !== this.session.userId) return false;
      const rel = ev.getContent()?.['m.relates_to'] as
        | { rel_type?: string; event_id?: string; key?: string }
        | undefined;
      return rel?.rel_type === 'm.annotation' && rel.event_id === eventId && rel.key === emoji;
    });

    if (existing?.getId()) {
      await this.client.redactEvent(roomId, existing.getId()!);
    } else {
      await this.client.sendEvent(
        roomId,
        'm.reaction' as never,
        {
          'm.relates_to': {
            rel_type: 'm.annotation',
            event_id: eventId,
            key: emoji,
          },
        } as never
      );
    }
    this.scheduleRebuild();
  }

  async toggleChecklistItem(roomId: RoomId, eventId: EventId, itemId: string): Promise<void> {
    if (!this.client) return;
    const ev = this.snapshot.timelines[roomId]?.find((e) => e.eventId === eventId);
    if (!ev?.content.checklist) return;

    const updatedChecklist = {
      ...ev.content.checklist,
      items: ev.content.checklist.items.map((item) =>
        item.id === itemId
          ? { ...item, checked: !item.checked, checkedBy: !item.checked ? this.session.userId : undefined }
          : item
      ),
    };

    await this.client.sendEvent(
      roomId,
      'm.room.message' as never,
      {
        msgtype: 'org.neogram.checklist',
        body: `* ${updatedChecklist.title}`,
        'm.new_content': {
          msgtype: 'org.neogram.checklist',
          body: updatedChecklist.title,
          checklist: updatedChecklist,
        },
        'm.relates_to': {
          rel_type: 'm.replace',
          event_id: eventId,
        },
      } as never
    );
    this.scheduleRebuild();
  }

  async togglePinEvent(roomId: RoomId, eventId: EventId): Promise<boolean> {
    if (!this.client) return false;
    const room = this.client.getRoom(roomId);
    const current = (room?.currentState.getStateEvents('m.room.pinned_events', '')?.getContent()?.pinned ??
      []) as EventId[];
    const exists = current.includes(eventId);
    const next = exists ? current.filter((id) => id !== eventId) : [...current, eventId];

    await this.client.sendStateEvent(
      roomId,
      'm.room.pinned_events' as never,
      { pinned: next } as never,
      ''
    );
    this.scheduleRebuild();
    return !exists;
  }

  async toggleImagePackEnabled(packRoomId: RoomId, stateKey: string): Promise<boolean> {
    if (!this.client) return false;
    const current = this.readEnabledPackRooms();
    const nextRooms = { ...current.rooms };
    const forRoom = { ...(nextRooms[packRoomId] ?? {}) };
    let enabled = false;

    if (forRoom[stateKey]) {
      delete forRoom[stateKey];
      if (Object.keys(forRoom).length === 0) delete nextRooms[packRoomId];
      else nextRooms[packRoomId] = forRoom;
      enabled = false;
    } else {
      forRoom[stateKey] = {};
      nextRooms[packRoomId] = forRoom;
      enabled = true;
    }

    await this.client.setAccountDataRaw('m.image_pack.rooms' as never, { rooms: nextRooms } as never);
    await this.client
      .setAccountDataRaw('im.ponies.emote_rooms' as never, { rooms: nextRooms } as never)
      .catch(() => {});
    this.scheduleRebuild();
    return enabled;
  }

  private async ensureStickerPackRoom(): Promise<RoomId> {
    if (!this.client || !this.sdkModule) {
      throw new Error('Matrix client is not connected.');
    }

    const saved = this.client
      .getAccountData('org.neogram.sticker_pack_room' as never)
      ?.getContent() as { room_id?: string } | undefined;
    if (saved?.room_id) {
      const existing = this.client.getRoom(saved.room_id);
      if (existing && existing.getMyMembership() === 'join') {
        return saved.room_id as RoomId;
      }
    }

    // Also check if an existing private sticker pack vault room is already joined
    const found = this.client.getRooms().find((r) => {
      if (r.getMyMembership() !== 'join') return false;
      const createEv = r.currentState.getStateEvents('m.room.create', '');
      return createEv?.getContent()?.type === 'org.neogram.sticker_packs';
    });
    if (found) {
      await this.client.setAccountDataRaw(
        'org.neogram.sticker_pack_room' as never,
        { room_id: found.roomId } as never
      );
      return found.roomId as RoomId;
    }

    // Lazily create a single private unencrypted MSC2545 room to sync all imported packs across devices
    const created = await this.client.createRoom({
      name: 'My Sticker Packs',
      topic: 'Synced Matrix v1.19 / MSC2545 sticker packs imported via Neogram',
      preset: this.sdkModule.Preset.PrivateChat,
      visibility: this.sdkModule.Visibility.Private,
      creation_content: {
        type: 'org.neogram.sticker_packs',
      },
    });
    const roomId = created.room_id as RoomId;
    await this.client.setAccountDataRaw(
      'org.neogram.sticker_pack_room' as never,
      { room_id: roomId } as never
    );
    return roomId;
  }

  async saveImagePack(input: SaveImagePackInput): Promise<MatrixImagePack> {
    if (!this.client) throw new Error('Matrix client is not connected.');

    input.onProgress?.(0, input.items.length, 'Preparing Matrix sticker pack room…');
    const packRoomId = await this.ensureStickerPackRoom();

    const uploadedItems: (MatrixImagePackItem | null)[] = new Array(input.items.length).fill(null);
    let done = 0;
    let cursor = 0;
    const total = input.items.length;
    const CONCURRENCY = 3;

    const uploadWorker = async () => {
      while (cursor < total) {
        const idx = cursor++;
        const it = input.items[idx];
        const mimeType = it.mimeType || 'image/webp';
        const ext = stickerExtFromMime(mimeType);

        const mxcUri = await uploadMatrixMedia({
          baseUrl: this.session.baseUrl,
          accessToken: this.session.accessToken,
          blob: it.blob,
          filename: `${it.shortcode}.${ext}`,
          contentType: mimeType,
        });

        let thumbnailUrl: string | undefined;
        let thumbnailInfo: MatrixImagePackItem['info']['thumbnail_info'] | undefined;
        if (it.thumbnailBlob && it.thumbnailMimeType) {
          try {
            const thumbExt = stickerExtFromMime(it.thumbnailMimeType);
            thumbnailUrl = await uploadMatrixMedia({
              baseUrl: this.session.baseUrl,
              accessToken: this.session.accessToken,
              blob: it.thumbnailBlob,
              filename: `${it.shortcode}_thumb.${thumbExt}`,
              contentType: it.thumbnailMimeType,
            });
            thumbnailInfo = {
              w: it.thumbnailWidth || 128,
              h: it.thumbnailHeight || 128,
              mimetype: it.thumbnailMimeType,
              size: it.thumbnailBlob.size,
            };
          } catch {
            // Optional fallback thumbnail failure should never block animated sticker upload
          }
        }

        uploadedItems[idx] = {
          shortcode: it.shortcode,
          body: it.body,
          url: '',
          mxcUrl: mxcUri,
          info: {
            w: it.width || 512,
            h: it.height || 512,
            mimetype: mimeType,
            size: it.blob.size,
            ...(it.isAnimated ? { is_animated: true } : {}),
            ...(thumbnailUrl ? { thumbnail_url: thumbnailUrl } : {}),
            ...(thumbnailInfo ? { thumbnail_info: thumbnailInfo } : {}),
          },
          usage: ['sticker'],
          keywords: it.keywords ?? [it.shortcode],
        };
        done += 1;
        input.onProgress?.(done, total, `Uploading to Matrix (${done} / ${total})…`);
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, Math.max(1, total)) }, () => uploadWorker())
    );

    const images: Record<string, MatrixImagePackItem> = {};
    const rawImages: Record<string, Record<string, unknown>> = {};
    for (const item of uploadedItems) {
      if (!item || !item.mxcUrl) continue;
      images[item.shortcode] = item;
      const emojiTags = extractEmojisFromText(
        [item.body ?? '', ...(item.keywords ?? [])].join(' ')
      );
      rawImages[item.shortcode] = {
        url: item.mxcUrl,
        body: item.body,
        info: item.info,
        usage: ['sticker'],
        ...(emojiTags.length > 0 ? { 'org.neogram.emojis': emojiTags } : {}),
      };
    }

    const firstMxc = Object.values(images)[0]?.mxcUrl;
    const stateContent = {
      pack: {
        display_name: input.displayName,
        avatar_url: firstMxc,
        usage: ['sticker'],
        attribution: input.attribution || 'Imported via Neogram',
      },
      images: rawImages,
    };

    input.onProgress?.(total, total, 'Syncing pack to Matrix account…');
    // Publish Matrix v1.19 stable `m.room.image_pack` + legacy `im.ponies.room_emotes` for Cinny/FluffyChat/Nheko
    await this.client.sendStateEvent(
      packRoomId,
      'm.room.image_pack' as never,
      stateContent as never,
      input.stateKey
    );
    await this.client
      .sendStateEvent(
        packRoomId,
        'im.ponies.room_emotes' as never,
        stateContent as never,
        input.stateKey
      )
      .catch(() => {});

    // Register in both `m.image_pack.rooms` and `im.ponies.emote_rooms` account data
    const current = this.readEnabledPackRooms();
    const nextRooms = {
      ...current.rooms,
      [packRoomId]: {
        ...(current.rooms[packRoomId] ?? {}),
        [input.stateKey]: {},
      },
    };
    await this.client.setAccountDataRaw('m.image_pack.rooms' as never, { rooms: nextRooms } as never);
    await this.client
      .setAccountDataRaw('im.ponies.emote_rooms' as never, { rooms: nextRooms } as never)
      .catch(() => {});

    const builtPack: MatrixImagePack = {
      roomId: packRoomId,
      stateKey: input.stateKey,
      eventType: 'm.room.image_pack',
      pack: {
        display_name: input.displayName,
        avatarMxcUrl: firstMxc,
        usage: ['sticker'],
        attribution: input.attribution || 'Imported via Neogram',
      },
      images,
    };

    // Optimistically reflect in snapshot immediately before sync echo arrives
    this.optimisticPacks = [
      builtPack,
      ...this.optimisticPacks.filter(
        (p) => !(p.roomId === packRoomId && p.stateKey === input.stateKey)
      ),
    ];
    const existingIdx = this.snapshot.imagePacks.findIndex(
      (p) => p.roomId === packRoomId && p.stateKey === input.stateKey
    );
    this.snapshot = {
      ...this.snapshot,
      imagePacks:
        existingIdx >= 0
          ? this.snapshot.imagePacks.map((p, idx) => (idx === existingIdx ? builtPack : p))
          : [builtPack, ...this.snapshot.imagePacks],
      enabledPackRooms: { rooms: nextRooms },
    };
    this.notify();
    this.scheduleRebuild();
    return builtPack;
  }

  async markRoomAsRead(roomId: RoomId): Promise<void> {
    if (!this.client) return;
    const room = this.client.getRoom(roomId);
    const events = room?.getLiveTimeline().getEvents();
    const last = events && events.length > 0 ? events[events.length - 1] : null;
    if (last) {
      await this.client.sendReadReceipt(last).catch(() => {});
    }
    // Clear MSC2867 explicit `m.marked_unread` flag if set
    const curRoom = this.snapshot.rooms.find((r) => r.roomId === roomId);
    if (curRoom?.markedUnread) {
      await this.client
        .setRoomAccountData(roomId, 'm.marked_unread' as never, { unread: false } as never)
        .catch(() => {});
      await this.client
        .setRoomAccountData(roomId, 'com.famedly.marked_unread' as never, { unread: false } as never)
        .catch(() => {});
      this.scheduleRebuild();
    }
  }

  async markRoomAsUnread(roomId: RoomId): Promise<void> {
    if (!this.client) return;
    await this.client
      .setRoomAccountData(roomId, 'm.marked_unread' as never, { unread: true } as never)
      .catch(() => {});
    await this.client
      .setRoomAccountData(roomId, 'com.famedly.marked_unread' as never, { unread: true } as never)
      .catch(() => {});
    this.scheduleRebuild();
  }

  async toggleMuteRoom(roomId: RoomId): Promise<void> {
    if (!this.client) return;
    const room = this.snapshot.rooms.find((r) => r.roomId === roomId);
    await this.client.setRoomMutePushRule('global', roomId, !(room?.muted ?? false));
    this.scheduleRebuild();
  }

  async togglePinRoom(roomId: RoomId): Promise<void> {
    if (!this.client) return;
    const room = this.snapshot.rooms.find((r) => r.roomId === roomId);
    if (room?.pinnedOrder !== null && room?.pinnedOrder !== undefined) {
      await this.client.deleteRoomTag(roomId, 'm.favourite');
    } else {
      await this.client.setRoomTag(roomId, 'm.favourite', { order: 0.5 });
    }
    this.scheduleRebuild();
  }

  async toggleArchiveRoom(roomId: RoomId): Promise<void> {
    if (!this.client) return;
    const room = this.snapshot.rooms.find((r) => r.roomId === roomId);
    if (room?.archived) {
      await this.client.deleteRoomTag(roomId, 'm.lowpriority');
    } else {
      await this.client.setRoomTag(roomId, 'm.lowpriority', { order: 0.5 });
    }
    this.scheduleRebuild();
  }

  setRoomDraft(roomId: RoomId, draft: string): void {
    this.drafts[roomId] = draft;
    // The draft changes on every keystroke, so patch this one room instead of rebuilding every
    // timeline; the next full rebuild reads the same value back from `this.drafts`.
    const idx = this.snapshot.rooms.findIndex((r) => r.roomId === roomId);
    if (idx < 0 || this.snapshot.rooms[idx].draft === draft) return;
    const rooms = this.snapshot.rooms.slice();
    rooms[idx] = { ...rooms[idx], draft };
    this.snapshot = { ...this.snapshot, rooms };
    this.notify();
  }

  setContactNote(roomId: RoomId, note: string): void {
    this.notes[roomId] = note;
    saveNotes(this.notes);
    this.scheduleRebuild();
  }

  async createRoom(input: CreateRoomInput): Promise<MatrixRoom> {
    if (!this.client || !this.sdkModule) {
      throw new Error('Matrix client is not connected.');
    }

    const initial_state = input.encrypted
      ? [
          {
            type: 'm.room.encryption',
            state_key: '',
            content: { algorithm: 'm.megolm.v1.aes-sha2' },
          },
        ]
      : [];

    // Nobody can be invited to a chat with themselves; that room is Saved Messages instead
    const isSelfChat = input.roomKind === 'dm' && input.handleOrAlias === this.session.userId;
    const invite =
      input.roomKind === 'dm' && input.handleOrAlias?.startsWith('@') && !isSelfChat
        ? [input.handleOrAlias]
        : undefined;

    const created = await this.client.createRoom({
      name: input.name,
      is_direct: input.roomKind === 'dm',
      preset:
        input.roomKind === 'dm'
          ? this.sdkModule.Preset.TrustedPrivateChat
          : this.sdkModule.Preset.PrivateChat,
      visibility: this.sdkModule.Visibility.Private,
      invite,
      initial_state,
    });

    this.scheduleRebuild();
    return {
      roomId: created.room_id as RoomId,
      name: input.name,
      roomKind: isSelfChat ? 'saved' : input.roomKind,
      avatarColor: hashColorIndex(created.room_id),
      encrypted: input.encrypted,
      encryptionVerified: input.encrypted && this.cryptoReady,
      description: input.name,
      memberIds: [this.session.userId],
      unreadCount: 0,
      mentionCount: 0,
      muted: false,
      pinnedOrder: null,
      archived: false,
      pinnedEventIds: [],
      typingUserIds: [],
    };
  }

  async acceptInvite(roomId: RoomId): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    await this.client.joinRoom(roomId);
    this.scheduleRebuild();
  }

  async declineInvite(roomId: RoomId): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    await this.client.leave(roomId);
    this.scheduleRebuild();
  }

  async joinRoom(roomIdOrAlias: string, viaServers?: string[]): Promise<RoomId> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    const target = roomIdOrAlias.trim();
    if (!target) throw new Error('Enter a Matrix room alias (#room:server) or room ID (!id:server).');
    const joined = await this.client.joinRoom(
      target,
      viaServers && viaServers.length > 0 ? { viaServers } : undefined,
    );
    // Publish the joined room before the caller opens it or names it in a toast. Spaces become
    // folders rather than chats, so they have to be visible before the caller picks a room too.
    this.rebuildSnapshot();
    return joined.roomId as RoomId;
  }

  async leaveRoom(roomId: RoomId): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    await this.client.leave(roomId);
    this.scheduleRebuild();
  }

  async fetchSpaceRooms(spaceId: RoomId): Promise<MatrixSpaceRoomPreview[]> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    // Walk the space's direct children only (`maxDepth` 1); nested spaces get their own folder
    const chunks: SdkHierarchyRoom[] = [];
    let fromToken: string | undefined;
    for (let page = 0; page < 5; page++) {
      const result = await this.client.getRoomHierarchy(spaceId, 50, 1, false, fromToken);
      chunks.push(...result.rooms);
      fromToken = result.next_batch;
      if (!fromToken) break;
    }
    const childEvents = new Map<string, SdkHierarchyRoom['children_state'][number]>();
    for (const child of chunks.find((r) => r.room_id === spaceId)?.children_state ?? []) {
      childEvents.set(child.state_key, child);
    }
    const joinedIds = new Set(
      this.client
        .getRooms()
        .filter((r) => r.getMyMembership() === 'join')
        .map((r) => r.roomId),
    );
    const previews: MatrixSpaceRoomPreview[] = [];
    for (const room of chunks) {
      // The root's `children_state` only lists direct children; skip the space itself and joined rooms
      const child = childEvents.get(room.room_id);
      if (!child || joinedIds.has(room.room_id)) continue;
      const content = child.content ?? {};
      previews.push({
        roomId: room.room_id as RoomId,
        name: room.name || room.canonical_alias || room.room_id,
        topic: room.topic || undefined,
        canonicalAlias: room.canonical_alias || undefined,
        avatarMxcUrl: room.avatar_url?.startsWith('mxc://') ? room.avatar_url : undefined,
        avatarColor: hashColorIndex(room.room_id),
        numJoinedMembers: room.num_joined_members,
        roomType: room.room_type || undefined,
        joinRule: room.join_rule || undefined,
        worldReadable: room.world_readable,
        via: Array.isArray(content.via) ? content.via.filter((s) => typeof s === 'string') : [],
        suggested: content.suggested === true,
        order: isValidSpaceOrder(content.order) ? content.order : undefined,
        originServerTs: child.origin_server_ts,
      });
    }
    // Prefer the live `m.space.child` ordering when we are in the space (the hierarchy copy can lag behind)
    const spaceRoom = this.client.getRoom(spaceId);
    const liveRank = new Map(
      (spaceRoom ? readSpaceChildren(this.client, spaceRoom) : []).map((c, i) => [c.roomId, i] as const),
    );
    return previews.sort((a, b) => {
      const rankA = liveRank.get(a.roomId);
      const rankB = liveRank.get(b.roomId);
      if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
      return compareSpaceChildren(
        {
          roomId: a.roomId,
          via: a.via,
          suggested: a.suggested,
          order: a.order,
          originServerTs: a.originServerTs,
          isSpace: false,
        },
        {
          roomId: b.roomId,
          via: b.via,
          suggested: b.suggested,
          order: b.order,
          originServerTs: b.originServerTs,
          isSpace: false,
        },
      );
    });
  }

  async joinSpaceRoom(spaceId: RoomId, roomId: RoomId): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    const childContent = this.client
      .getRoom(spaceId)
      ?.currentState.getStateEvents('m.space.child', roomId)?.getContent();
    const viaServers = Array.isArray(childContent?.via)
      ? childContent.via.filter((s): s is string => typeof s === 'string' && s.length > 0)
      : [];
    // `via` names servers that may still be in the room; without it a remote room can fail to join
    const joined = await this.client.joinRoom(roomId, viaServers.length > 0 ? { viaServers } : undefined);
    if (joined.isSpaceRoom()) {
      // A nested space becomes a folder of its own rather than a chat
      this.rebuildSnapshot();
    } else {
      this.scheduleRebuild();
    }
  }

  async leaveSpace(spaceId: RoomId): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    await this.client.leave(spaceId);
    this.scheduleRebuild();
  }

  async addRoomToSpace(spaceId: RoomId, roomId: RoomId): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    const spaceRoom = this.client.getRoom(spaceId);
    if (!spaceRoom || !spaceRoom.currentState.mayClientSendStateEvent('m.space.child', this.client)) {
      throw new Error('You are not allowed to add rooms to this space.');
    }
    const via = [
      ...new Set(
        [serverNameOf(this.session.userId), serverNameOf(roomId), serverNameOf(spaceId)].filter(
          (s): s is string => Boolean(s),
        ),
      ),
    ];
    await this.client.sendStateEvent(spaceId, 'm.space.child' as never, { via } as never, roomId);
    // Link back from the room so other clients can find the space (best effort: it needs state power in the room)
    const childRoom = this.client.getRoom(roomId);
    if (childRoom && childRoom.currentState.mayClientSendStateEvent('m.space.parent', this.client)) {
      const hasCanonicalParent = childRoom.currentState
        .getStateEvents('m.space.parent')
        .some((ev) => ev.getContent()?.canonical === true);
      await this.client
        .sendStateEvent(roomId, 'm.space.parent' as never, { via, canonical: !hasCanonicalParent } as never, spaceId)
        .catch(() => {});
    }
    this.scheduleRebuild();
  }

  async removeRoomFromSpace(spaceId: RoomId, roomId: RoomId): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    // Spec: clearing `via` on the child event removes the room from the space
    await this.client.sendStateEvent(spaceId, 'm.space.child' as never, {} as never, roomId);
    this.scheduleRebuild();
  }

  async createSpace(input: CreateSpaceInput): Promise<MatrixSpace> {
    if (!this.client || !this.sdkModule) throw new Error('Matrix client is not connected.');
    const created = await this.client.createRoom({
      name: input.name,
      topic: input.topic,
      preset: this.sdkModule.Preset.PrivateChat,
      visibility: this.sdkModule.Visibility.Private,
      creation_content: { type: 'm.space' },
      // Spec: space-rooms are containers rather than chats, so lock regular messages out
      power_level_content_override: { events_default: 100 },
    });
    this.scheduleRebuild();
    return {
      roomId: created.room_id as RoomId,
      name: input.name,
      avatarColor: hashColorIndex(created.room_id),
      topic: input.topic,
      parentSpaceIds: [],
      children: [],
      canEditChildren: true,
    };
  }

  async knockRoom(
    roomIdOrAlias: string,
    opts?: { reason?: string; viaServers?: string[] },
  ): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    const target = roomIdOrAlias.trim();
    if (!target) throw new Error('Enter a Matrix room alias (#room:server) or room ID (!id:server).');
    await this.client.knockRoom(target, {
      reason: opts?.reason?.trim() || undefined,
      viaServers: opts?.viaServers && opts.viaServers.length > 0 ? opts.viaServers : undefined,
    });
    // Approval or rejection arrives later as an invite or a leave; the knock itself shows up via `/sync`
    for (const delay of [150, 600]) {
      window.setTimeout(() => this.scheduleRebuild(), delay);
    }
  }

  async upgradeRoom(roomId: RoomId, newVersion: string): Promise<RoomId> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    const { replacement_room: replacementRoomId } = await this.client.upgradeRoom(roomId, newVersion);
    const newRoomId = replacementRoomId as RoomId;
    try {
      await this.relinkSpacesAfterUpgrade(roomId, newRoomId);
    } catch {
      // Losing a space link is unfortunate, but it does not undo the upgrade itself
    }
    // The replacement arrives with the next sync; wait a moment so the caller can open it
    for (let attempt = 0; attempt < 20 && !this.client.getRoom(newRoomId); attempt++) {
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
    this.rebuildSnapshot();
    return newRoomId;
  }

  /** As in Element: move the `m.space.child` link of every editable parent space to the new room */
  private async relinkSpacesAfterUpgrade(oldRoomId: RoomId, newRoomId: RoomId): Promise<void> {
    const client = this.client;
    if (!client) return;
    const domain = client.getDomain();
    for (const parent of client.getRooms()) {
      if (!parent.isSpaceRoom() || parent.getMyMembership() !== 'join') continue;
      const childEv = parent.currentState.getStateEvents('m.space.child', oldRoomId);
      const rawContent = childEv?.getContent<Record<string, unknown>>();
      // Empty `m.space.child` (missing/empty `via`) means the room was removed from the space
      const existingVia = Array.isArray(rawContent?.via)
        ? rawContent.via.filter((s): s is string => typeof s === 'string' && s.length > 0)
        : [];
      if (!childEv || existingVia.length === 0 || !parent.currentState.mayClientSendStateEvent('m.space.child', client)) {
        continue;
      }
      // Copy `order` / `suggested` across; only `via` changes to point at this user's server
      await client.sendStateEvent(
        parent.roomId,
        'm.space.child' as never,
        { ...rawContent, via: domain ? [domain] : existingVia } as never,
        newRoomId,
      );
      await client.sendStateEvent(parent.roomId, 'm.space.child' as never, {} as never, oldRoomId);
    }
  }

  async fetchRoomVersions(): Promise<{ default: string; available: RoomVersionInfo[] }> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    const capabilities = await this.client.getCapabilities();
    const versions = capabilities['m.room_versions'];
    const available = Object.entries(versions?.available ?? {})
      .map(([version, stability]) => ({ version, stable: stability === 'stable' }))
      .sort((a, b) => {
        if (a.stable !== b.stable) return a.stable ? -1 : 1;
        const na = Number(a.version);
        const nb = Number(b.version);
        const aNum = Number.isFinite(na);
        const bNum = Number.isFinite(nb);
        if (aNum && bNum) return nb - na;
        if (aNum !== bNum) return aNum ? -1 : 1;
        return b.version.localeCompare(a.version);
      });
    return { default: versions?.default ?? '', available };
  }

  async inviteUser(roomId: RoomId, userId: UserId): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    const clean = userId.trim();
    if (!clean.startsWith('@') || !clean.includes(':')) {
      throw new Error('Enter a full Matrix user ID like @alice:matrix.org');
    }
    await this.client.invite(roomId, clean);
    this.scheduleRebuild();
  }

  async kickUser(roomId: RoomId, userId: UserId, reason?: string): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    await this.client.kick(roomId, userId, reason);
    this.scheduleRebuild();
  }

  async banUser(roomId: RoomId, userId: UserId, reason?: string): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    await this.client.ban(roomId, userId, reason);
    this.scheduleRebuild();
  }

  async setRoomName(roomId: RoomId, name: string): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    await this.client.setRoomName(roomId, name.trim());
    this.scheduleRebuild();
  }

  async setRoomTopic(roomId: RoomId, topic: string): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    await this.client.setRoomTopic(roomId, topic.trim());
    this.scheduleRebuild();
  }

  async setMyProfile(input: { displayName?: string; avatarFile?: File }): Promise<void> {
    if (!this.client) throw new Error('Matrix client is not connected.');
    const myId = this.session.userId;
    const prev = this.profileCache.get(myId) ?? {};
    let nextDisplayName = prev.displayName;
    let nextAvatarMxcUrl = prev.avatarMxcUrl;

    if (typeof input.displayName === 'string' && input.displayName.trim()) {
      const cleanName = input.displayName.trim();
      await this.client.setDisplayName(cleanName);
      nextDisplayName = cleanName;
    }

    if (input.avatarFile) {
      const mimeType = input.avatarFile.type || 'image/jpeg';
      const mxcUri = await uploadMatrixMedia({
        baseUrl: this.session.baseUrl,
        accessToken: this.session.accessToken,
        blob: input.avatarFile,
        filename: input.avatarFile.name || 'avatar.jpg',
        contentType: mimeType,
      });
      await this.client.setAvatarUrl(mxcUri);
      nextAvatarMxcUrl = mxcUri;
    }

    this.profileCache.set(myId, {
      displayName: nextDisplayName,
      avatarMxcUrl: nextAvatarMxcUrl,
    });
    this.scheduleRebuild();
  }

  async fetchUserProfile(userId: UserId): Promise<Partial<MatrixUser> | null> {
    if (!this.client) return null;
    try {
      const profile = await this.client.getProfileInfo(userId);
      const avatarMxcUrl =
        typeof profile.avatar_url === 'string' && profile.avatar_url.startsWith('mxc://')
          ? profile.avatar_url
          : undefined;
      const displayName =
        typeof profile.displayname === 'string' && profile.displayname.trim()
          ? profile.displayname.trim()
          : undefined;
      this.profileCache.set(userId, { displayName, avatarMxcUrl });
      const existing = this.snapshot.users[userId];
      const detectedBridge =
        existing?.bridged ??
        detectBridgedAccount({
          userId,
          displayName,
          currentUserId: this.session.userId,
        });
      const updatedUser: MatrixUser = {
        userId,
        displayName: displayName ?? existing?.displayName ?? userId.split(':')[0].replace(/^@/, ''),
        handle: existing?.handle ?? userId.split(':')[0],
        avatarColor: existing?.avatarColor ?? hashColorIndex(userId),
        avatarMxcUrl: avatarMxcUrl ?? existing?.avatarMxcUrl,
        bio: existing?.bio,
        presence: existing?.presence ?? 'offline',
        lastActiveAgo: existing?.lastActiveAgo,
        verified: !detectedBridge && this.isTrustedUser(userId),
        role: existing?.role,
        powerLevels: existing?.powerLevels,
        bridged: detectedBridge,
      };
      this.snapshot = {
        ...this.snapshot,
        users: {
          ...this.snapshot.users,
          [userId]: updatedUser,
        },
      };
      this.notify();
      return updatedUser;
    } catch {
      // Bridged ghost puppets or federated users may return 404 on /profile — gracefully keep existing metadata
      return null;
    }
  }

  /**
   * Fetches OpenGraph link preview metadata through the user's Matrix homeserver
   * (`/_matrix/client/v1/media/preview_url` with legacy `/_matrix/media/v3/preview_url` fallback).
   */
  async fetchUrlPreview(url: string): Promise<MessageLinkPreview | null> {
    if (!url || !/^https?:\/\//i.test(url)) return null;
    if (this.urlPreviewCache.has(url)) {
      return this.urlPreviewCache.get(url) ?? null;
    }
    const existingFlight = this.urlPreviewInFlight.get(url);
    if (existingFlight) return existingFlight;

    const req = (async (): Promise<MessageLinkPreview | null> => {
      try {
        const base = this.session.baseUrl.replace(/\/+$/, '');
        const qs = `url=${encodeURIComponent(url)}&ts=${Date.now()}`;
        const headers = { Authorization: `Bearer ${this.session.accessToken}` };

        let res = await fetch(`${base}/_matrix/client/v1/media/preview_url?${qs}`, { headers });
        if (res.status === 404) {
          res = await fetch(`${base}/_matrix/media/v3/preview_url?${qs}`, { headers });
        }
        if (!res.ok) {
          this.urlPreviewCache.set(url, null);
          return null;
        }
        const data = (await res.json()) as Record<string, unknown>;
        const title = typeof data['og:title'] === 'string' ? data['og:title'].trim() : undefined;
        const description =
          typeof data['og:description'] === 'string' ? data['og:description'].trim() : undefined;
        const siteName =
          typeof data['og:site_name'] === 'string' ? data['og:site_name'].trim() : undefined;
        const rawImg = typeof data['og:image'] === 'string' ? data['og:image'].trim() : undefined;
        const imageMxcUrl = rawImg && rawImg.startsWith('mxc://') ? rawImg : undefined;
        const imageUrl = rawImg && /^https?:\/\//i.test(rawImg) ? rawImg : undefined;
        const imageWidth =
          typeof data['og:image:width'] === 'number' ? data['og:image:width'] : undefined;
        const imageHeight =
          typeof data['og:image:height'] === 'number' ? data['og:image:height'] : undefined;

        if (!title && !description && !imageMxcUrl && !imageUrl) {
          this.urlPreviewCache.set(url, null);
          return null;
        }
        const preview: MessageLinkPreview = {
          url,
          title,
          description,
          siteName,
          imageMxcUrl,
          imageUrl,
          imageWidth,
          imageHeight,
        };
        if (this.urlPreviewCache.size > 150) this.urlPreviewCache.clear();
        this.urlPreviewCache.set(url, preview);
        return preview;
      } catch {
        this.urlPreviewCache.set(url, null);
        return null;
      } finally {
        this.urlPreviewInFlight.delete(url);
      }
    })();

    this.urlPreviewInFlight.set(url, req);
    return req;
  }

  /**
   * Resolves live Matrix room metadata (name, avatar, topic, member count) for a
   * `#alias:server` or `!roomId:server` before joining.
   */
  async fetchRoomPreview(roomIdOrAlias: string): Promise<MatrixRoomPreview | null> {
    const clean = roomIdOrAlias.trim();
    if (!clean || (!clean.startsWith('#') && !clean.startsWith('!'))) return null;

    // 1. Instant hit if already joined
    const joined = this.snapshot.rooms.find(
      (r) =>
        r.roomId === clean ||
        (r.canonicalAlias && r.canonicalAlias.toLowerCase() === clean.toLowerCase())
    );
    if (joined) {
      return {
        roomId: joined.roomId,
        canonicalAlias: joined.canonicalAlias,
        name: joined.name,
        topic: joined.description,
        avatarMxcUrl: joined.avatarMxcUrl,
        numJoinedMembers: joined.subscriberCount ?? joined.memberIds.length,
      };
    }

    const cacheKey = clean.toLowerCase();
    if (this.roomPreviewCache.has(cacheKey)) {
      return this.roomPreviewCache.get(cacheKey) ?? null;
    }
    const existingFlight = this.roomPreviewInFlight.get(cacheKey);
    if (existingFlight) return existingFlight;

    const req = (async (): Promise<MatrixRoomPreview | null> => {
      try {
        const base = this.session.baseUrl.replace(/\/+$/, '');
        const headers = { Authorization: `Bearer ${this.session.accessToken}` };

        let roomId = clean;
        const canonicalAlias: string | undefined = clean.startsWith('#') ? clean : undefined;
        let viaServers: string[] = [];

        if (clean.startsWith('#')) {
          const aliasServer = clean.slice(clean.indexOf(':') + 1);
          if (aliasServer) viaServers.push(aliasServer);
          const dirRes = await fetch(
            `${base}/_matrix/client/v3/directory/room/${encodeURIComponent(clean)}`,
            { headers }
          );
          if (dirRes.ok) {
            const dirJson = (await dirRes.json()) as { room_id?: string; servers?: string[] };
            if (typeof dirJson.room_id === 'string' && dirJson.room_id.startsWith('!')) {
              roomId = dirJson.room_id;
            }
            if (Array.isArray(dirJson.servers)) {
              viaServers = Array.from(
                new Set([
                  ...dirJson.servers.filter((s): s is string => typeof s === 'string' && s.length > 0),
                  ...viaServers,
                ])
              );
            }
          }
        } else if (clean.startsWith('!') && clean.includes(':')) {
          const idServer = clean.slice(clean.indexOf(':') + 1);
          if (idServer) viaServers.push(idServer);
        }

        const viaQs =
          viaServers.length > 0
            ? `?${viaServers.slice(0, 3).map((s) => `via=${encodeURIComponent(s)}`).join('&')}`
            : '';

        // 1. Try MSC3266 Room Summary endpoint (works for regular rooms & spaces on Synapse, Conduit, Continuwuity, Dendrite)
        const summaryTarget = roomId.startsWith('!') ? roomId : clean;
        const sumRes = await fetch(
          `${base}/_matrix/client/unstable/im.nheko.summary/rooms/${encodeURIComponent(summaryTarget)}/summary${viaQs}`,
          { headers }
        );
        if (sumRes.ok) {
          const sum = (await sumRes.json()) as Record<string, unknown>;
          const preview: MatrixRoomPreview = {
            roomId: ((typeof sum.room_id === 'string' ? sum.room_id : roomId) as RoomId),
            canonicalAlias:
              typeof sum.canonical_alias === 'string' ? sum.canonical_alias : canonicalAlias,
            name:
              (typeof sum.name === 'string' && sum.name.trim()) ||
              canonicalAlias ||
              roomId,
            topic: typeof sum.topic === 'string' ? sum.topic : undefined,
            avatarMxcUrl:
              typeof sum.avatar_url === 'string' && sum.avatar_url.startsWith('mxc://')
                ? sum.avatar_url
                : undefined,
            numJoinedMembers:
              typeof sum.num_joined_members === 'number' ? sum.num_joined_members : undefined,
            roomType: typeof sum.room_type === 'string' ? sum.room_type : undefined,
            worldReadable: Boolean(sum.world_readable),
            guestCanJoin: Boolean(sum.guest_can_join),
          };
          this.roomPreviewCache.set(cacheKey, preview);
          return preview;
        }

        if (roomId.startsWith('!')) {
          // 2. Try Matrix v1.2+ Room Hierarchy endpoint (works for Spaces & joined/world-readable rooms)
          const hierRes = await fetch(
            `${base}/_matrix/client/v1/rooms/${encodeURIComponent(roomId)}/hierarchy?limit=1`,
            { headers }
          );
          if (hierRes.ok) {
            const hierJson = (await hierRes.json()) as {
              rooms?: Array<{
                room_id?: string;
                canonical_alias?: string;
                name?: string;
                topic?: string;
                avatar_url?: string;
                num_joined_members?: number;
                room_type?: string;
                world_readable?: boolean;
                guest_can_join?: boolean;
              }>;
            };
            const first = hierJson.rooms?.[0];
            if (first) {
              const preview: MatrixRoomPreview = {
                roomId: (first.room_id as RoomId) || (roomId as RoomId),
                canonicalAlias: first.canonical_alias || canonicalAlias,
                name: first.name || first.canonical_alias || canonicalAlias || roomId,
                topic: first.topic || undefined,
                avatarMxcUrl:
                  first.avatar_url && first.avatar_url.startsWith('mxc://')
                    ? first.avatar_url
                    : undefined,
                numJoinedMembers:
                  typeof first.num_joined_members === 'number'
                    ? first.num_joined_members
                    : undefined,
                roomType: first.room_type,
                worldReadable: first.world_readable,
                guestCanJoin: first.guest_can_join,
              };
              this.roomPreviewCache.set(cacheKey, preview);
              return preview;
            }
          }

          // 3. Fallback: Public Room Directory search on the target server (universal across all Matrix homeservers)
          const targetServer = viaServers[0];
          const searchTerm = canonicalAlias
            ? canonicalAlias.slice(1, canonicalAlias.indexOf(':'))
            : '';
          if (targetServer && searchTerm) {
            const pubRes = await fetch(
              `${base}/_matrix/client/v3/publicRooms?server=${encodeURIComponent(targetServer)}`,
              {
                method: 'POST',
                headers: {
                  ...headers,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  limit: 20,
                  filter: { generic_search_term: searchTerm },
                }),
              }
            );
            if (pubRes.ok) {
              const pubJson = (await pubRes.json()) as {
                chunk?: Array<{
                  room_id?: string;
                  canonical_alias?: string;
                  aliases?: string[];
                  name?: string;
                  topic?: string;
                  avatar_url?: string;
                  num_joined_members?: number;
                  room_type?: string;
                  world_readable?: boolean;
                  guest_can_join?: boolean;
                }>;
              };
              const hit = pubJson.chunk?.find(
                (r) =>
                  r.room_id === roomId ||
                  r.canonical_alias?.toLowerCase() === canonicalAlias?.toLowerCase() ||
                  r.aliases?.some((a) => a.toLowerCase() === canonicalAlias?.toLowerCase())
              );
              if (hit) {
                const preview: MatrixRoomPreview = {
                  roomId: (hit.room_id as RoomId) || (roomId as RoomId),
                  canonicalAlias: hit.canonical_alias || canonicalAlias,
                  name: hit.name || hit.canonical_alias || canonicalAlias || roomId,
                  topic: hit.topic || undefined,
                  avatarMxcUrl:
                    hit.avatar_url && hit.avatar_url.startsWith('mxc://')
                      ? hit.avatar_url
                      : undefined,
                  numJoinedMembers:
                    typeof hit.num_joined_members === 'number'
                      ? hit.num_joined_members
                      : undefined,
                  roomType: hit.room_type,
                  worldReadable: hit.world_readable,
                  guestCanJoin: hit.guest_can_join,
                };
                this.roomPreviewCache.set(cacheKey, preview);
                return preview;
              }
            }
          }

          if (canonicalAlias) {
            const fallback: MatrixRoomPreview = {
              roomId: roomId as RoomId,
              canonicalAlias,
              name: canonicalAlias.split(':')[0].replace(/^#/, ''),
            };
            this.roomPreviewCache.set(cacheKey, fallback);
            return fallback;
          }
        }

        this.roomPreviewCache.set(cacheKey, null);
        return null;
      } catch {
        this.roomPreviewCache.set(cacheKey, null);
        return null;
      } finally {
        this.roomPreviewInFlight.delete(cacheKey);
      }
    })();

    this.roomPreviewInFlight.set(cacheKey, req);
    return req;
  }

  /**
   * Server-side Matrix message search (`POST /_matrix/client/v3/search`) for unencrypted rooms.
   * Encrypted rooms are searched locally via the client-side index since the server only sees ciphertext.
   */
  async searchServerMessages(opts: {
    term: string;
    roomId?: RoomId;
    nextBatch?: string;
    limit?: number;
  }): Promise<ServerMessageSearchResult> {
    const term = opts.term.trim();
    if (!this.client || !term) {
      return { events: [] };
    }
    const client = this.client;
    const limit = Math.min(Math.max(opts.limit ?? 20, 5), 40);
    const res = await client.search({
      next_batch: opts.nextBatch,
      body: {
        search_categories: {
          room_events: {
            search_term: term,
            keys: ['content.body'],
            order_by: 'recent' as never,
            filter: {
              limit,
              ...(opts.roomId ? { rooms: [opts.roomId] } : {}),
            },
            event_context: {
              before_limit: 0,
              after_limit: 0,
              include_profile: true,
            },
          },
        },
      },
    });

    const cat = res?.search_categories?.room_events;
    const rawResults = cat?.results ?? [];
    const events: MatrixTimelineEvent[] = [];
    let addedProfiles = false;

    for (const item of rawResults) {
      const ev = item?.result;
      if (!ev || !ev.event_id || !ev.room_id || !ev.sender) continue;
      const evId = ev.event_id as EventId;
      const rId = ev.room_id as RoomId;
      const senderId = ev.sender as UserId;
      const content = (ev.content ?? {}) as Record<string, unknown>;
      const rawBody = typeof content.body === 'string' ? content.body : '';
      if (!rawBody) continue;
      const msgtype = typeof content.msgtype === 'string' ? content.msgtype : 'm.text';
      const mappedMsgtype: MatrixMessageContent['msgtype'] =
        msgtype === 'm.emote' ||
        msgtype === 'm.image' ||
        msgtype === 'm.video' ||
        msgtype === 'm.file' ||
        msgtype === 'm.audio' ||
        msgtype === 'm.location' ||
        msgtype === 'm.notice'
          ? msgtype
          : 'm.text';

      const info = (content.info as Record<string, unknown> | undefined) ?? {};
      const rawUrl = typeof content.url === 'string' ? content.url : '';
      const mxcUrl = rawUrl.startsWith('mxc://') ? rawUrl : undefined;
      const isMedia =
        mappedMsgtype === 'm.image' ||
        mappedMsgtype === 'm.video' ||
        mappedMsgtype === 'm.audio' ||
        mappedMsgtype === 'm.file';

      // Cache sender profile info returned by `/search` context if unknown
      const prof = item.context?.profile_info?.[senderId];
      if (prof && !this.snapshot.users[senderId]) {
        this.profileCache.set(senderId, {
          displayName: prof.displayname || undefined,
          avatarMxcUrl: prof.avatar_url && prof.avatar_url.startsWith('mxc://') ? prof.avatar_url : undefined,
        });
        addedProfiles = true;
      }

      const mapped: MatrixTimelineEvent = {
        eventId: evId,
        roomId: rId,
        senderId,
        originServerTs: ev.origin_server_ts ?? Date.now(),
        type: 'm.room.message',
        content: {
          msgtype: mappedMsgtype,
          body: stripMatrixReplyFallback(rawBody),
          ...(isMedia
            ? {
                media: {
                  kind:
                    mappedMsgtype === 'm.image'
                      ? 'image'
                      : mappedMsgtype === 'm.video'
                      ? 'video'
                      : mappedMsgtype === 'm.audio'
                      ? 'audio'
                      : 'file',
                  name: typeof content.filename === 'string' ? content.filename : rawBody || 'Attachment',
                  mimeType: typeof info.mimetype === 'string' ? info.mimetype : 'application/octet-stream',
                  sizeBytes: typeof info.size === 'number' ? info.size : undefined,
                  mxcUrl,
                },
              }
            : {}),
        },
        reactions: [],
      };
      events.push(mapped);
      if (!this.fetchedReplyEvents.has(evId)) {
        this.fetchedReplyEvents.set(evId, mapped);
      }
    }

    if (addedProfiles) {
      this.scheduleRebuild();
    }

    return {
      events,
      count: typeof cat?.count === 'number' ? cat.count : undefined,
      nextBatch: typeof cat?.next_batch === 'string' ? cat.next_batch : undefined,
      highlights: Array.isArray(cat?.highlights) ? cat.highlights : undefined,
    };
  }

  /** Searches the Matrix user directory and public rooms directory in parallel */
  async searchDirectory(term: string): Promise<{
    users: DirectoryUserResult[];
    rooms: MatrixRoomPreview[];
  }> {
    const clean = term.trim();
    if (!this.client || clean.length < 2) {
      return { users: [], rooms: [] };
    }
    const client = this.client;
    const [userRes, roomRes] = await Promise.allSettled([
      client.searchUserDirectory({ term: clean, limit: 6 }),
      client.publicRooms({ filter: { generic_search_term: clean }, limit: 6 }),
    ]);

    const users: DirectoryUserResult[] = [];
    if (userRes.status === 'fulfilled' && Array.isArray(userRes.value?.results)) {
      for (const u of userRes.value.results) {
        if (!u?.user_id || u.user_id === this.session.userId) continue;
        const uid = u.user_id as UserId;
        users.push({
          userId: uid,
          displayName: u.display_name?.trim() || uid.split(':')[0].replace(/^@/, ''),
          avatarMxcUrl: u.avatar_url && u.avatar_url.startsWith('mxc://') ? u.avatar_url : undefined,
          avatarColor: hashColorIndex(uid),
        });
      }
    }

    const joinedRoomIds = new Set(this.snapshot.rooms.map((r) => r.roomId));
    const rooms: MatrixRoomPreview[] = [];
    if (roomRes.status === 'fulfilled' && Array.isArray(roomRes.value?.chunk)) {
      for (const r of roomRes.value.chunk) {
        if (!r?.room_id || joinedRoomIds.has(r.room_id as RoomId)) continue;
        rooms.push({
          roomId: r.room_id as RoomId,
          canonicalAlias: r.canonical_alias || undefined,
          name: r.name || r.canonical_alias || r.room_id,
          topic: r.topic || undefined,
          avatarMxcUrl: r.avatar_url && r.avatar_url.startsWith('mxc://') ? r.avatar_url : undefined,
          numJoinedMembers: typeof r.num_joined_members === 'number' ? r.num_joined_members : undefined,
          roomType: r.room_type,
          worldReadable: r.world_readable,
          guestCanJoin: r.guest_can_join,
        });
      }
    }

    return { users, rooms };
  }

  // ==================== Cross-Signing, 4S Recovery Key & SAS Verification ====================

  private emitSecurityUpdate() {
    this.snapshot = {
      ...this.snapshot,
      security: this.security,
      activeVerification: this.activeVerification,
    };
    this.notify();
  }

  async refreshSecurityStatus(): Promise<void> {
    const crypto = this.client?.getCrypto();
    if (!crypto) return;
    try {
      const [crossSigningReady, secretStorageReady, backupCheck, myDeviceStatus, deviceMap] =
        await Promise.all([
          crypto.isCrossSigningReady().catch(() => false),
          crypto.isSecretStorageReady().catch(() => false),
          crypto.checkKeyBackupAndEnable().catch(() => null),
          crypto.getDeviceVerificationStatus(this.session.userId, this.session.deviceId).catch(() => null),
          crypto.getUserDeviceInfo([this.session.userId], true).catch(() => null),
        ]);

      const devices: MatrixDeviceInfo[] = [];
      const userDevices = deviceMap?.get(this.session.userId);
      if (userDevices) {
        for (const [deviceId, dev] of userDevices.entries()) {
          const status = await crypto
            .getDeviceVerificationStatus(this.session.userId, deviceId)
            .catch(() => null);
          devices.push({
            deviceId,
            displayName:
              dev.displayName || (deviceId === this.session.deviceId ? 'Neogram Web' : deviceId),
            verified: Boolean(status?.isVerified()),
            isCurrentDevice: deviceId === this.session.deviceId,
          });
        }
      }

      if (devices.length === 0) {
        devices.push({
          deviceId: this.session.deviceId,
          displayName: 'Neogram Web (This Device)',
          verified: Boolean(myDeviceStatus?.isVerified()),
          isCurrentDevice: true,
        });
      } else {
        devices.sort((a, b) => Number(b.isCurrentDevice) - Number(a.isCurrentDevice));
      }

      this.security = {
        ...this.security,
        deviceId: this.session.deviceId,
        deviceVerified: Boolean(myDeviceStatus?.isVerified()),
        crossSigningReady,
        secretStorageReady,
        keyBackupEnabled: Boolean(backupCheck?.backupInfo),
        keyBackupVersion: backupCheck?.backupInfo?.version,
        devices,
      };
      this.emitSecurityUpdate();
    } catch {
      // ignore transient crypto status fetch errors
    }
  }

  async unlockWithRecoveryKey(recoveryKeyOrPassphrase: string): Promise<{ restoredKeys: number }> {
    const client = this.client;
    const crypto = client?.getCrypto();
    const cryptoApiMod = this.cryptoApiModule;
    if (!client || !crypto || !cryptoApiMod) {
      throw new Error('Rust crypto engine is not initialized yet.');
    }

    const input = recoveryKeyOrPassphrase.trim();
    if (!input) {
      throw new Error('Enter your Matrix Security Key or passphrase.');
    }

    let decodedKey: Uint8Array<ArrayBuffer> | null = null;
    try {
      decodedKey = cryptoApiMod.decodeRecoveryKey(input);
    } catch {
      // Not a base58 recovery key; try deriving from 4S passphrase
      const defaultKeyId = await client.secretStorage.getDefaultKeyId();
      if (defaultKeyId) {
        const keyInfo = await client.secretStorage.getKey(defaultKeyId);
        const passInfo = (keyInfo?.[1] as { passphrase?: unknown } | undefined)?.passphrase;
        if (passInfo) {
          const derived = await crypto.createRecoveryKeyFromPassphrase(input);
          decodedKey = derived.privateKey;
        }
      }
    }

    if (!decodedKey) {
      throw new Error('Could not decode Matrix Recovery Key. Check for typos and try again.');
    }

    this.pendingSecretStorageKey = decodedKey;
    try {
      await crypto.bootstrapCrossSigning({ setupNewCrossSigning: false }).catch(() => {});
      await crypto.loadSessionBackupPrivateKeyFromSecretStorage().catch(() => {});
      await crypto.checkKeyBackupAndEnable().catch(() => {});
      const restored = await crypto.restoreKeyBackup().catch(() => ({ imported: 0, total: 0 }));
      this.security = {
        ...this.security,
        restoredKeyCount: restored.imported,
      };
      await this.refreshSecurityStatus();
      this.scheduleRebuild();
      return { restoredKeys: restored.imported };
    } finally {
      this.pendingSecretStorageKey = null;
    }
  }

  async setupRecoveryKey(passphrase?: string): Promise<RecoveryKeySetupResult> {
    const crypto = this.client?.getCrypto();
    if (!crypto) {
      throw new Error('Rust crypto engine is not initialized yet.');
    }

    const generated = await crypto.createRecoveryKeyFromPassphrase(passphrase?.trim() || undefined);
    this.pendingSecretStorageKey = generated.privateKey;
    try {
      await crypto.bootstrapSecretStorage({
        createSecretStorageKey: async () => generated,
        setupNewSecretStorage: true,
        setupNewKeyBackup: true,
      });
      await crypto.bootstrapCrossSigning({ setupNewCrossSigning: true }).catch(() => {});
      await this.refreshSecurityStatus();
      return {
        encodedRecoveryKey: generated.encodedPrivateKey ?? '',
      };
    } finally {
      this.pendingSecretStorageKey = null;
    }
  }

  private attachVerificationRequest(
    req: MatrixCryptoApi.VerificationRequest,
    isIncoming: boolean
  ) {
    const cryptoApiMod = this.cryptoApiModule;
    if (!cryptoApiMod) return;
    const { VerificationPhase, VerificationRequestEvent, VerifierEvent } = cryptoApiMod;

    this.currentVerificationRequest = req;
    this.currentVerifier = null;
    this.currentSasCallbacks = null;

    const targetUserId = req.otherUserId as UserId;
    const isSelf = targetUserId === this.session.userId;
    const targetDisplayName = isSelf
      ? 'Your other device'
      : this.snapshot.users[targetUserId]?.displayName ?? targetUserId;
    const id = req.transactionId || `ver_${Date.now()}`;

    const bindVerifier = (verifier: MatrixCryptoApi.Verifier) => {
      if (this.currentVerifier === verifier) return;
      this.currentVerifier = verifier;

      const handleSas = (sasCallbacks: MatrixCryptoApi.ShowSasCallbacks) => {
        this.currentSasCallbacks = sasCallbacks;
        const emojis = (sasCallbacks.sas.emoji ?? []).map(([emoji, name]) => ({ emoji, name }));
        this.activeVerification = {
          id,
          targetUserId,
          targetDisplayName,
          isSelfVerification: isSelf,
          stage: 'show_sas',
          emojis,
          decimals: sasCallbacks.sas.decimal,
        };
        this.emitSecurityUpdate();
      };

      const existingSas = verifier.getShowSasCallbacks();
      if (existingSas) {
        handleSas(existingSas);
      } else {
        verifier.on(VerifierEvent.ShowSas, handleSas);
      }

      void verifier
        .verify()
        .then(() => {
          this.activeVerification = {
            id,
            targetUserId,
            targetDisplayName,
            isSelfVerification: isSelf,
            stage: 'done',
          };
          this.emitSecurityUpdate();
          void this.refreshSecurityStatus();
        })
        .catch((err: unknown) => {
          if (this.activeVerification?.stage !== 'done') {
            this.activeVerification = {
              id,
              targetUserId,
              targetDisplayName,
              isSelfVerification: isSelf,
              stage: 'cancelled',
              cancelReason: err instanceof Error ? err.message : 'Verification cancelled',
            };
            this.emitSecurityUpdate();
          }
        });
    };

    const syncFromRequest = () => {
      const phase = req.phase;
      if (phase === VerificationPhase.Requested || phase === VerificationPhase.Unsent) {
        this.activeVerification = {
          id,
          targetUserId,
          targetDisplayName,
          isSelfVerification: isSelf,
          stage: isIncoming && !req.initiatedByMe ? 'incoming' : 'requested',
        };
        this.emitSecurityUpdate();
      } else if (phase === VerificationPhase.Ready) {
        this.activeVerification = {
          id,
          targetUserId,
          targetDisplayName,
          isSelfVerification: isSelf,
          stage: 'starting',
        };
        this.emitSecurityUpdate();
        if (req.verifier) {
          bindVerifier(req.verifier);
        } else {
          void req
            .startVerification('m.sas.v1')
            .then((verifier) => bindVerifier(verifier))
            .catch(() => {});
        }
      } else if (phase === VerificationPhase.Started) {
        if (req.verifier) bindVerifier(req.verifier);
      } else if (phase === VerificationPhase.Done) {
        this.activeVerification = {
          id,
          targetUserId,
          targetDisplayName,
          isSelfVerification: isSelf,
          stage: 'done',
        };
        this.emitSecurityUpdate();
        void this.refreshSecurityStatus();
      } else if (phase === VerificationPhase.Cancelled) {
        this.activeVerification = {
          id,
          targetUserId,
          targetDisplayName,
          isSelfVerification: isSelf,
          stage: 'cancelled',
          cancelReason: req.cancellationCode ?? 'Verification cancelled',
        };
        this.emitSecurityUpdate();
      }
    };

    req.on(VerificationRequestEvent.Change, syncFromRequest);
    syncFromRequest();
  }

  async startSelfVerification(): Promise<void> {
    const crypto = this.client?.getCrypto();
    if (!crypto) throw new Error('Rust crypto engine is not initialized yet.');
    const req = await crypto.requestOwnUserVerification();
    this.attachVerificationRequest(req, false);
  }

  async startUserVerification(userId: UserId, roomId: RoomId): Promise<void> {
    const crypto = this.client?.getCrypto();
    if (!crypto) throw new Error('Rust crypto engine is not initialized yet.');
    const req = await crypto.requestVerificationDM(userId, roomId);
    this.attachVerificationRequest(req, false);
  }

  async acceptVerification(): Promise<void> {
    const req = this.currentVerificationRequest;
    if (!req) return;
    await req.accept();
  }

  async confirmSasMatch(): Promise<void> {
    if (!this.currentSasCallbacks) return;
    if (this.activeVerification) {
      this.activeVerification = { ...this.activeVerification, stage: 'waiting_confirm' };
      this.emitSecurityUpdate();
    }
    await this.currentSasCallbacks.confirm();
  }

  async mismatchSas(): Promise<void> {
    this.currentSasCallbacks?.mismatch();
  }

  async cancelVerification(): Promise<void> {
    if (this.currentSasCallbacks) {
      this.currentSasCallbacks.cancel();
    } else if (this.currentVerificationRequest) {
      await this.currentVerificationRequest.cancel().catch(() => {});
    }
  }

  dismissVerification(): void {
    this.activeVerification = null;
    this.currentVerificationRequest = null;
    this.currentVerifier = null;
    this.currentSasCallbacks = null;
    this.emitSecurityUpdate();
  }
}
