import type {
  ActiveVerificationState,
  CreatePollInput,
  CreateRoomInput,
  CreateSpaceInput,
  DirectoryUserResult,
  EventId,
  MatrixImagePack,
  MatrixImagePackRoomsAccountData,
  MatrixRoom,
  MatrixRoomInvite,
  MatrixRoomPreview,
  MatrixSpace,
  MatrixSpaceRoomPreview,
  MatrixTimelineEvent,
  MatrixUser,
  MediaSourceDescriptor,
  MessageLinkPreview,
  RecoveryKeySetupResult,
  RoomId,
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

export type SyncState =
  | 'idle'
  | 'connecting'
  | 'syncing'
  | 'synced'
  | 'reconnecting'
  | 'error';

export interface MatrixSnapshot {
  currentUserId: UserId;
  homeserverUrl: string;
  syncState: SyncState;
  syncError?: string;
  cryptoReady: boolean;
  security: SecurityStatus;
  activeVerification: ActiveVerificationState | null;
  users: Record<UserId, MatrixUser>;
  rooms: MatrixRoom[];
  invites: MatrixRoomInvite[];
  /** Joined spaces, surfaced as Telegram-style chat folders */
  spaces: MatrixSpace[];
  timelines: Record<RoomId, MatrixTimelineEvent[]>;
  /** Events fetched on demand (e.g. reply targets outside the loaded live timeline) */
  resolvedEvents?: Record<EventId, MatrixTimelineEvent>;
  /** All known MSC2545 / Matrix v1.19 `m.room.image_pack` packs (global + room-scoped) */
  imagePacks: MatrixImagePack[];
  /** Account data `m.image_pack.rooms` (unstable fallback: `im.ponies.emote_rooms`) */
  enabledPackRooms: MatrixImagePackRoomsAccountData;
}

export type AdapterListener = (snapshot: MatrixSnapshot) => void;

/**
 * Transport boundary for Neogram.
 * Backed by MockMatrixAdapter in Demo Mode or MatrixJsSdkAdapter when signed into a homeserver.
 */
export interface MatrixClientAdapter {
  readonly mode: 'mock' | 'live';
  getSnapshot(): MatrixSnapshot;
  subscribe(listener: AdapterListener): () => void;

  start?(): Promise<void>;
  stop?(): void;
  sendTyping?(roomId: RoomId, typing: boolean): void;
  /** Paginates older room history. Returns true if more history may remain, false at start of room. */
  loadMoreMessages?(roomId: RoomId): Promise<boolean>;

  sendMessage(input: SendMessageInput): Promise<MatrixTimelineEvent>;
  sendSticker(input: SendStickerInput): Promise<MatrixTimelineEvent>;
  sendAttachment(input: SendAttachmentInput): Promise<MatrixTimelineEvent>;
  startLiveLocation(input: StartLiveLocationInput): Promise<EventId>;
  updateLiveLocation(
    roomId: RoomId,
    beaconInfoEventId: EventId,
    lat: number,
    lon: number,
    uncertaintyMeters?: number
  ): Promise<void>;
  stopLiveLocation(roomId: RoomId): Promise<void>;
  createPoll(input: CreatePollInput): Promise<MatrixTimelineEvent>;
  votePoll(roomId: RoomId, pollEventId: EventId, answerIds: string[]): Promise<void>;
  endPoll(roomId: RoomId, pollEventId: EventId): Promise<void>;
  resolveMediaUrl(source: MediaSourceDescriptor): Promise<string | null>;
  editMessage(roomId: RoomId, eventId: EventId, newBody: string): Promise<void>;
  redactMessage(roomId: RoomId, eventId: EventId): Promise<void>;
  toggleReaction(roomId: RoomId, eventId: EventId, emoji: string): Promise<void>;
  toggleChecklistItem(roomId: RoomId, eventId: EventId, itemId: string): Promise<void>;
  togglePinEvent(roomId: RoomId, eventId: EventId): Promise<boolean>;

  /** Toggle a pack in Matrix account data (`m.image_pack.rooms`) */
  toggleImagePackEnabled(packRoomId: RoomId, stateKey: string): Promise<boolean>;
  /** Upload & save an imported sticker pack (MSC2545 private room in Live Mode, IndexedDB in Demo Mode) */
  saveImagePack(input: SaveImagePackInput): Promise<MatrixImagePack>;

  markRoomAsRead(roomId: RoomId): Promise<void>;
  markRoomAsUnread(roomId: RoomId): Promise<void>;
  toggleMuteRoom(roomId: RoomId): Promise<void>;
  togglePinRoom(roomId: RoomId): Promise<void>;
  toggleArchiveRoom(roomId: RoomId): Promise<void>;
  setRoomDraft(roomId: RoomId, draft: string): void;
  setContactNote(roomId: RoomId, note: string): void;
  createRoom(input: CreateRoomInput): Promise<MatrixRoom>;
  acceptInvite(roomId: RoomId): Promise<void>;
  declineInvite(roomId: RoomId): Promise<void>;
  /** `viaServers` route the join through servers that are in the room (from permalinks or space children) */
  joinRoom(roomIdOrAlias: string, viaServers?: string[]): Promise<RoomId>;
  leaveRoom?(roomId: RoomId): Promise<void>;
  inviteUser?(roomId: RoomId, userId: UserId): Promise<void>;
  kickUser?(roomId: RoomId, userId: UserId, reason?: string): Promise<void>;
  banUser?(roomId: RoomId, userId: UserId, reason?: string): Promise<void>;
  setRoomName?(roomId: RoomId, name: string): Promise<void>;
  setRoomTopic?(roomId: RoomId, topic: string): Promise<void>;
  setMyProfile?(input: { displayName?: string; avatarFile?: File }): Promise<void>;
  fetchUserProfile?(userId: UserId): Promise<Partial<MatrixUser> | null>;
  fetchUrlPreview?(url: string): Promise<MessageLinkPreview | null>;
  fetchRoomPreview?(roomIdOrAlias: string): Promise<MatrixRoomPreview | null>;
  /** Server-side Matrix message search (`POST /_matrix/client/v3/search`) for unencrypted rooms */
  searchServerMessages?(opts: {
    term: string;
    roomId?: RoomId;
    nextBatch?: string;
    limit?: number;
  }): Promise<ServerMessageSearchResult>;
  /** Searches the Matrix user directory and public rooms directory */
  searchDirectory?(term: string): Promise<{
    users: DirectoryUserResult[];
    rooms: MatrixRoomPreview[];
  }>;

  // Spaces (rendered as chat folders)
  /** Lists rooms of a space the user has not joined yet (lazy `GET /rooms/{roomId}/hierarchy`) */
  fetchSpaceRooms?(spaceId: RoomId): Promise<MatrixSpaceRoomPreview[]>;
  /** Joins a room discovered in a space, routing through the servers in its `m.space.child` event */
  joinSpaceRoom?(spaceId: RoomId, roomId: RoomId): Promise<void>;
  /** Leaves the space itself; the rooms inside are kept */
  leaveSpace?(spaceId: RoomId): Promise<void>;
  /** Sends `m.space.child` (and `m.space.parent` when permitted) linking a room to a space */
  addRoomToSpace?(spaceId: RoomId, roomId: RoomId): Promise<void>;
  /** Clears `via` on `m.space.child`, removing the room from the space */
  removeRoomFromSpace?(spaceId: RoomId, roomId: RoomId): Promise<void>;
  /** Creates a new `m.space` room */
  createSpace?(input: CreateSpaceInput): Promise<MatrixSpace>;

  // Knocks (join requests for knock / knock_restricted rooms)
  /** Knocks on a room; approval arrives later as a normal invite. `viaServers` route like on a join. */
  knockRoom?(roomIdOrAlias: string, opts?: { reason?: string; viaServers?: string[] }): Promise<void>;
  // Approving uses `inviteUser`, declining uses `kickUser` (both optional above)

  // Room upgrades (`POST /rooms/{roomId}/upgrade` + `m.room.tombstone`)
  /** Creates the replacement room and tombstones this one; resolves with the new room's ID */
  upgradeRoom?(roomId: RoomId, newVersion: string): Promise<RoomId>;
  /** Room versions the homeserver offers, to pick an upgrade target */
  fetchRoomVersions?(): Promise<{ default: string; available: RoomVersionInfo[] }>;

  // E2EE Cross-Signing, 4S Recovery Key & Interactive SAS Verification
  refreshSecurityStatus(): Promise<void>;
  unlockWithRecoveryKey(recoveryKeyOrPassphrase: string): Promise<{ restoredKeys: number }>;
  setupRecoveryKey(passphrase?: string): Promise<RecoveryKeySetupResult>;
  startSelfVerification(): Promise<void>;
  startUserVerification(userId: UserId, roomId: RoomId): Promise<void>;
  acceptVerification(): Promise<void>;
  confirmSasMatch(): Promise<void>;
  mismatchSas(): Promise<void>;
  cancelVerification(): Promise<void>;
  dismissVerification(): void;
}
