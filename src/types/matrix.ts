// Matrix-shaped domain types so matrix-js-sdk can drop in behind MatrixClientAdapter

export type RoomId = `!${string}:${string}`;
export type EventId = `$${string}`;
export type UserId = `@${string}:${string}`;

export type ThemeMode =
  | 'night'
  | 'day'
  | 'tinted'
  | 'gruvbox-dark'
  | 'solarized-dark'
  | 'solarized-light'
  | 'tokyo-night'
  | 'catppuccin-mocha'
  | 'nord'
  | 'dracula'
  | 'rose-pine';

export type FontChoice = 'system' | 'inter' | 'ibm-plex' | 'rounded' | 'serif' | 'mono';

export type RoomKind = 'saved' | 'dm' | 'group' | 'space' | 'channel';

/** Built-in folders plus one dynamic folder per joined Matrix space (`space:<roomId>`) */
export type FolderId = 'all' | 'dms' | 'groups' | 'unread' | `space:${string}`;

export function spaceFolderId(spaceId: RoomId): FolderId {
  return `space:${spaceId}`;
}

export function spaceIdOfFolder(folder: FolderId): RoomId | null {
  return folder.startsWith('space:') ? (folder.slice('space:'.length) as RoomId) : null;
}

export interface BridgedAccountMeta {
  /** Normalized protocol identifier (e.g. 'telegram', 'whatsapp', 'signal', 'discord', 'slack', 'irc') */
  protocolId: string;
  /** Human-readable network/protocol label (e.g. 'Telegram', 'WhatsApp', 'Signal') */
  protocolName: string;
  /** Optional network/instance name from `m.bridge` state (e.g. 'Libera.Chat', 'Slack Workspace') */
  networkName?: string;
  /** External user handle, phone number, or numeric ID extracted from bridge metadata / localpart */
  externalId?: string;
  /** Bridge bot MXID if known from `m.bridge` state */
  bridgeBot?: string;
  /** Bridged external channel/chat name if known from `m.bridge` state */
  channelName?: string;
  /** How Neogram determined this is a non-Matrix bridged account */
  source: 'room_bridge_state' | 'member_metadata' | 'mxid_pattern' | 'displayname_tag';
  /** Any additional key/value metadata found in Matrix bridge/member events */
  extraFields?: Record<string, string>;
}

export interface RoomBridgeInfo {
  protocolId: string;
  protocolName: string;
  networkName?: string;
  bridgeBot?: string;
  channelName?: string;
}

export interface MatrixUser {
  userId: UserId;
  displayName: string;
  handle: string; // e.g. @elena
  avatarColor: number; // 0..6 Telegram peer color index
  /** Authenticated Matrix `mxc://` avatar URI */
  avatarMxcUrl?: string;
  /** Inline/direct avatar URL if non-mxc */
  avatarUrl?: string;
  bio?: string;
  presence: 'online' | 'offline' | 'unavailable';
  lastActiveAgo?: number; // ms
  verified?: boolean;
  role?: 'admin' | 'moderator' | 'member';
  /** Per-room numeric Matrix power levels when known */
  powerLevels?: Record<RoomId, number>;
  /** Present when this user is a bridged/puppet account rather than a native Matrix user */
  bridged?: BridgedAccountMeta;
}

export interface MatrixRoomInvite {
  roomId: RoomId;
  name: string;
  avatarColor: number;
  avatarMxcUrl?: string;
  inviterId?: UserId;
  inviterName?: string;
  isDirect: boolean;
  encrypted: boolean;
  topic?: string;
  invitedAt: number;
  /** The invite is for a space-room rather than a chat */
  isSpace?: boolean;
  /** Joined spaces that list this room as a child (`m.space.child`) */
  spaceIds?: RoomId[];
  /** Not an invite but the user's own knock on the room, waiting for a member to approve it */
  isKnock?: boolean;
  /** Reason given when knocking */
  reason?: string;
}

/** A user who knocked on a room (`m.room.member` with `membership: knock`) and is waiting for approval */
export interface MatrixKnockRequest {
  userId: UserId;
  displayName: string;
  avatarColor: number;
  avatarMxcUrl?: string;
  reason?: string;
  originServerTs: number;
  /** Whether the current user may invite (approve) or kick (decline) this particular knocker */
  canApprove: boolean;
  canDecline: boolean;
}

/** `m.room.tombstone`: the room was replaced by an upgrade and should no longer be used */
export interface RoomTombstone {
  replacementRoomId: RoomId;
  body: string;
  /** Servers to route the join of the replacement room through (the tombstone sender's and the room's own) */
  viaServers: string[];
}

export interface RoomVersionInfo {
  version: string;
  stable: boolean;
}

export interface RoomTopic {
  id: string; // maps to Matrix thread root eventId or child roomId in a Space
  name: string;
  icon: string;
  color: string;
  unreadCount: number;
}

export interface ChecklistItem {
  id: string;
  text: string;
  checked: boolean;
  checkedBy?: UserId;
}

/** Matrix spec E2EE attachment descriptor (`v: "v2"`, AES-256-CTR + SHA-256) */
export interface MatrixEncryptedFile {
  url: string; // mxc:// URI of the encrypted ciphertext
  v: 'v2';
  iv: string; // unpadded base64 16-byte IV
  hashes: {
    sha256: string; // unpadded base64 SHA-256 of ciphertext
  };
  key: {
    kty: 'oct';
    key_ops: string[];
    alg: 'A256CTR';
    k: string; // base64url key
    ext: boolean;
  };
}

export interface MessageMedia {
  kind: 'image' | 'video' | 'file' | 'audio';
  name: string;
  sizeBytes?: number;
  mimeType: string;
  width?: number;
  height?: number;
  durationSec?: number;
  waveform?: number[];
  /** True for MSC3245 voice messages; false/undefined for music & audio file tracks */
  isVoice?: boolean;
  /** True for animated GIFs (`image/gif` or `m.video` with `fi.mau.gif` / `xyz.amorgan.gif`) */
  isGif?: boolean;
  /** True for Telegram-style circular Video Notes (`fi.mau.telegram.video_note` / `org.neogram.video_note`) */
  isVideoNote?: boolean;
  /** True for Telegram-style blurred spoiler images/videos (`fi.mau.spoiler` / `org.neogram.spoiler`) */
  spoiler?: boolean;
  /** Optional track artist / performer metadata for music files */
  artist?: string;
  /** Inline data URL, blob URL, or resolved preview URL */
  previewUrl?: string;
  /** Raw Matrix mxc:// URI (for authenticated download in live mode) */
  mxcUrl?: string;
  /** Present for attachments inside E2EE Matrix rooms */
  encryptedFile?: MatrixEncryptedFile;
  /** Optional video poster thumbnail (m.video info.thumbnail_url / thumbnail_file) */
  thumbnailPreviewUrl?: string;
  thumbnailMxcUrl?: string;
  thumbnailEncryptedFile?: MatrixEncryptedFile;
  thumbnailMimeType?: string;
  /** Matrix `xyz.amorgan.blurhash` for instant blurred placeholders while E2EE media loads */
  blurhash?: string;
  accentGradient?: [string, string];
  subtitle?: string;
}

export interface PollAnswerOption {
  id: string;
  text: string;
  voters: UserId[];
}

/** Matrix MSC3381 Poll (`org.matrix.msc3381.poll.start` / `m.poll.start`) */
export interface MessagePoll {
  question: string;
  kind: 'disclosed' | 'undisclosed';
  maxSelections: number;
  answers: PollAnswerOption[];
  ended: boolean;
  endedAt?: number;
  totalVoters: number;
}

export interface CreatePollInput {
  roomId: RoomId;
  question: string;
  answers: string[];
  kind: 'disclosed' | 'undisclosed';
  maxSelections?: number;
  replyToEventId?: EventId;
  replyQuote?: string;
  threadRootId?: EventId;
  topicId?: string;
}

export interface MessageChecklist {
  title: string;
  items: ChecklistItem[];
}

export interface MatrixImageInfo {
  w: number;
  h: number;
  mimetype: string;
  size?: number;
  /** Matrix MSC4230: hints that this image/sticker is animated (Animated WebP, GIF, APNG, etc.) */
  is_animated?: boolean;
  thumbnail_url?: string;
  thumbnail_info?: {
    w: number;
    h: number;
    mimetype: string;
    size?: number;
  };
}

/** Matrix Client-Server spec `m.sticker` event content */
export interface MatrixStickerContent {
  body: string;
  /** mxc:// URI in unencrypted rooms (or inline data URI in mock mode); E2EE rooms use `encryptedFile` */
  url: string;
  mxcUrl?: string;
  encryptedFile?: MatrixEncryptedFile;
  info: MatrixImageInfo;
  /** Optional local/UX metadata to resolve originating MSC2545 pack */
  packRoomId?: RoomId;
  packStateKey?: string;
  shortcode?: string;
}

/** MSC2545 / Matrix v1.19 image object inside `m.room.image_pack` */
export interface MatrixImagePackItem {
  shortcode: string;
  url: string;
  /** Original Matrix mxc:// URI (used for authenticated v1 media download & sending m.sticker) */
  mxcUrl?: string;
  body?: string;
  info: MatrixImageInfo;
  usage?: ('sticker' | 'emoticon')[];
  keywords?: string[];
}

/** MSC2545 / Matrix v1.19 `m.room.image_pack` (unstable: `im.ponies.room_emotes`) state event */
export interface MatrixImagePack {
  roomId: RoomId;
  stateKey: string;
  /** Indicates whether sourced from stable Matrix v1.19 or legacy im.ponies state */
  eventType: 'm.room.image_pack' | 'im.ponies.room_emotes';
  pack: {
    display_name: string;
    avatar_url?: string;
    avatarMxcUrl?: string;
    usage?: ('sticker' | 'emoticon')[];
    attribution?: string;
  };
  images: Record<string, MatrixImagePackItem>;
}

/** Input sticker item when importing from Telegram or local image files */
export interface ImportStickerDraftItem {
  id: string;
  shortcode: string;
  body: string;
  emoji?: string;
  blob: Blob;
  previewUrl: string;
  mimeType: string;
  width: number;
  height: number;
  /** Optional static fallback thumbnail (for Matrix clients that don't play WebM/TGS stickers) */
  thumbnailBlob?: Blob;
  thumbnailMimeType?: string;
  thumbnailWidth?: number;
  thumbnailHeight?: number;
  keywords: string[];
  /** True when the sticker is animated (.webm, .tgs, .gif, etc.) */
  wasAnimated?: boolean;
  /** True only when an animated sticker had to fall back to a static preview */
  fellBackToStatic?: boolean;
  /** Whether user kept this sticker checked for import */
  selected: boolean;
}

export interface SaveImagePackInput {
  stateKey: string;
  displayName: string;
  attribution?: string;
  items: {
    shortcode: string;
    body: string;
    blob: Blob;
    mimeType: string;
    width: number;
    height: number;
    isAnimated?: boolean;
    thumbnailBlob?: Blob;
    thumbnailMimeType?: string;
    thumbnailWidth?: number;
    thumbnailHeight?: number;
    keywords?: string[];
  }[];
  onProgress?: (done: number, total: number, stage: string) => void;
}

/** MSC2545 / Matrix v1.19 `m.image_pack.rooms` (unstable: `im.ponies.emote_rooms`) account data */
export interface MatrixImagePackRoomsAccountData {
  rooms: Record<RoomId, Record<string, Record<string, never>>>;
}

export interface MessageLocation {
  lat: number;
  lon: number;
  uncertaintyMeters?: number;
  geoUri: string;
  description?: string;
  /** MSC3489 / MSC3672 live location beacon fields */
  isLive?: boolean;
  beaconInfoEventId?: EventId;
  expiresAt?: number;
  lastUpdatedTs?: number;
  ended?: boolean;
}

export interface StartLiveLocationInput {
  roomId: RoomId;
  durationMs: number;
  description?: string;
  lat: number;
  lon: number;
  uncertaintyMeters?: number;
}

export interface MessageLinkPreview {
  url: string;
  title?: string;
  description?: string;
  siteName?: string;
  imageMxcUrl?: string;
  imageUrl?: string;
  imageWidth?: number;
  imageHeight?: number;
}

export interface MessageContact {
  displayName: string;
  phone?: string;
  email?: string;
  userId?: UserId;
  organization?: string;
  note?: string;
  avatarMxcUrl?: string;
  /** Raw vCard text if sourced from or downloadable as .vcf */
  vcard?: string;
}

export interface MatrixMessageContent {
  msgtype:
    | 'm.text'
    | 'm.emote'
    | 'm.image'
    | 'm.video'
    | 'm.file'
    | 'm.audio'
    | 'm.location'
    | 'm.poll'
    | 'org.neogram.checklist'
    | 'org.neogram.contact'
    | 'm.notice';
  body: string;
  /** Matrix rich text format (when present, `formattedBody` contains org.matrix.custom.html) */
  format?: 'org.matrix.custom.html';
  formattedBody?: string;
  /** Matrix v1.7+ `m.mentions.user_ids` */
  mentionedUserIds?: UserId[];
  /** Matrix v1.7+ `m.mentions.room` (@room notification) */
  mentionRoom?: boolean;
  media?: MessageMedia;
  checklist?: MessageChecklist;
  location?: MessageLocation;
  poll?: MessagePoll;
  contact?: MessageContact;
  /** Server/bridge link previews (`com.beeper.linkpreviews`, etc.) */
  linkPreviews?: MessageLinkPreview[];
}

export interface ReactionGroup {
  emoji: string;
  senders: UserId[];
}

export interface ReadReceiptEntry {
  userId: UserId;
  ts: number;
}

export type DeliveryStatus = 'sending' | 'sent' | 'read';

export interface MatrixTimelineEvent {
  eventId: EventId;
  roomId: RoomId;
  senderId: UserId;
  originServerTs: number;
  type: 'm.room.message' | 'm.sticker';
  content: MatrixMessageContent;
  /** Present when type === 'm.sticker' (Matrix spec top-level sticker event) */
  sticker?: MatrixStickerContent;
  /** Optional topic / thread root id (for forum/space rooms) */
  topicId?: string;
  /** m.in_reply_to target */
  replyToEventId?: EventId;
  /** Optional Telegram-style partial quote excerpt from the replied message */
  replyQuote?: string;
  /** Matrix MSC3440 `m.thread` root eventId when this event belongs to a thread */
  threadRootId?: EventId;
  /** Populated on thread root events: number of replies in this thread */
  threadReplyCount?: number;
  /** Populated on thread root events: unique participants (most recent first) */
  threadParticipants?: UserId[];
  /** Populated on thread root events: timestamp of the latest reply */
  threadLastReplyTs?: number;
  /** Edited metadata (m.replace) */
  editedAt?: number;
  /** Redacted flag */
  redacted?: boolean;
  /** Forwarded attribution */
  forwardedFrom?: string;
  /** Optional media album group ID (e.g. `fi.mau.telegram.media_group_id`) */
  mediaGroupId?: string;
  /** True for centered Telegram-style room service pills (joins, renames, calls, encryption, tombstones). Bot/bridge `m.notice` messages leave this false so they render as regular chat bubbles. */
  isSystemNotice?: boolean;
  /** Present on `m.room.tombstone` upgrade notices so users can jump straight to the new room */
  replacementRoomId?: RoomId;
  /** Reactions keyed by emoji */
  reactions: ReactionGroup[];
  /** Users who have read up to or past this event (`m.receipt` high-water mark) */
  readBy?: ReadReceiptEntry[];
  /** Delivery receipt for outgoing events */
  status?: DeliveryStatus;
  /** Saved Messages 2.0 tags (e.g. #matrix, #ideas) */
  tags?: string[];
}

export interface MatrixRoom {
  roomId: RoomId;
  canonicalAlias?: string;
  name: string;
  roomKind: RoomKind;
  avatarColor: number;
  /** Matrix `m.room.avatar` (or DM peer's avatar) mxc:// URI */
  avatarMxcUrl?: string;
  encrypted: boolean;
  encryptionVerified?: boolean;
  description: string;
  memberIds: UserId[];
  unreadCount: number;
  mentionCount: number;
  /** MSC2867 explicit `m.marked_unread` room flag */
  markedUnread?: boolean;
  muted: boolean;
  pinnedOrder: number | null; // lower number = higher in pinned list
  archived: boolean;
  pinnedEventIds: EventId[];
  topics?: RoomTopic[];
  typingUserIds: UserId[];
  /** Room-level Matrix `m.bridge` / `uk.half-shot.bridge` metadata if bridged */
  bridgeInfo?: RoomBridgeInfo;
  /** Local contact note (Telegram Oct 2025 feature) */
  contactNote?: string;
  /** Saved draft text per room */
  draft?: string;
  /** For broadcast channels where regular user is read-only or comments */
  readOnly?: boolean;
  subscriberCount?: number;
  /** Joined spaces that list this room as a child (`m.space.child`) */
  spaceIds?: RoomId[];
  /** People waiting to be let into a knock / knock_restricted room */
  knockRequests?: MatrixKnockRequest[];
  /** Set once an upgrade replaced this room (`m.room.tombstone`); the room is read-only from then on */
  tombstone?: RoomTombstone;
  /** Room version in use, and whether the user may upgrade (needs `m.room.tombstone` power) */
  roomVersion?: string;
  canUpgrade?: boolean;
}

export interface SendMessageInput {
  roomId: RoomId;
  content: MatrixMessageContent;
  replyToEventId?: EventId;
  replyQuote?: string;
  threadRootId?: EventId;
  topicId?: string;
  tags?: string[];
  forwardedFrom?: string;
}

export interface SendStickerInput {
  roomId: RoomId;
  sticker: MatrixStickerContent;
  replyToEventId?: EventId;
  replyQuote?: string;
  threadRootId?: EventId;
  forwardedFrom?: string;
  topicId?: string;
}

export interface SendAttachmentInput {
  roomId: RoomId;
  file: Blob;
  filename: string;
  mimeType: string;
  kind: 'image' | 'video' | 'file' | 'audio';
  caption?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  waveform?: number[];
  isVoice?: boolean;
  isGif?: boolean;
  isVideoNote?: boolean;
  spoiler?: boolean;
  artist?: string;
  blurhash?: string;
  thumbnailBlob?: Blob;
  thumbnailMimeType?: string;
  thumbnailWidth?: number;
  thumbnailHeight?: number;
  mediaGroupId?: string;
  replyToEventId?: EventId;
  replyQuote?: string;
  threadRootId?: EventId;
  forwardedFrom?: string;
  topicId?: string;
}

export interface MatrixRoomPreview {
  roomId: RoomId;
  canonicalAlias?: string;
  name: string;
  topic?: string;
  avatarMxcUrl?: string;
  numJoinedMembers?: number;
  roomType?: string;
  worldReadable?: boolean;
  guestCanJoin?: boolean;
}

export interface DirectoryUserResult {
  userId: UserId;
  displayName: string;
  avatarMxcUrl?: string;
  avatarColor: number;
}

export interface ServerMessageSearchResult {
  events: MatrixTimelineEvent[];
  count?: number;
  nextBatch?: string;
  highlights?: string[];
}

/** A child room listed in a space-room through `m.space.child` */
export interface MatrixSpaceChild {
  roomId: RoomId;
  /** Servers to route joins through (`via`). A missing/empty `via` means the room is not part of the space */
  via: string[];
  suggested: boolean;
  /** Lexicographic sort key set by space admins (invalid values are treated as absent, per spec) */
  order?: string;
  originServerTs: number;
  /** The child is itself a space the user has joined */
  isSpace: boolean;
}

/** A joined Matrix space (room with `m.room.create` type `m.space`), rendered as a chat folder */
export interface MatrixSpace {
  roomId: RoomId;
  name: string;
  avatarColor: number;
  avatarMxcUrl?: string;
  topic?: string;
  canonicalAlias?: string;
  /** Joined spaces that list this space as a child (used to nest folders) */
  parentSpaceIds: RoomId[];
  /** Children in spec order: valid `order` lexicographically, then by `origin_server_ts` */
  children: MatrixSpaceChild[];
  /** Whether the current user may send `m.space.child` state in this space */
  canEditChildren: boolean;
}

/** A room discovered through the space hierarchy that the user has not joined yet */
export interface MatrixSpaceRoomPreview {
  roomId: RoomId;
  name: string;
  topic?: string;
  canonicalAlias?: string;
  avatarMxcUrl?: string;
  avatarColor: number;
  numJoinedMembers?: number;
  roomType?: string;
  joinRule?: string;
  worldReadable?: boolean;
  via: string[];
  suggested: boolean;
  order?: string;
  originServerTs: number;
}

export interface CreateSpaceInput {
  name: string;
  topic?: string;
}

export interface MediaSourceDescriptor {
  previewUrl?: string;
  mxcUrl?: string;
  encryptedFile?: MatrixEncryptedFile;
  mimeType?: string;
  thumbnail?: boolean;
}

export interface MatrixDeviceInfo {
  deviceId: string;
  displayName: string;
  verified: boolean;
  isCurrentDevice: boolean;
}

export interface SecurityStatus {
  deviceId: string;
  deviceVerified: boolean;
  crossSigningReady: boolean;
  secretStorageReady: boolean;
  keyBackupEnabled: boolean;
  keyBackupVersion?: string;
  restoredKeyCount?: number;
  devices: MatrixDeviceInfo[];
}

export type VerificationStage =
  | 'idle'
  | 'requested'
  | 'incoming'
  | 'ready'
  | 'starting'
  | 'show_sas'
  | 'waiting_confirm'
  | 'done'
  | 'cancelled';

export interface SasEmojiItem {
  emoji: string;
  name: string;
}

export interface ActiveVerificationState {
  id: string;
  targetUserId: UserId;
  targetDisplayName: string;
  isSelfVerification: boolean;
  stage: VerificationStage;
  emojis?: SasEmojiItem[];
  decimals?: [number, number, number];
  cancelReason?: string;
}

export interface RecoveryKeySetupResult {
  encodedRecoveryKey: string;
}

export interface CreateRoomInput {
  name: string;
  roomKind: 'dm' | 'group';
  encrypted: boolean;
  handleOrAlias?: string;
}
