import { create } from 'zustand';
import { spaceFolderId, spaceIdOfFolder } from '../types/matrix';
import type {
  ActiveVerificationState,
  CreateRoomInput,
  CreateSpaceInput,
  DirectoryUserResult,
  EventId,
  FolderId,
  FontChoice,
  MatrixImagePack,
  MatrixImagePackRoomsAccountData,
  MatrixMessageContent,
  MatrixRoom,
  MatrixRoomInvite,
  MatrixRoomPreview,
  MatrixSpace,
  MatrixSpaceRoomPreview,
  MatrixStickerContent,
  MatrixTimelineEvent,
  MatrixUser,
  MediaSourceDescriptor,
  MessageLinkPreview,
  MessageMedia,
  RecoveryKeySetupOptions,
  RecoveryKeySetupResult,
  RoomId,
  RoomVersionInfo,
  SaveImagePackInput,
  SecurityStatus,
  SendAttachmentInput,
  ServerMessageSearchResult,
  ThemeMode,
  UserId,
} from '../types/matrix';
import type { SearchHasFilter } from '../utils/searchEngine';
import {
  loadScheduledMessages,
  saveScheduledMessages,
  type ScheduledMessage,
} from '../services/scheduledMessages';
import {
  DEFAULT_APPEARANCE,
  getFontMeta,
  isValidFont,
  isValidTheme,
} from '../config/appearance';
import { DEMO_ONLY, LIVE_ONLY } from '../config/hosting';
import type { MatrixClientAdapter, MatrixSnapshot, SyncState } from '../services/matrixAdapter';
import {
  clearMatrixSession,
  loadMatrixSession,
  saveMatrixSession,
  type MatrixSession,
} from '../services/sessionStorage';
import { logoutMatrixSession } from '../services/matrixAuth';
import {
  isValidStickerSuggestMode,
  type StickerSuggestMode,
} from '../utils/emojiStickers';
import type { SkinTone } from '../utils/emojiCatalog';
import {
  loadSavedGifs,
  persistSavedGifs,
  type SavedGifItem,
} from '../services/gifService';
import {
  loadNotificationPrefs,
  saveNotificationPrefs,
  type NotificationPrefs,
} from '../services/notifications';
import { watchDevicePosition } from '../services/deviceLocation';
import { isKeptAsNotSent, sendErrorReason } from '../services/sendFailure';
import { loadChatPrefs, saveChatPrefs, type ChatPrefs } from '../services/chatPrefs';
import { haptic, setHapticsEnabled } from '../services/haptics';
import { classifyBridgedContact } from '../utils/bridgedAccounts';
import type { MapTarget } from '../utils/location';
import { revealTimelineEvent } from '../utils/timelineNavigator';

const APPEARANCE_STORAGE_KEY = 'neogram:appearance:v1';
const RECENT_STICKERS_KEY = 'neogram:recentStickers:v1';
const RECENT_EMOJIS_KEY = 'neogram:recentEmojis:v1';
const EMOJI_SKIN_TONE_KEY = 'neogram:emojiSkinTone:v1';
const STICKER_SUGGEST_MODE_KEY = 'neogram:stickerSuggestMode:v1';

function loadRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_EMOJIS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveRecentEmojis(list: string[]) {
  try {
    localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

function loadEmojiSkinTone(): SkinTone {
  try {
    const raw = Number(localStorage.getItem(EMOJI_SKIN_TONE_KEY));
    if (raw >= 0 && raw <= 5 && Number.isInteger(raw)) return raw as SkinTone;
  } catch {
    // ignore
  }
  return 0;
}

function saveEmojiSkinTone(tone: SkinTone) {
  try {
    localStorage.setItem(EMOJI_SKIN_TONE_KEY, String(tone));
  } catch {
    // ignore
  }
}

function loadStickerSuggestMode(): StickerSuggestMode {
  try {
    const raw = localStorage.getItem(STICKER_SUGGEST_MODE_KEY);
    return isValidStickerSuggestMode(raw) ? raw : 'all';
  } catch {
    return 'all';
  }
}

function saveStickerSuggestMode(mode: StickerSuggestMode) {
  try {
    localStorage.setItem(STICKER_SUGGEST_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

function loadRecentStickers(): MatrixStickerContent[] {
  try {
    const raw = localStorage.getItem(RECENT_STICKERS_KEY);
    return raw ? (JSON.parse(raw) as MatrixStickerContent[]) : [];
  } catch {
    return [];
  }
}

function saveRecentStickers(list: MatrixStickerContent[]) {
  try {
    localStorage.setItem(RECENT_STICKERS_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

interface StoredAppearance {
  theme: ThemeMode;
  fontFamily: FontChoice;
  messageFontSize: number;
  bubbleRadius: number;
  showWallpaper: boolean;
}

function loadInitialAppearance(): StoredAppearance {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredAppearance>;
      return {
        theme: isValidTheme(parsed.theme) ? parsed.theme : DEFAULT_APPEARANCE.theme,
        fontFamily: isValidFont(parsed.fontFamily) ? parsed.fontFamily : DEFAULT_APPEARANCE.fontFamily,
        messageFontSize:
          typeof parsed.messageFontSize === 'number'
            ? Math.min(18, Math.max(13, parsed.messageFontSize))
            : DEFAULT_APPEARANCE.messageFontSize,
        bubbleRadius:
          typeof parsed.bubbleRadius === 'number'
            ? Math.min(22, Math.max(6, parsed.bubbleRadius))
            : DEFAULT_APPEARANCE.bubbleRadius,
        showWallpaper:
          typeof parsed.showWallpaper === 'boolean'
            ? parsed.showWallpaper
            : DEFAULT_APPEARANCE.showWallpaper,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_APPEARANCE };
}

function applyAppearanceToDom(a: StoredAppearance) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', a.theme);
  root.setAttribute('data-wallpaper', a.showWallpaper ? 'on' : 'off');
  root.style.setProperty('--font-sans', getFontMeta(a.fontFamily).cssFamily);
  root.style.setProperty('--msg-font-size', `${a.messageFontSize}px`);
  root.style.setProperty('--bubble-radius', `${a.bubbleRadius}px`);
}

function persistAppearance(a: StoredAppearance) {
  applyAppearanceToDom(a);
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(a));
  } catch {
    // ignore storage errors
  }
}

const RECENT_SEARCHES_STORAGE_KEY = 'neogram:recentSearches:v1';

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .slice(0, 8);
  } catch {
    return [];
  }
}

function persistRecentSearches(items: string[]) {
  try {
    localStorage.setItem(RECENT_SEARCHES_STORAGE_KEY, JSON.stringify(items.slice(0, 8)));
  } catch {
    // ignore storage errors
  }
}

export type GlobalSearchTab = 'chats' | 'messages' | 'media' | 'files' | 'links';

export interface ContextMenuState {
  kind: 'message' | 'room' | 'space';
  x: number;
  y: number;
  roomId: RoomId;
  eventId?: EventId;
}

export interface SpaceRoomPreviewState {
  status: 'loading' | 'ready' | 'error';
  rooms: MatrixSpaceRoomPreview[];
  /** `Date.now()` of the last successful fetch; used to refresh stale hierarchies */
  loadedAt: number;
}

export interface LightboxGalleryItem {
  /** The image, or for a video its poster (empty when it has none) */
  url: string;
  caption: string;
  senderName: string;
  timestamp: number;
  filename: string;
  /** Set for a video: the viewer downloads it itself, showing how far it has come */
  video?: MessageMedia;
}

export interface LightboxImage extends LightboxGalleryItem {
  gallery?: LightboxGalleryItem[];
  index?: number;
}

export interface ToastNotice {
  id: number;
  message: string;
}

export interface VoiceMemoDraft {
  blob: Blob | null;
  previewUrl?: string;
  mimeType: string;
  ext: string;
  durationSec: number;
  waveform: number[];
}

export interface PendingAttachment {
  id: string;
  file: File;
  filename: string;
  mimeType: string;
  kind: 'image' | 'video' | 'audio' | 'file';
  previewUrl?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  isVoice?: boolean;
  isGif?: boolean;
  isVideoNote?: boolean;
  spoiler?: boolean;
  thumbnailBlob?: Blob;
  thumbnailMimeType?: string;
  thumbnailWidth?: number;
  thumbnailHeight?: number;
  thumbnailPreviewUrl?: string;
}

export interface PreviewingFile {
  name: string;
  mimeType: string;
  sizeBytes?: number;
  url: string;
  encrypted?: boolean;
}

/**
 * What another app shared into Neogram through the system share sheet (src/services/shareTarget.ts).
 * ShareTargetModal asks which chat it goes to; that chat's composer then takes the files and text
 * as a draft, for the user to add to and send.
 */
export interface IncomingShare {
  files: File[];
  text: string;
  /** Set once a chat is picked; its composer picks the share up from here */
  targetRoomId?: RoomId;
}

export interface MyLiveShare {
  roomId: RoomId;
  beaconInfoEventId: EventId;
  expiresAt: number;
  description?: string;
}

interface ChatState {
  // Snapshot from active MatrixClientAdapter
  currentUserId: UserId;
  homeserverUrl: string;
  adapterMode: 'mock' | 'live';
  syncState: SyncState;
  syncError?: string;
  cryptoReady: boolean;
  security: SecurityStatus;
  activeVerification: ActiveVerificationState | null;
  session: MatrixSession | null;
  users: Record<UserId, MatrixUser>;
  rooms: MatrixRoom[];
  invites: MatrixRoomInvite[];
  /** Joined Matrix spaces, rendered as Telegram-style chat folders */
  spaces: MatrixSpace[];
  /** Rooms of a space the user has not joined yet, fetched lazily per space folder */
  spaceRoomPreviews: Record<RoomId, SpaceRoomPreviewState>;
  joiningSpaceRoomId: RoomId | null;
  timelines: Record<RoomId, MatrixTimelineEvent[]>;
  resolvedEvents: Record<EventId, MatrixTimelineEvent>;
  imagePacks: MatrixImagePack[];
  enabledPackRooms: MatrixImagePackRoomsAccountData;
  recentStickers: MatrixStickerContent[];
  savedGifs: SavedGifItem[];
  recentEmojis: string[];
  emojiSkinTone: SkinTone;
  stickerSuggestMode: StickerSuggestMode;

  // Navigation & layout
  theme: ThemeMode;
  fontFamily: FontChoice;
  messageFontSize: number;
  bubbleRadius: number;
  showWallpaper: boolean;
  activeFolder: FolderId;
  activeRoomId: RoomId | null;
  activeThreadRootId: EventId | null;
  activeTopicByRoom: Record<string, string>;
  activeSavedTag: string | null;
  showArchived: boolean;
  mobileView: 'list' | 'chat';
  /**
   * How the phone layout got to mobileView, for its slide: a chat pushed in from the right, the list
   * coming back, or none (the iOS swipe-back gesture animates by itself, and the first screen does not)
   */
  mobileNav: 'push' | 'pop' | 'none';

  // Drawers & overlays
  leftDrawerOpen: boolean;
  infoDrawerOpen: boolean;
  newChatOpen: boolean;
  /** Space a newly created chat gets added to (set when starting a new chat from inside a space folder) */
  newChatSpaceId: RoomId | null;
  /** Tab the New Chat dialog opens on when launched from a specific entry point (drawer, space folder) */
  newChatMode: 'group' | 'space' | null;
  /** Space targeted by the "Add existing chat" picker */
  addToSpaceTarget: RoomId | null;
  /** Room the user is about to knock on (ask to join), with the servers to route through */
  knockTarget: {
    roomId: RoomId;
    name: string;
    avatarColor: number;
    avatarMxcUrl?: string;
    viaServers: string[];
  } | null;
  /** Room link the user is about to join, waiting for confirmation */
  roomLinkTarget: {
    roomIdOrAlias: string;
    eventId?: EventId;
    viaServers: string[];
  } | null;
  /** A jump to one message is still on its way into a freshly opened room */
  pendingRoomJump: { roomId: RoomId; eventId: EventId } | null;
  /** Room whose pending knocks are being reviewed */
  joinRequestRoomId: RoomId | null;
  /** Room being upgraded (picks the new room version) */
  upgradeTargetId: RoomId | null;
  /** Versions the homeserver offers, loaded when the upgrade dialog first opens */
  roomVersions: { default: string; available: RoomVersionInfo[] } | null;
  appearanceOpen: boolean;
  storageUsageOpen: boolean;
  settingsOpen: boolean;
  loginModalOpen: boolean;
  securityModalOpen: boolean;
  shortcutsOpen: boolean;
  videoNoteRecorderOpen: boolean;
  telegramImportOpen: boolean;
  telegramImportInitialInput: string;
  inspectingPack: { roomId: RoomId; stateKey: string } | null;
  viewingUserId: UserId | null;
  viewingUserRoomId: RoomId | null;
  lightbox: LightboxImage | null;
  previewingFile: PreviewingFile | null;
  pendingDelete: { roomId: RoomId; eventIds: EventId[] } | null;
  pendingForward: { sourceRoomId: RoomId; eventIds: EventId[] } | null;
  incomingShare: IncomingShare | null;
  notificationPrefs: NotificationPrefs;
  chatPrefs: ChatPrefs;
  /** The reaction just tapped, for a moment, so its pill can bounce */
  justReacted: { eventId: EventId; emoji: string } | null;
  contextMenu: ContextMenuState | null;
  /** The choice of map to open a shared location in, at the point that was tapped */
  mapMenu: (MapTarget & { x: number; y: number }) | null;

  // Search
  globalSearchQuery: string;
  globalSearchTab: GlobalSearchTab;
  globalSearchFocusNonce: number;
  recentSearches: string[];
  inChatSearchOpen: boolean;
  inChatSearchQuery: string;
  inChatSearchSenderId: UserId | null;
  inChatSearchDate: string;
  inChatSearchHas: SearchHasFilter | null;
  inChatSearchFilterOnly: boolean;
  inChatSearchFocusNonce: number;
  /** Matching eventIds in the active chat ordered newest-first (`[newest, ..., oldest]`) */
  inChatMatchIds: EventId[];
  inChatMatchIndex: number;

  // Composer & selection
  replyToEventId: EventId | null;
  replyQuoteText: string | null;
  editingEventId: EventId | null;
  selectedEventIds: EventId[];
  highlightedEventId: EventId | null;
  pendingAttachments: PendingAttachment[];
  /** Messages written now, to go out later (src/services/scheduledMessages.ts) */
  scheduledMessages: ScheduledMessage[];
  voiceDraftByRoom: Record<string, VoiceMemoDraft | null>;
  myLiveShare: MyLiveShare | null;

  // Toast
  toast: ToastNotice | null;

  // Actions
  setTheme: (theme: ThemeMode) => void;
  setFontFamily: (fontFamily: FontChoice) => void;
  setMessageFontSize: (size: number) => void;
  setBubbleRadius: (radius: number) => void;
  setShowWallpaper: (show: boolean) => void;
  setStickerSuggestMode: (mode: StickerSuggestMode) => void;
  recordRecentEmoji: (emoji: string) => void;
  setEmojiSkinTone: (tone: SkinTone) => void;
  resetAppearance: () => void;
  setActiveFolder: (folder: FolderId) => void;
  loadSpaceRooms: (spaceId: RoomId) => Promise<void>;
  joinSpaceRoom: (spaceId: RoomId, roomId: RoomId) => Promise<void>;
  leaveSpace: (spaceId: RoomId) => Promise<void>;
  addRoomToSpace: (spaceId: RoomId, roomId: RoomId) => Promise<void>;
  removeRoomFromSpace: (spaceId: RoomId, roomId: RoomId) => Promise<void>;
  createSpace: (input: CreateSpaceInput) => Promise<void>;

  // Knocks (join requests) and room upgrades
  setKnockTarget: (
    target: { roomId: RoomId; name: string; avatarColor: number; avatarMxcUrl?: string; viaServers: string[] } | null,
  ) => void;
  knockRoom: (roomIdOrAlias: string, opts?: { reason?: string; viaServers?: string[] }) => Promise<void>;
  setRoomLinkTarget: (
    target: { roomIdOrAlias: string; eventId?: EventId; viaServers: string[] } | null,
  ) => void;
  /** Opens a room and scrolls to one of its messages; read receipts wait until the jump lands */
  openRoomAtEvent: (roomId: RoomId, eventId: EventId, topicId?: string) => void;
  /** Retracts the user's own knock (a leave) */
  cancelKnock: (roomId: RoomId) => Promise<void>;
  /** Lets someone who knocked in by inviting them */
  approveKnock: (roomId: RoomId, userId: UserId) => Promise<void>;
  /** Turns someone who knocked away by kicking them */
  declineKnock: (roomId: RoomId, userId: UserId) => Promise<void>;
  setJoinRequestRoomId: (roomId: RoomId | null) => void;
  /** Joins (or opens) the room that replaced an upgraded one */
  openUpgradedRoom: (roomId: RoomId) => Promise<void>;
  setUpgradeTargetId: (roomId: RoomId | null) => void;
  loadRoomVersions: () => Promise<void>;
  /** Upgrades the room; resolves with the replacement room's ID, or null when it failed */
  upgradeRoom: (roomId: RoomId, newVersion: string) => Promise<RoomId | null>;
  setNewChatSpaceId: (spaceId: RoomId | null) => void;
  setNewChatMode: (mode: 'group' | 'space' | null) => void;
  setAddToSpaceTarget: (spaceId: RoomId | null) => void;
  selectRoom: (roomId: RoomId, topicId?: string) => void;
  openThread: (rootEventId: EventId | null) => void;
  setActiveTopic: (roomId: RoomId, topicId: string) => void;
  setActiveSavedTag: (tag: string | null) => void;
  setShowArchived: (show: boolean) => void;
  /** Without nav, a chat slides in and the list slides back */
  setMobileView: (view: 'list' | 'chat', nav?: 'push' | 'pop' | 'none') => void;

  setLeftDrawerOpen: (open: boolean) => void;
  setInfoDrawerOpen: (open: boolean) => void;
  setNewChatOpen: (open: boolean) => void;
  setAppearanceOpen: (open: boolean) => void;
  setStorageUsageOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setLoginModalOpen: (open: boolean) => void;
  setSecurityModalOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setVideoNoteRecorderOpen: (open: boolean) => void;
  openTelegramImport: (initialInput?: string) => void;
  closeTelegramImport: () => void;
  setSession: (session: MatrixSession) => void;
  signOutSession: () => Promise<void>;
  switchToDemoMode: () => void;
  resumeLiveSession: () => void;
  notifyTyping: (roomId: RoomId, typing: boolean) => void;
  loadMoreMessages: (roomId: RoomId) => Promise<boolean>;
  setInspectingPack: (pack: { roomId: RoomId; stateKey: string } | null) => void;
  openUserProfile: (userId: UserId, roomId?: RoomId) => void;
  closeUserProfile: () => void;
  setLightbox: (img: LightboxImage | null) => void;
  setPreviewingFile: (file: PreviewingFile | null) => void;
  openContextMenu: (menu: ContextMenuState | null) => void;
  setMapMenu: (menu: ChatState['mapMenu']) => void;

  setGlobalSearchQuery: (q: string) => void;
  setGlobalSearchTab: (tab: GlobalSearchTab) => void;
  focusGlobalSearch: () => void;
  addRecentSearch: (q: string) => void;
  removeRecentSearch: (q: string) => void;
  clearRecentSearches: () => void;
  setInChatSearchOpen: (open: boolean) => void;
  setInChatSearchQuery: (q: string) => void;
  setInChatSearchSenderId: (userId: UserId | null) => void;
  setInChatSearchDate: (dateIso: string) => void;
  setInChatSearchHas: (has: SearchHasFilter | null) => void;
  setInChatSearchFilterOnly: (filterOnly: boolean) => void;
  setInChatMatches: (matchIds: EventId[]) => void;
  stepInChatMatch: (delta: number) => void;
  clearInChatSearchFilters: () => void;
  searchServerMessages: (opts: {
    term: string;
    roomId?: RoomId;
    nextBatch?: string;
    limit?: number;
  }) => Promise<ServerMessageSearchResult>;
  searchDirectory: (term: string) => Promise<{
    users: DirectoryUserResult[];
    rooms: MatrixRoomPreview[];
  }>;

  setReplyTo: (eventId: EventId | null, quoteText?: string | null) => void;
  setEditingEvent: (eventId: EventId | null) => void;
  toggleSelectEvent: (eventId: EventId) => void;
  clearSelection: () => void;
  jumpToEvent: (eventId: EventId) => void;
  stageAttachments: (items: PendingAttachment[]) => void;
  removePendingAttachment: (id: string) => void;
  clearPendingAttachments: () => void;
  setVoiceDraft: (roomId: RoomId, draft: VoiceMemoDraft | null) => void;
  showToast: (message: string) => void;

  // Adapter-backed mutations
  sendMessage: (content: MatrixMessageContent) => Promise<void>;
  scheduleMessage: (input: { roomId: RoomId; content: MatrixMessageContent; preview: string; sendAt: number }) => void;
  cancelScheduledMessage: (id: string) => void;
  /** Sends what is due by now; returns how many went out */
  sendDueScheduledMessages: () => Promise<number>;
  sendSticker: (sticker: MatrixStickerContent) => Promise<void>;
  saveGif: (gif: SavedGifItem) => void;
  removeSavedGif: (id: string) => void;
  sendGif: (gif: SavedGifItem) => Promise<void>;
  sendAttachment: (input: Omit<SendAttachmentInput, 'roomId' | 'replyToEventId' | 'topicId'>) => Promise<void>;
  startLiveLocation: (params: {
    durationMs: number;
    description?: string;
    lat: number;
    lon: number;
    uncertaintyMeters?: number;
  }) => Promise<void>;
  stopLiveLocation: (roomId?: RoomId) => Promise<void>;
  createPoll: (params: {
    question: string;
    answers: string[];
    kind: 'disclosed' | 'undisclosed';
    maxSelections?: number;
  }) => Promise<void>;
  votePoll: (roomId: RoomId, pollEventId: EventId, answerIds: string[]) => Promise<void>;
  endPoll: (roomId: RoomId, pollEventId: EventId) => Promise<void>;
  resolveMediaUrl: (source: MediaSourceDescriptor) => Promise<string | null>;
  fetchUrlPreview: (url: string) => Promise<MessageLinkPreview | null>;
  fetchRoomPreview: (roomIdOrAlias: string) => Promise<MatrixRoomPreview | null>;
  toggleImagePackEnabled: (packRoomId: RoomId, stateKey: string) => Promise<void>;
  saveImagePack: (input: SaveImagePackInput) => Promise<MatrixImagePack>;
  saveEdit: (eventId: EventId, newBody: string) => Promise<void>;
  deleteMessage: (roomId: RoomId, eventId: EventId) => Promise<void>;
  resendMessage: (roomId: RoomId, eventId: EventId) => Promise<void>;
  discardMessage: (roomId: RoomId, eventId: EventId) => Promise<void>;
  deleteSelectedMessages: () => Promise<void>;
  requestDeleteMessages: (roomId: RoomId, eventIds: EventId[]) => void;
  cancelPendingDelete: () => void;
  confirmPendingDelete: () => Promise<void>;
  openForwardModal: (sourceRoomId: RoomId, eventIds: EventId[]) => void;
  closeForwardModal: () => void;
  setIncomingShare: (share: IncomingShare | null) => void;
  /** Sends the incoming share to a chat: opens it, and its composer takes the share as a draft */
  shareIntoRoom: (roomId: RoomId) => void;
  forwardMessagesToRooms: (
    targetRoomIds: RoomId[],
    options?: { hideSender?: boolean }
  ) => Promise<void>;
  forwardMessagesToRoom: (
    targetRoomId: RoomId,
    options?: { hideSender?: boolean }
  ) => Promise<void>;
  forwardSelectedMessages: (targetRoomId: RoomId) => Promise<void>;
  setNotificationPrefs: (patch: Partial<NotificationPrefs>) => void;
  setChatPrefs: (patch: Partial<ChatPrefs>) => void;
  toggleReaction: (roomId: RoomId, eventId: EventId, emoji: string) => Promise<void>;
  toggleChecklistItem: (roomId: RoomId, eventId: EventId, itemId: string) => Promise<void>;
  togglePinEvent: (roomId: RoomId, eventId: EventId) => Promise<void>;
  toggleMuteRoom: (roomId: RoomId) => Promise<void>;
  togglePinRoom: (roomId: RoomId) => Promise<void>;
  toggleArchiveRoom: (roomId: RoomId) => Promise<void>;
  markRoomReadUnread: (roomId: RoomId, read: boolean) => Promise<void>;
  setRoomDraft: (roomId: RoomId, draft: string) => void;
  setContactNote: (roomId: RoomId, note: string) => void;
  createRoom: (input: CreateRoomInput) => Promise<void>;
  acceptInvite: (roomId: RoomId) => Promise<void>;
  declineInvite: (roomId: RoomId) => Promise<void>;
  joinRoom: (roomIdOrAlias: string, viaServers?: string[], eventId?: EventId) => Promise<void>;
  leaveRoom: (roomId: RoomId) => Promise<void>;
  inviteUser: (roomId: RoomId, userId: UserId) => Promise<void>;
  kickUser: (roomId: RoomId, userId: UserId, reason?: string) => Promise<void>;
  banUser: (roomId: RoomId, userId: UserId, reason?: string) => Promise<void>;
  setRoomName: (roomId: RoomId, name: string) => Promise<void>;
  setRoomTopic: (roomId: RoomId, topic: string) => Promise<void>;
  setMyProfile: (input: { displayName?: string; avatarFile?: File }) => Promise<void>;
  openOrStartDm: (userId: UserId) => Promise<void>;

  // E2EE Cross-Signing, 4S Recovery Key & SAS Verification
  refreshSecurityStatus: () => Promise<void>;
  unlockWithRecoveryKey: (keyOrPassphrase: string) => Promise<{ restoredKeys: number }>;
  setupRecoveryKey: (options?: RecoveryKeySetupOptions) => Promise<RecoveryKeySetupResult>;
  startSelfVerification: () => Promise<void>;
  startUserVerification: (userId: UserId, roomId: RoomId) => Promise<void>;
  acceptVerification: () => Promise<void>;
  confirmSasMatch: () => Promise<void>;
  mismatchSas: () => Promise<void>;
  cancelVerification: () => Promise<void>;
  dismissVerification: () => void;
}

const initialAppearance = loadInitialAppearance();
// A session left behind by a full build on the same origin must not bring the live adapter up
const initialSession = DEMO_ONLY ? null : loadMatrixSession();
applyAppearanceToDom(initialAppearance);

/** A space's room list is re-fetched when its folder is reopened after this long */
const SPACE_ROOMS_TTL_MS = 60_000;

const EMPTY_SECURITY: SecurityStatus = {
  deviceId: initialSession?.deviceId ?? '',
  deviceVerified: false,
  crossSigningReady: false,
  crossSigningKeysOnDevice: false,
  secretStorageReady: false,
  keyBackupEnabled: false,
  devices: [],
};

const EMPTY_BOOT_SNAPSHOT: MatrixSnapshot = {
  currentUserId: (initialSession?.userId ?? '@me:neogram.local') as UserId,
  homeserverUrl: initialSession?.baseUrl ?? 'https://matrix.org',
  syncState: initialSession ? 'connecting' : 'idle',
  cryptoReady: false,
  security: EMPTY_SECURITY,
  activeVerification: null,
  users: {},
  rooms: [],
  invites: [],
  spaces: [],
  timelines: {},
  resolvedEvents: {},
  imagePacks: [],
  enabledPackRooms: { rooms: {} },
};

const notReady = () => Promise.reject(new Error('Matrix adapter is still initializing.'));

const BOOT_ADAPTER: MatrixClientAdapter = {
  mode: initialSession ? 'live' : 'mock',
  getSnapshot: () => EMPTY_BOOT_SNAPSHOT,
  subscribe: () => () => {},
  sendMessage: notReady,
  sendSticker: notReady,
  sendAttachment: notReady,
  startLiveLocation: notReady,
  updateLiveLocation: async () => {},
  stopLiveLocation: async () => {},
  createPoll: notReady,
  votePoll: async () => {},
  endPoll: async () => {},
  resolveMediaUrl: async () => null,
  editMessage: async () => {},
  redactMessage: async () => {},
  resendMessage: async () => {},
  discardMessage: async () => {},
  toggleReaction: async () => {},
  toggleChecklistItem: async () => {},
  togglePinEvent: async () => false,
  toggleImagePackEnabled: async () => false,
  saveImagePack: notReady,
  markRoomAsRead: async () => {},
  markRoomAsUnread: async () => {},
  toggleMuteRoom: async () => {},
  togglePinRoom: async () => {},
  toggleArchiveRoom: async () => {},
  setRoomDraft: () => {},
  setContactNote: () => {},
  createRoom: notReady,
  acceptInvite: async () => {},
  declineInvite: async () => {},
  joinRoom: notReady,
  refreshSecurityStatus: async () => {},
  unlockWithRecoveryKey: notReady,
  setupRecoveryKey: notReady,
  startSelfVerification: async () => {},
  startUserVerification: async () => {},
  acceptVerification: async () => {},
  confirmSasMatch: async () => {},
  mismatchSas: async () => {},
  cancelVerification: async () => {},
  dismissVerification: () => {},
};

/** Where a sign-in-only build (LIVE_ONLY) lands after signing out: no chats until the next sign-in */
const SIGNED_OUT_ADAPTER: MatrixClientAdapter = (() => {
  const snapshot: MatrixSnapshot = {
    ...EMPTY_BOOT_SNAPSHOT,
    currentUserId: '@me:neogram.local' as UserId,
    syncState: 'idle',
    security: { ...EMPTY_SECURITY, deviceId: '' },
  };
  return { ...BOOT_ADAPTER, mode: 'mock', getSnapshot: () => snapshot };
})();

let activeAdapter: MatrixClientAdapter = BOOT_ADAPTER;
let unsubscribeAdapter: (() => void) | null = null;
let adapterMountSeq = 0;
let toastTimer: number | undefined;
let highlightTimer: number | undefined;
let stopPositionWatch: (() => void) | null = null;
let liveExpiryTimer: number | null = null;
let demoWalkTimer: number | null = null;
let lastGeoPushTs = 0;

function stopGeoWatchers() {
  stopPositionWatch?.();
  stopPositionWatch = null;
  if (liveExpiryTimer !== null) {
    window.clearTimeout(liveExpiryTimer);
    liveExpiryTimer = null;
  }
  if (demoWalkTimer !== null) {
    window.clearInterval(demoWalkTimer);
    demoWalkTimer = null;
  }
}

/** Matches the stylesheet's single-pane breakpoint, where the chat list and a chat take turns */
export const PHONE_LAYOUT_QUERY = '(max-width: 780px)';

export const useChatStore = create<ChatState>((set, get) => {
  const applySnapshot = (snap: MatrixSnapshot, mode: 'mock' | 'live') => {
    const prevActive = get().activeRoomId;
    const stillExists = prevActive && snap.rooms.some((r) => r.roomId === prevActive);
    const nextRoom = stillExists
      ? snap.rooms.find((r) => r.roomId === prevActive)
      : snap.rooms.find((r) => !r.archived) ?? snap.rooms[0];
    const nextActiveRoomId = nextRoom?.roomId ?? null;
    const nextTopics = { ...get().activeTopicByRoom };
    if (nextRoom?.topics && nextRoom.topics.length > 0 && !nextTopics[nextRoom.roomId]) {
      nextTopics[nextRoom.roomId] = nextRoom.topics[0].id;
    }
    // A space folder disappears once the user leaves (or is removed from) that space
    const prevFolder = get().activeFolder;
    const activeSpaceId = spaceIdOfFolder(prevFolder);
    const nextFolder =
      activeSpaceId && !snap.spaces.some((s) => s.roomId === activeSpaceId) ? 'all' : prevFolder;

    set({
      currentUserId: snap.currentUserId,
      homeserverUrl: snap.homeserverUrl,
      adapterMode: mode,
      syncState: snap.syncState,
      syncError: snap.syncError,
      cryptoReady: snap.cryptoReady,
      security: snap.security,
      activeVerification: snap.activeVerification,
      users: snap.users,
      rooms: snap.rooms,
      invites: snap.invites,
      spaces: snap.spaces,
      timelines: snap.timelines,
      resolvedEvents: snap.resolvedEvents ?? {},
      imagePacks: snap.imagePacks,
      enabledPackRooms: snap.enabledPackRooms,
      activeRoomId: nextActiveRoomId,
      activeTopicByRoom: nextTopics,
      ...(nextFolder !== prevFolder ? { activeFolder: nextFolder } : {}),
    });
    // Auto-surface incoming device/user SAS verification requests
    if (snap.activeVerification?.stage === 'incoming') {
      set({ securityModalOpen: true });
    }
  };

  const mountAdapter = (next: MatrixClientAdapter, startIfLive = true) => {
    if (unsubscribeAdapter) {
      unsubscribeAdapter();
      unsubscribeAdapter = null;
    }
    if (activeAdapter !== next && activeAdapter.mode === 'live') {
      activeAdapter.stop?.();
    }
    activeAdapter = next;
    unsubscribeAdapter = next.subscribe((snap) => applySnapshot(snap, next.mode));
    applySnapshot(next.getSnapshot(), next.mode);
    if (startIfLive && next.start) {
      void next.start();
    }
  };

  const mountLiveAdapter = async (session: MatrixSession) => {
    if (DEMO_ONLY) return;
    const seq = ++adapterMountSeq;
    const { MatrixJsSdkAdapter } = await import('../services/matrixJsSdkAdapter');
    if (seq !== adapterMountSeq) return;
    mountAdapter(new MatrixJsSdkAdapter(session), true);
  };

  const mountDemoAdapter = async (selectDefaultRoom = false) => {
    const seq = ++adapterMountSeq;
    const { defaultMatrixAdapter } = await import('../services/mockMatrixAdapter');
    if (seq !== adapterMountSeq) return;
    mountAdapter(defaultMatrixAdapter, false);
    if (selectDefaultRoom) {
      const firstRoom = defaultMatrixAdapter.getSnapshot().rooms.find((r) => !r.archived);
      if (firstRoom) {
        set({ activeRoomId: firstRoom.roomId, activeFolder: 'all', showArchived: false });
      }
    }
  };

  // Lazily boot only the active transport (Live Matrix SDK adapter OR Demo mock adapter). Without a
  // session a sign-in-only build keeps the empty boot adapter and waits at the sign-in form
  queueMicrotask(() => {
    if (initialSession) {
      void mountLiveAdapter(initialSession);
    } else if (!LIVE_ONLY) {
      void mountDemoAdapter(true);
    }
  });

  const updateAppearance = (patch: Partial<StoredAppearance>) => {
    const s = get();
    const next: StoredAppearance = {
      theme: patch.theme ?? s.theme,
      fontFamily: patch.fontFamily ?? s.fontFamily,
      messageFontSize: patch.messageFontSize ?? s.messageFontSize,
      bubbleRadius: patch.bubbleRadius ?? s.bubbleRadius,
      showWallpaper: patch.showWallpaper ?? s.showWallpaper,
    };
    persistAppearance(next);
    set(next);
  };

  return {
    currentUserId: EMPTY_BOOT_SNAPSHOT.currentUserId,
    homeserverUrl: EMPTY_BOOT_SNAPSHOT.homeserverUrl,
    adapterMode: initialSession ? 'live' : 'mock',
    syncState: EMPTY_BOOT_SNAPSHOT.syncState,
    syncError: EMPTY_BOOT_SNAPSHOT.syncError,
    cryptoReady: EMPTY_BOOT_SNAPSHOT.cryptoReady,
    security: EMPTY_BOOT_SNAPSHOT.security,
    activeVerification: EMPTY_BOOT_SNAPSHOT.activeVerification,
    session: initialSession,
    users: EMPTY_BOOT_SNAPSHOT.users,
    rooms: EMPTY_BOOT_SNAPSHOT.rooms,
    invites: EMPTY_BOOT_SNAPSHOT.invites,
    spaces: EMPTY_BOOT_SNAPSHOT.spaces,
    spaceRoomPreviews: {},
    joiningSpaceRoomId: null,
    timelines: EMPTY_BOOT_SNAPSHOT.timelines,
    resolvedEvents: EMPTY_BOOT_SNAPSHOT.resolvedEvents ?? {},
    imagePacks: EMPTY_BOOT_SNAPSHOT.imagePacks,
    enabledPackRooms: EMPTY_BOOT_SNAPSHOT.enabledPackRooms,
    recentStickers: loadRecentStickers(),
    savedGifs: loadSavedGifs(),
    recentEmojis: loadRecentEmojis(),
    emojiSkinTone: loadEmojiSkinTone(),
    stickerSuggestMode: loadStickerSuggestMode(),

    theme: initialAppearance.theme,
    fontFamily: initialAppearance.fontFamily,
    messageFontSize: initialAppearance.messageFontSize,
    bubbleRadius: initialAppearance.bubbleRadius,
    showWallpaper: initialAppearance.showWallpaper,
    activeFolder: 'all',
    activeRoomId: null,
    activeThreadRootId: null,
    activeTopicByRoom: {},
    activeSavedTag: null,
    showArchived: false,
    // Phones and narrow windows open on the chat list, as Telegram does; wider layouts resume in a chat.
    // 780px is the breakpoint where the stylesheet switches to the single-pane layout.
    mobileView: window.matchMedia(PHONE_LAYOUT_QUERY).matches ? 'list' : 'chat',
    mobileNav: 'none',

    leftDrawerOpen: false,
    infoDrawerOpen: false,
    newChatOpen: false,
    newChatSpaceId: null,
    newChatMode: null,
    addToSpaceTarget: null,
    knockTarget: null,
    roomLinkTarget: null,
    pendingRoomJump: null,
    joinRequestRoomId: null,
    upgradeTargetId: null,
    roomVersions: null,
    appearanceOpen: false,
    storageUsageOpen: false,
    settingsOpen: false,
    loginModalOpen: LIVE_ONLY && !initialSession,
    securityModalOpen: false,
    shortcutsOpen: false,
    videoNoteRecorderOpen: false,
    telegramImportOpen: false,
    telegramImportInitialInput: '',
    inspectingPack: null,
    viewingUserId: null,
    viewingUserRoomId: null,
    lightbox: null,
    previewingFile: null,
    pendingDelete: null,
    pendingForward: null,
    incomingShare: null,
    notificationPrefs: loadNotificationPrefs(),
    chatPrefs: loadChatPrefs(),
    justReacted: null,
    contextMenu: null,
    mapMenu: null,

    globalSearchQuery: '',
    globalSearchTab: 'chats',
    globalSearchFocusNonce: 0,
    recentSearches: loadRecentSearches(),
    inChatSearchOpen: false,
    inChatSearchQuery: '',
    inChatSearchSenderId: null,
    inChatSearchDate: '',
    inChatSearchHas: null,
    inChatSearchFilterOnly: false,
    inChatSearchFocusNonce: 0,
    inChatMatchIds: [],
    inChatMatchIndex: 0,

    replyToEventId: null,
    replyQuoteText: null,
    editingEventId: null,
    selectedEventIds: [],
    highlightedEventId: null,
    pendingAttachments: [],
    scheduledMessages: loadScheduledMessages(),
    voiceDraftByRoom: {},
    myLiveShare: null,

    toast: null,

    setTheme: (theme) => updateAppearance({ theme }),
    setFontFamily: (fontFamily) => updateAppearance({ fontFamily }),
    setMessageFontSize: (messageFontSize) => updateAppearance({ messageFontSize }),
    setBubbleRadius: (bubbleRadius) => updateAppearance({ bubbleRadius }),
    setShowWallpaper: (showWallpaper) => updateAppearance({ showWallpaper }),
    setStickerSuggestMode: (stickerSuggestMode) => {
      saveStickerSuggestMode(stickerSuggestMode);
      set({ stickerSuggestMode });
    },
    recordRecentEmoji: (emoji) => {
      if (!emoji) return;
      const next = [emoji, ...get().recentEmojis.filter((e) => e !== emoji)].slice(0, 32);
      saveRecentEmojis(next);
      set({ recentEmojis: next });
    },
    setEmojiSkinTone: (emojiSkinTone) => {
      saveEmojiSkinTone(emojiSkinTone);
      set({ emojiSkinTone });
    },
    resetAppearance: () => {
      updateAppearance({ ...DEFAULT_APPEARANCE });
      get().showToast('Appearance reset to defaults');
    },

    setActiveFolder: (activeFolder) => {
      set({ activeFolder, showArchived: false });
      const spaceId = spaceIdOfFolder(activeFolder);
      if (spaceId) void get().loadSpaceRooms(spaceId);
    },

    loadSpaceRooms: async (spaceId) => {
      const existing = get().spaceRoomPreviews[spaceId];
      if (existing && (existing.status === 'loading' || (existing.status === 'ready' && Date.now() - existing.loadedAt < SPACE_ROOMS_TTL_MS))) {
        return;
      }
      set({ spaceRoomPreviews: { ...get().spaceRoomPreviews, [spaceId]: { status: 'loading', rooms: existing?.rooms ?? [], loadedAt: existing?.loadedAt ?? 0 } } });
      try {
        const rooms = (await activeAdapter.fetchSpaceRooms?.(spaceId)) ?? [];
        set({ spaceRoomPreviews: { ...get().spaceRoomPreviews, [spaceId]: { status: 'ready', rooms, loadedAt: Date.now() } } });
      } catch {
        set({ spaceRoomPreviews: { ...get().spaceRoomPreviews, [spaceId]: { status: 'error', rooms: existing?.rooms ?? [], loadedAt: existing?.loadedAt ?? 0 } } });
      }
    },

    joinSpaceRoom: async (spaceId, roomId) => {
      const name = get().spaceRoomPreviews[spaceId]?.rooms.find((r) => r.roomId === roomId)?.name ?? 'room';
      set({ joiningSpaceRoomId: roomId });
      try {
        await activeAdapter.joinSpaceRoom?.(spaceId, roomId);
        // Drop the room from the cached hierarchy; the next snapshot turns it into a regular chat row
        const entry = get().spaceRoomPreviews[spaceId];
        if (entry) {
          set({ spaceRoomPreviews: { ...get().spaceRoomPreviews, [spaceId]: { ...entry, rooms: entry.rooms.filter((r) => r.roomId !== roomId) } } });
        }
        if (get().spaces.some((s) => s.roomId === roomId)) {
          // The room was a nested space: open the folder it became instead of an empty chat
          get().setActiveFolder(spaceFolderId(roomId));
        } else {
          get().selectRoom(roomId);
        }
        get().showToast(`Joined ${name}`);
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Failed to join room');
      } finally {
        set({ joiningSpaceRoomId: null });
      }
    },

    leaveSpace: async (spaceId) => {
      const space = get().spaces.find((s) => s.roomId === spaceId);
      if (!space) return;
      if (!window.confirm(`Leave the space "${space.name}"? The chats inside it stay joined.`)) return;
      try {
        await activeAdapter.leaveSpace?.(spaceId);
        set({
          spaceRoomPreviews: Object.fromEntries(Object.entries(get().spaceRoomPreviews).filter(([id]) => id !== spaceId)),
          addToSpaceTarget: get().addToSpaceTarget === spaceId ? null : get().addToSpaceTarget,
          newChatSpaceId: get().newChatSpaceId === spaceId ? null : get().newChatSpaceId,
          activeFolder: spaceIdOfFolder(get().activeFolder) === spaceId ? 'all' : get().activeFolder,
        });
        get().showToast(`Left ${space.name}`);
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Failed to leave space');
      }
    },

    addRoomToSpace: async (spaceId, roomId) => {
      try {
        await activeAdapter.addRoomToSpace?.(spaceId, roomId);
        get().showToast(`Added to ${get().spaces.find((s) => s.roomId === spaceId)?.name ?? 'space'}`);
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Failed to add chat to space');
      }
    },

    removeRoomFromSpace: async (spaceId, roomId) => {
      try {
        await activeAdapter.removeRoomFromSpace?.(spaceId, roomId);
        get().showToast('Removed from space');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Failed to remove chat from space');
      }
    },

    createSpace: async (input) => {
      try {
        const space = await activeAdapter.createSpace?.(input);
        set({ newChatOpen: false, newChatSpaceId: null, newChatMode: null });
        if (space) get().setActiveFolder(spaceFolderId(space.roomId));
        get().showToast(`Created space ${input.name}`);
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Failed to create space');
      }
    },

    setKnockTarget: (knockTarget) => set({ knockTarget }),

    setRoomLinkTarget: (roomLinkTarget) => set({ roomLinkTarget }),

    openRoomAtEvent: (roomId, eventId, topicId) => {
      // Hold read receipts until the jump lands, so opening an old message leaves the room unread
      set({ pendingRoomJump: { roomId, eventId } });
      get().selectRoom(roomId, topicId);
      window.setTimeout(() => get().jumpToEvent(eventId), 80);
    },

    knockRoom: async (roomIdOrAlias, opts) => {
      try {
        await activeAdapter.knockRoom?.(roomIdOrAlias, opts);
        set({ knockTarget: null });
        get().showToast('Join request sent');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Could not request to join');
      }
    },

    cancelKnock: async (roomId) => {
      try {
        await activeAdapter.leaveRoom?.(roomId);
        get().showToast('Join request cancelled');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Could not cancel the request');
      }
    },

    approveKnock: async (roomId, userId) => {
      try {
        await activeAdapter.inviteUser?.(roomId, userId);
        get().showToast('Join request accepted — they were invited');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Could not accept the request');
      }
    },

    declineKnock: async (roomId, userId) => {
      try {
        await activeAdapter.kickUser?.(roomId, userId);
        get().showToast('Join request declined');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Could not decline the request');
      }
    },

    setJoinRequestRoomId: (joinRequestRoomId) => set({ joinRequestRoomId }),

    openUpgradedRoom: async (roomId) => {
      const tombstone = get().rooms.find((r) => r.roomId === roomId)?.tombstone;
      if (!tombstone) return;
      const replacementRoomId = tombstone.replacementRoomId;
      const alreadyJoined = get().rooms.find((r) => r.roomId === replacementRoomId);
      if (alreadyJoined) {
        get().selectRoom(alreadyJoined.roomId);
        return;
      }
      await get().joinRoom(replacementRoomId, tombstone.viaServers);
    },

    setUpgradeTargetId: (upgradeTargetId) => set({ upgradeTargetId }),

    loadRoomVersions: async () => {
      if (get().roomVersions) return;
      try {
        const roomVersions = await activeAdapter.fetchRoomVersions?.();
        if (roomVersions) set({ roomVersions });
      } catch {
        // The upgrade dialog offers a typed version field instead when the list is unavailable
      }
    },

    upgradeRoom: async (roomId, newVersion) => {
      try {
        const replacementRoomId = (await activeAdapter.upgradeRoom?.(roomId, newVersion)) ?? null;
        if (replacementRoomId) get().selectRoom(replacementRoomId);
        get().showToast(`Room upgraded to version ${newVersion}`);
        return replacementRoomId;
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Room upgrade failed');
        return null;
      }
    },

    setNewChatSpaceId: (newChatSpaceId) => set({ newChatSpaceId }),

    setNewChatMode: (newChatMode) => set({ newChatMode }),

    setAddToSpaceTarget: (addToSpaceTarget) => set({ addToSpaceTarget }),

    selectRoom: (roomId, topicId) => {
      const room = get().rooms.find((r) => r.roomId === roomId);
      const nextTopics = { ...get().activeTopicByRoom };
      if (topicId) {
        nextTopics[roomId] = topicId;
      } else if (room?.topics && !nextTopics[roomId]) {
        nextTopics[roomId] = room.topics[0].id;
      }
      set({
        activeRoomId: roomId,
        activeThreadRootId: null,
        activeTopicByRoom: nextTopics,
        activeSavedTag: null,
        mobileView: 'chat',
        mobileNav: 'push',
        replyToEventId: null,
        replyQuoteText: null,
        editingEventId: null,
        selectedEventIds: [],
        inChatSearchOpen: false,
        inChatSearchQuery: '',
        inChatSearchSenderId: null,
        inChatSearchDate: '',
        inChatSearchHas: null,
        inChatSearchFilterOnly: false,
        inChatMatchIds: [],
        inChatMatchIndex: 0,
        contextMenu: null,
      });
      // No read receipt here: MessageList acknowledges the room only once its newest message is on screen
    },

    openThread: (rootEventId) =>
      set({
        activeThreadRootId: rootEventId,
        replyToEventId: null,
        replyQuoteText: null,
        editingEventId: null,
        selectedEventIds: [],
      }),

    setActiveTopic: (roomId, topicId) =>
      set((s) => ({
        activeTopicByRoom: { ...s.activeTopicByRoom, [roomId]: topicId },
        replyToEventId: null,
        replyQuoteText: null,
        editingEventId: null,
        selectedEventIds: [],
      })),

    setActiveSavedTag: (activeSavedTag) => set({ activeSavedTag }),
    setShowArchived: (showArchived) => set({ showArchived }),
    setMobileView: (mobileView, nav) =>
      set({ mobileView, mobileNav: nav ?? (mobileView === 'chat' ? 'push' : 'pop') }),

    setLeftDrawerOpen: (leftDrawerOpen) => set({ leftDrawerOpen }),
    setInfoDrawerOpen: (infoDrawerOpen) => set({ infoDrawerOpen }),
    setNewChatOpen: (newChatOpen) =>
      set({ newChatOpen, ...(newChatOpen ? {} : { newChatSpaceId: null, newChatMode: null }) }),
    setAppearanceOpen: (appearanceOpen) => set({ appearanceOpen }),
    setStorageUsageOpen: (storageUsageOpen) => set({ storageUsageOpen }),
    setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
    // A sign-in-only build has nothing to show behind the sign-in form, so it stays open until signed in
    setLoginModalOpen: (loginModalOpen) => set({ loginModalOpen: loginModalOpen || (LIVE_ONLY && !get().session) }),
    setSecurityModalOpen: (securityModalOpen) => set({ securityModalOpen }),
    setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
    setVideoNoteRecorderOpen: (videoNoteRecorderOpen) => set({ videoNoteRecorderOpen }),
    setSession: (session) => {
      saveMatrixSession(session);
      set({
        session,
        homeserverUrl: session.baseUrl,
        activeFolder: 'all',
        showArchived: false,
        spaceRoomPreviews: {},
        newChatSpaceId: null,
        addToSpaceTarget: null,
        knockTarget: null,
        roomLinkTarget: null,
        pendingRoomJump: null,
        joinRequestRoomId: null,
        upgradeTargetId: null,
        roomVersions: null,
      });
      void mountLiveAdapter(session);
      get().showToast(`Connecting to ${session.serverName} as ${session.userId}…`);
    },
    signOutSession: async () => {
      stopGeoWatchers();
      const current = get().session;
      if (current) {
        await logoutMatrixSession(current);
      }
      // The session's stored rooms and messages and its encryption keys stay on the device
      // otherwise, long after the server has forgotten the device
      if (activeAdapter.mode === 'live') {
        await activeAdapter.deleteLocalData?.();
      }
      clearMatrixSession();
      set({
        session: null,
        myLiveShare: null,
        activeRoomId: null,
        activeFolder: 'all',
        showArchived: false,
        spaceRoomPreviews: {},
        addToSpaceTarget: null,
        knockTarget: null,
        roomLinkTarget: null,
        pendingRoomJump: null,
        joinRequestRoomId: null,
        upgradeTargetId: null,
        roomVersions: null,
      });
      if (LIVE_ONLY) {
        // Drops a live adapter still being mounted, then stops the running one
        adapterMountSeq++;
        mountAdapter(SIGNED_OUT_ADAPTER, false);
        set({ loginModalOpen: true });
        get().showToast('Signed out');
        return;
      }
      await mountDemoAdapter(true);
      get().showToast('Signed out · Returned to Demo Mode');
    },
    switchToDemoMode: () => {
      if (LIVE_ONLY) return;
      set({
        activeRoomId: null,
        activeFolder: 'all',
        showArchived: false,
        spaceRoomPreviews: {},
        addToSpaceTarget: null,
        knockTarget: null,
        roomLinkTarget: null,
        pendingRoomJump: null,
        joinRequestRoomId: null,
        upgradeTargetId: null,
        roomVersions: null,
      });
      void mountDemoAdapter(true);
      get().showToast('Switched to Demo Mode (session kept)');
    },
    resumeLiveSession: () => {
      const session = get().session;
      if (!session) return;
      void mountLiveAdapter(session);
      get().showToast(`Reconnecting to ${session.serverName}…`);
    },
    notifyTyping: (roomId, typing) => {
      activeAdapter.sendTyping?.(roomId, typing);
    },
    loadMoreMessages: async (roomId) => {
      if (!activeAdapter.loadMoreMessages) return false;
      return activeAdapter.loadMoreMessages(roomId);
    },
    setInspectingPack: (inspectingPack) => set({ inspectingPack }),
    openUserProfile: (userId, roomId) => {
      set({
        viewingUserId: userId,
        viewingUserRoomId: roomId ?? get().activeRoomId,
      });
      void activeAdapter.fetchUserProfile?.(userId).catch(() => {});
    },
    closeUserProfile: () => set({ viewingUserId: null, viewingUserRoomId: null }),
    setLightbox: (lightbox) => set({ lightbox }),
    setPreviewingFile: (previewingFile) => set({ previewingFile }),
    openContextMenu: (contextMenu) => set({ contextMenu }),
    setMapMenu: (mapMenu) => set({ mapMenu }),

    setGlobalSearchQuery: (globalSearchQuery) => set({ globalSearchQuery }),
    setGlobalSearchTab: (globalSearchTab) => set({ globalSearchTab }),
    focusGlobalSearch: () =>
      set((s) => ({
        mobileView: 'list',
        mobileNav: s.mobileView === 'chat' ? 'pop' : s.mobileNav,
        showArchived: false,
        globalSearchFocusNonce: s.globalSearchFocusNonce + 1,
      })),
    addRecentSearch: (raw) => {
      const clean = raw.trim();
      if (clean.length < 2) return;
      set((s) => {
        const next = [
          clean,
          ...s.recentSearches.filter((item) => item.toLowerCase() !== clean.toLowerCase()),
        ].slice(0, 8);
        persistRecentSearches(next);
        return { recentSearches: next };
      });
    },
    removeRecentSearch: (q) =>
      set((s) => {
        const next = s.recentSearches.filter((item) => item !== q);
        persistRecentSearches(next);
        return { recentSearches: next };
      }),
    clearRecentSearches: () => {
      persistRecentSearches([]);
      set({ recentSearches: [] });
    },
    setInChatSearchOpen: (inChatSearchOpen) =>
      set((s) =>
        inChatSearchOpen
          ? {
              inChatSearchOpen: true,
              inChatSearchFocusNonce: s.inChatSearchFocusNonce + 1,
            }
          : {
              inChatSearchOpen: false,
              inChatSearchQuery: '',
              inChatSearchSenderId: null,
              inChatSearchDate: '',
              inChatSearchHas: null,
              inChatSearchFilterOnly: false,
              inChatMatchIds: [],
              inChatMatchIndex: 0,
            },
      ),
    setInChatSearchQuery: (inChatSearchQuery) => set({ inChatSearchQuery, inChatMatchIndex: 0 }),
    setInChatSearchSenderId: (inChatSearchSenderId) => set({ inChatSearchSenderId, inChatMatchIndex: 0 }),
    setInChatSearchDate: (inChatSearchDate) => set({ inChatSearchDate, inChatMatchIndex: 0 }),
    setInChatSearchHas: (inChatSearchHas) => set({ inChatSearchHas, inChatMatchIndex: 0 }),
    setInChatSearchFilterOnly: (inChatSearchFilterOnly) => set({ inChatSearchFilterOnly }),
    setInChatMatches: (inChatMatchIds) =>
      set((s) => {
        const prevIds = s.inChatMatchIds;
        if (
          prevIds.length === inChatMatchIds.length &&
          prevIds.every((id, idx) => id === inChatMatchIds[idx])
        ) {
          return s;
        }
        const nextIndex =
          inChatMatchIds.length === 0 ? 0 : Math.min(s.inChatMatchIndex, inChatMatchIds.length - 1);
        return { inChatMatchIds, inChatMatchIndex: nextIndex };
      }),
    stepInChatMatch: (delta) => {
      const { inChatMatchIds, inChatMatchIndex } = get();
      if (inChatMatchIds.length === 0) return;
      const len = inChatMatchIds.length;
      const nextIndex = ((inChatMatchIndex + delta) % len + len) % len;
      set({ inChatMatchIndex: nextIndex });
      get().jumpToEvent(inChatMatchIds[nextIndex]);
    },
    clearInChatSearchFilters: () =>
      set({
        inChatSearchQuery: '',
        inChatSearchSenderId: null,
        inChatSearchDate: '',
        inChatSearchHas: null,
        inChatMatchIds: [],
        inChatMatchIndex: 0,
      }),
    searchServerMessages: async (opts) => {
      if (!activeAdapter.searchServerMessages) {
        return { events: [] };
      }
      return activeAdapter.searchServerMessages(opts);
    },
    searchDirectory: async (term) => {
      if (!activeAdapter.searchDirectory) {
        return { users: [], rooms: [] };
      }
      return activeAdapter.searchDirectory(term);
    },

    setReplyTo: (replyToEventId, quoteText = null) =>
      set({
        replyToEventId,
        replyQuoteText: replyToEventId && quoteText ? quoteText.trim().slice(0, 320) : null,
        editingEventId: null,
      }),
    setEditingEvent: (editingEventId) =>
      set({ editingEventId, replyToEventId: null, replyQuoteText: null }),

    toggleSelectEvent: (eventId) =>
      set((s) => {
        const exists = s.selectedEventIds.includes(eventId);
        return {
          selectedEventIds: exists
            ? s.selectedEventIds.filter((id) => id !== eventId)
            : [...s.selectedEventIds, eventId],
        };
      }),

    clearSelection: () => set({ selectedEventIds: [] }),

    stageAttachments: (items) =>
      set((s) => ({
        pendingAttachments: [...s.pendingAttachments, ...items],
      })),

    removePendingAttachment: (id) =>
      set((s) => {
        const target = s.pendingAttachments.find((p) => p.id === id);
        if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
        if (target?.thumbnailPreviewUrl) URL.revokeObjectURL(target.thumbnailPreviewUrl);
        return {
          pendingAttachments: s.pendingAttachments.filter((p) => p.id !== id),
        };
      }),

    clearPendingAttachments: () =>
      set((s) => {
        for (const p of s.pendingAttachments) {
          if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
          if (p.thumbnailPreviewUrl) URL.revokeObjectURL(p.thumbnailPreviewUrl);
        }
        return { pendingAttachments: [] };
      }),

    setVoiceDraft: (roomId, draft) =>
      set((s) => {
        const prev = s.voiceDraftByRoom[roomId];
        if (prev?.previewUrl && prev.previewUrl !== draft?.previewUrl) {
          URL.revokeObjectURL(prev.previewUrl);
        }
        return {
          voiceDraftByRoom: {
            ...s.voiceDraftByRoom,
            [roomId]: draft,
          },
        };
      }),

    jumpToEvent: (eventId) => {
      // The room was opened for this message: read receipts may resume once it is in view
      const clearPendingJump = () => {
        if (get().pendingRoomJump?.eventId === eventId) set({ pendingRoomJump: null });
      };
      const highlightDom = (el: Element) => {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        set({ highlightedEventId: eventId });
        clearPendingJump();
        window.clearTimeout(highlightTimer);
        highlightTimer = window.setTimeout(() => {
          set({ highlightedEventId: null });
        }, 1800);
      };

      // A message already drawn is scrolled to directly; one the message list holds but has not
      // drawn (it draws only what is near the screen) is scrolled to by the list first
      const reveal = (): boolean => {
        const el = document.querySelector(`[data-event-id="${CSS.escape(eventId)}"]`);
        if (el) {
          highlightDom(el);
          return true;
        }
        return revealTimelineEvent(eventId, (found) => {
          if (found) highlightDom(found);
          else clearPendingJump();
        });
      };
      if (reveal()) return;

      // In Live Mode, auto-paginate a few history batches to locate older search / reply targets
      const targetRoomId = get().activeRoomId;
      if (activeAdapter.mode === 'live' && targetRoomId && activeAdapter.loadMoreMessages) {
        void (async () => {
          for (let attempt = 0; attempt < 4; attempt++) {
            const hasMore = await activeAdapter.loadMoreMessages!(targetRoomId).catch(() => false);
            await new Promise((r) => window.setTimeout(r, 90));
            if (reveal()) return;
            if (!hasMore) break;
          }
          clearPendingJump();
          get().showToast('Message is further back in history — scroll up to load more');
        })();
        return;
      }

      clearPendingJump();
      get().showToast('Original message is earlier in history — tap "Load earlier messages"');
    },

    showToast: (message) => {
      const id = Date.now();
      set({ toast: { id, message } });
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        set((s) => (s.toast?.id === id ? { toast: null } : s));
      }, 2400);
    },

    sendMessage: async (content) => {
      const {
        activeRoomId,
        activeThreadRootId,
        replyToEventId,
        replyQuoteText,
        activeTopicByRoom,
        rooms,
        timelines,
        resolvedEvents,
      } = get();
      if (!activeRoomId) return;
      const room = rooms.find((r) => r.roomId === activeRoomId);
      const topicId = room?.topics ? activeTopicByRoom[activeRoomId] ?? room.topics[0].id : undefined;
      const repliedEv = replyToEventId
        ? (timelines[activeRoomId] ?? []).find((e) => e.eventId === replyToEventId) ??
          resolvedEvents[replyToEventId]
        : undefined;
      const threadRootId = activeThreadRootId ?? repliedEv?.threadRootId ?? undefined;

      try {
        await activeAdapter.sendMessage({
          roomId: activeRoomId,
          content,
          replyToEventId: replyToEventId ?? undefined,
          replyQuote: replyToEventId && replyQuoteText ? replyQuoteText : undefined,
          threadRootId,
          topicId,
        });
      } catch (err) {
        haptic('error');
        // The reply went with the message that stays in the chat as not sent; otherwise it stays
        // set, for sending the text again
        if (isKeptAsNotSent(err)) set({ replyToEventId: null, replyQuoteText: null });
        throw err;
      }
      set({ replyToEventId: null, replyQuoteText: null });
    },

    scheduleMessage: ({ roomId, content, preview, sendAt }) => {
      const message: ScheduledMessage = {
        id: `sched_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        roomId,
        preview,
        content,
        sendAt,
      };
      const next = [...get().scheduledMessages, message].sort((a, b) => a.sendAt - b.sendAt);
      saveScheduledMessages(next);
      set({ scheduledMessages: next });
    },

    cancelScheduledMessage: (id) => {
      const next = get().scheduledMessages.filter((message) => message.id !== id);
      saveScheduledMessages(next);
      set({ scheduledMessages: next });
    },

    sendDueScheduledMessages: async () => {
      const now = Date.now();
      const due = get().scheduledMessages.filter(
        (message) => message.sendAt <= now && !(message.retryAt && message.retryAt > now),
      );
      if (due.length === 0) return 0;

      // A message that could not be sent stays, to try again in a couple of minutes: the app is
      // often opened before the connection is, and dropping it then would lose what was written
      const gone = new Set<string>();
      let sent = 0;
      for (const message of due) {
        try {
          await activeAdapter.sendMessage({ roomId: message.roomId, content: message.content });
          gone.add(message.id);
          sent += 1;
        } catch {
          const retryAt = now + 2 * 60_000;
          set((state) => ({
            scheduledMessages: state.scheduledMessages.map((entry) =>
              entry.id === message.id ? { ...entry, retryAt } : entry,
            ),
          }));
        }
      }
      if (gone.size > 0) {
        const remaining = get().scheduledMessages.filter((message) => !gone.has(message.id));
        saveScheduledMessages(remaining);
        set({ scheduledMessages: remaining });
      }
      return sent;
    },

    sendSticker: async (sticker) => {
      const {
        activeRoomId,
        activeThreadRootId,
        replyToEventId,
        activeTopicByRoom,
        rooms,
        recentStickers,
        timelines,
        resolvedEvents,
      } = get();
      if (!activeRoomId) return;
      const room = rooms.find((r) => r.roomId === activeRoomId);
      const topicId = room?.topics ? activeTopicByRoom[activeRoomId] ?? room.topics[0].id : undefined;
      const repliedEv = replyToEventId
        ? (timelines[activeRoomId] ?? []).find((e) => e.eventId === replyToEventId) ??
          resolvedEvents[replyToEventId]
        : undefined;
      const threadRootId = activeThreadRootId ?? repliedEv?.threadRootId ?? undefined;

      await activeAdapter.sendSticker({
        roomId: activeRoomId,
        sticker,
        replyToEventId: replyToEventId ?? undefined,
        threadRootId,
        topicId,
      });

      const nextRecent = [
        sticker,
        ...recentStickers.filter(
          (s) =>
            !(
              s.shortcode === sticker.shortcode &&
              s.packRoomId === sticker.packRoomId &&
              s.packStateKey === sticker.packStateKey
            )
        ),
      ].slice(0, 12);
      saveRecentStickers(nextRecent);
      set({ replyToEventId: null, replyQuoteText: null, recentStickers: nextRecent });
    },

    saveGif: (gif) => {
      const current = get().savedGifs;
      const dedupKey = gif.mxcUrl || gif.url || gif.id;
      const next = [
        { ...gif, savedAt: Date.now() },
        ...current.filter(
          (g) => g.id !== gif.id && (g.mxcUrl || g.url || g.id) !== dedupKey
        ),
      ].slice(0, 48);
      persistSavedGifs(next);
      set({ savedGifs: next });
      get().showToast('Saved to GIFs');
    },

    removeSavedGif: (id) => {
      const next = get().savedGifs.filter((g) => g.id !== id);
      persistSavedGifs(next);
      set({ savedGifs: next });
      get().showToast('Removed from Saved GIFs');
    },

    sendGif: async (gif) => {
      const { activeRoomId } = get();
      if (!activeRoomId) return;
      try {
        const mediaUrl = await activeAdapter.resolveMediaUrl({
          previewUrl: gif.url && !gif.mxcUrl && !gif.encryptedFile ? gif.url : undefined,
          mxcUrl: gif.mxcUrl,
          encryptedFile: gif.encryptedFile,
          mimeType: gif.mimeType,
          thumbnail: false,
        });
        const fetchTarget = mediaUrl || gif.url;
        if (!fetchTarget) {
          throw new Error('Could not resolve GIF media');
        }
        const res = await fetch(fetchTarget);
        if (!res.ok) throw new Error(`Failed to fetch GIF (HTTP ${res.status})`);
        const blob = await res.blob();
        const mimeType =
          gif.mimeType || blob.type || (gif.isVideo ? 'video/mp4' : 'image/gif');
        const isVideo = gif.isVideo || mimeType.startsWith('video/');
        const ext = mimeType.includes('webm')
          ? 'webm'
          : isVideo
          ? 'mp4'
          : mimeType.includes('webp')
          ? 'webp'
          : 'gif';
        const safeStem =
          (gif.title || 'gif')
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 32) || 'gif';

        await get().sendAttachment({
          file: blob,
          filename: `${safeStem}.${ext}`,
          mimeType,
          kind: isVideo ? 'video' : 'image',
          isGif: true,
          width: gif.width,
          height: gif.height,
        });

        // Bubble sent GIF to top of Saved GIFs if already saved, or save remote GIFs for quick reuse
        const current = get().savedGifs;
        const dedupKey = gif.mxcUrl || gif.url || gif.id;
        const next = [
          { ...gif, savedAt: Date.now() },
          ...current.filter(
            (g) => g.id !== gif.id && (g.mxcUrl || g.url || g.id) !== dedupKey
          ),
        ].slice(0, 48);
        persistSavedGifs(next);
        set({ savedGifs: next });
      } catch (err) {
        get().showToast(`GIF not sent: ${sendErrorReason(err)}`);
      }
    },

    sendAttachment: async (input) => {
      const {
        activeRoomId,
        activeThreadRootId,
        replyToEventId,
        activeTopicByRoom,
        rooms,
        timelines,
        resolvedEvents,
      } = get();
      if (!activeRoomId) return;
      const room = rooms.find((r) => r.roomId === activeRoomId);
      const topicId = room?.topics ? activeTopicByRoom[activeRoomId] ?? room.topics[0].id : undefined;
      const repliedEv = replyToEventId
        ? (timelines[activeRoomId] ?? []).find((e) => e.eventId === replyToEventId) ??
          resolvedEvents[replyToEventId]
        : undefined;
      const threadRootId = activeThreadRootId ?? repliedEv?.threadRootId ?? undefined;

      try {
        await activeAdapter.sendAttachment({
          ...input,
          roomId: activeRoomId,
          replyToEventId: replyToEventId ?? undefined,
          threadRootId,
          topicId,
        });
        set({ replyToEventId: null, replyQuoteText: null });
      } catch (err) {
        haptic('error');
        // Passed on, so the dialog or recorder that sent it keeps what did not reach the chat
        if (isKeptAsNotSent(err)) set({ replyToEventId: null, replyQuoteText: null });
        throw err;
      }
    },

    startLiveLocation: async (params) => {
      const { activeRoomId } = get();
      if (!activeRoomId) return;

      // Stop any existing share first
      stopGeoWatchers();
      const prevShare = get().myLiveShare;
      if (prevShare) {
        await activeAdapter.stopLiveLocation(prevShare.roomId).catch(() => {});
      }

      try {
        const beaconInfoEventId = await activeAdapter.startLiveLocation({
          roomId: activeRoomId,
          durationMs: params.durationMs,
          description: params.description,
          lat: params.lat,
          lon: params.lon,
          uncertaintyMeters: params.uncertaintyMeters,
        });

        const expiresAt = Date.now() + params.durationMs;
        lastGeoPushTs = Date.now();
        set({
          myLiveShare: {
            roomId: activeRoomId,
            beaconInfoEventId,
            expiresAt,
            description: params.description,
          },
        });

        // Auto-stop when timeout expires
        liveExpiryTimer = window.setTimeout(() => {
          void get().stopLiveLocation(activeRoomId);
        }, params.durationMs);

        // Watch real GPS coordinates (throttled to max 1 publish per 10 seconds)
        stopPositionWatch = watchDevicePosition((pos) => {
          const now = Date.now();
          if (now - lastGeoPushTs < 10_000) return;
          lastGeoPushTs = now;
          void activeAdapter
            .updateLiveLocation(activeRoomId, beaconInfoEventId, pos.lat, pos.lon, pos.accuracy)
            .catch(() => {});
        });

        // In Demo Mode, gently drift coordinates every 4s so the live pin visibly updates
        if (activeAdapter.mode === 'mock') {
          let curLat = params.lat;
          let curLon = params.lon;
          demoWalkTimer = window.setInterval(() => {
            curLat += 0.00018;
            curLon += 0.00022;
            void activeAdapter.updateLiveLocation(
              activeRoomId,
              beaconInfoEventId,
              curLat,
              curLon,
              12
            );
          }, 4_000);
        }

        const mins = Math.round(params.durationMs / 60_000);
        get().showToast(`Sharing live location for ${mins >= 60 ? `${mins / 60}h` : `${mins}m`}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not start live location';
        get().showToast(
          msg.includes('M_FORBIDDEN')
            ? 'Room power levels do not allow starting a live location beacon here'
            : msg
        );
      }
    },

    stopLiveLocation: async (roomId) => {
      stopGeoWatchers();
      const targetRoomId = roomId ?? get().myLiveShare?.roomId ?? get().activeRoomId;
      set({ myLiveShare: null });
      if (!targetRoomId) return;
      await activeAdapter.stopLiveLocation(targetRoomId).catch(() => {});
      get().showToast('Stopped sharing live location');
    },

    resolveMediaUrl: (source) => activeAdapter.resolveMediaUrl(source),
    fetchUrlPreview: async (url) =>
      activeAdapter.fetchUrlPreview ? activeAdapter.fetchUrlPreview(url) : null,
    fetchRoomPreview: async (roomIdOrAlias) =>
      activeAdapter.fetchRoomPreview ? activeAdapter.fetchRoomPreview(roomIdOrAlias) : null,

    createPoll: async (params) => {
      const {
        activeRoomId,
        activeThreadRootId,
        replyToEventId,
        activeTopicByRoom,
        rooms,
        timelines,
        resolvedEvents,
      } = get();
      if (!activeRoomId) return;
      const room = rooms.find((r) => r.roomId === activeRoomId);
      const topicId = room?.topics
        ? activeTopicByRoom[activeRoomId] ?? room.topics[0]?.id
        : undefined;
      const repliedEv = replyToEventId
        ? (timelines[activeRoomId] ?? []).find((e) => e.eventId === replyToEventId) ??
          resolvedEvents[replyToEventId]
        : undefined;
      const threadRootId = activeThreadRootId ?? repliedEv?.threadRootId ?? undefined;
      try {
        await activeAdapter.createPoll({
          roomId: activeRoomId,
          question: params.question,
          answers: params.answers,
          kind: params.kind,
          maxSelections: params.maxSelections,
          replyToEventId: replyToEventId ?? undefined,
          threadRootId,
          topicId,
        });
        set({ replyToEventId: null, replyQuoteText: null });
        get().showToast('Poll created');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Failed to create poll');
      }
    },

    votePoll: async (roomId, pollEventId, answerIds) => {
      try {
        await activeAdapter.votePoll(roomId, pollEventId, answerIds);
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Failed to submit vote');
      }
    },

    endPoll: async (roomId, pollEventId) => {
      try {
        await activeAdapter.endPoll(roomId, pollEventId);
        get().showToast('Poll closed');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Failed to close poll');
      }
    },

    toggleImagePackEnabled: async (packRoomId, stateKey) => {
      const enabled = await activeAdapter.toggleImagePackEnabled(packRoomId, stateKey);
      const pack = get().imagePacks.find((p) => p.roomId === packRoomId && p.stateKey === stateKey);
      get().showToast(
        enabled
          ? `Added "${pack?.pack.display_name ?? 'pack'}" to m.image_pack.rooms`
          : `Removed "${pack?.pack.display_name ?? 'pack'}" from My Packs`
      );
    },

    openTelegramImport: (initialInput = '') =>
      set({
        telegramImportOpen: true,
        telegramImportInitialInput: initialInput,
      }),
    closeTelegramImport: () =>
      set({
        telegramImportOpen: false,
        telegramImportInitialInput: '',
      }),

    saveImagePack: async (input) => {
      const pack = await activeAdapter.saveImagePack(input);
      // Upgrade any matching stickers in Recent Stickers when a pack is re-imported in-place
      const currentRecent = get().recentStickers;
      let changedRecent = false;
      const nextRecent = currentRecent.map((st) => {
        if (
          st.packStateKey === pack.stateKey &&
          st.shortcode &&
          pack.images[st.shortcode]
        ) {
          const updated = pack.images[st.shortcode];
          changedRecent = true;
          return {
            ...st,
            body: updated.body ?? st.body,
            url: updated.url,
            mxcUrl: updated.mxcUrl,
            info: updated.info,
            packRoomId: pack.roomId,
            packStateKey: pack.stateKey,
          };
        }
        return st;
      });
      if (changedRecent) {
        saveRecentStickers(nextRecent);
        set({ recentStickers: nextRecent });
      }
      get().showToast(
        activeAdapter.mode === 'live'
          ? `Synced "${pack.pack.display_name}" (${Object.keys(pack.images).length} stickers) to Matrix!`
          : `Saved "${pack.pack.display_name}" (${Object.keys(pack.images).length} stickers) locally!`
      );
      return pack;
    },

    saveEdit: async (eventId, newBody) => {
      const { activeRoomId } = get();
      if (!activeRoomId) return;
      await activeAdapter.editMessage(activeRoomId, eventId, newBody);
      set({ editingEventId: null });
      get().showToast('Message edited');
    },

    resendMessage: async (roomId, eventId) => {
      try {
        await activeAdapter.resendMessage(roomId, eventId);
      } catch (err) {
        haptic('error');
        get().showToast(`Still not sent: ${sendErrorReason(err)}`);
      }
    },

    discardMessage: async (roomId, eventId) => {
      await activeAdapter.discardMessage(roomId, eventId);
      set((s) => ({ selectedEventIds: s.selectedEventIds.filter((id) => id !== eventId) }));
    },

    deleteMessage: async (roomId, eventId) => {
      await activeAdapter.redactMessage(roomId, eventId);
      set((s) => ({
        selectedEventIds: s.selectedEventIds.filter((id) => id !== eventId),
      }));
      get().showToast('Message deleted');
    },

    deleteSelectedMessages: async () => {
      const { activeRoomId, selectedEventIds } = get();
      if (!activeRoomId || selectedEventIds.length === 0) return;
      for (const id of selectedEventIds) {
        await activeAdapter.redactMessage(activeRoomId, id);
      }
      set({ selectedEventIds: [] });
      get().showToast(`Deleted ${selectedEventIds.length} message${selectedEventIds.length > 1 ? 's' : ''}`);
    },

    requestDeleteMessages: (roomId, eventIds) => {
      if (eventIds.length === 0) return;
      set({ pendingDelete: { roomId, eventIds } });
    },

    cancelPendingDelete: () => set({ pendingDelete: null }),

    confirmPendingDelete: async () => {
      const pending = get().pendingDelete;
      if (!pending || pending.eventIds.length === 0) return;
      const { roomId, eventIds } = pending;
      let deletedCount = 0;
      let firstError: string | null = null;
      for (const id of eventIds) {
        try {
          await activeAdapter.redactMessage(roomId, id);
          deletedCount += 1;
        } catch (err) {
          if (!firstError) {
            firstError = err instanceof Error ? err.message : 'Unable to delete message';
          }
        }
      }
      set((s) => ({
        pendingDelete: null,
        selectedEventIds: s.selectedEventIds.filter((id) => !eventIds.includes(id)),
      }));
      if (deletedCount > 0) {
        get().showToast(
          deletedCount === 1 ? 'Message deleted' : `Deleted ${deletedCount} messages`
        );
      } else if (firstError) {
        get().showToast(firstError);
      }
    },

    openForwardModal: (sourceRoomId, eventIds) => {
      if (eventIds.length === 0) return;
      set({ pendingForward: { sourceRoomId, eventIds } });
    },

    closeForwardModal: () => set({ pendingForward: null }),

    setIncomingShare: (incomingShare) => set({ incomingShare }),

    shareIntoRoom: (roomId) => {
      const share = get().incomingShare;
      if (!share) return;
      set({ incomingShare: { ...share, targetRoomId: roomId } });
      get().selectRoom(roomId);
    },

    forwardMessagesToRooms: async (targetRoomIds, options) => {
      const { pendingForward, timelines, users } = get();
      if (!pendingForward || pendingForward.eventIds.length === 0 || targetRoomIds.length === 0) {
        return;
      }
      const uniqueTargets = Array.from(new Set(targetRoomIds));
      const sourceEvents = (timelines[pendingForward.sourceRoomId] ?? []).filter((e) =>
        pendingForward.eventIds.includes(e.eventId)
      );
      const hideSender = Boolean(options?.hideSender);
      let forwardedMessages = 0;

      for (const ev of sourceEvents) {
        const senderName = hideSender
          ? undefined
          : users[ev.senderId]?.displayName ?? ev.senderId;

        if (ev.type === 'm.sticker' && ev.sticker) {
          for (const targetRoomId of uniqueTargets) {
            await activeAdapter.sendSticker({
              roomId: targetRoomId,
              sticker: ev.sticker,
              forwardedFrom: senderName,
            });
          }
          forwardedMessages += 1;
          continue;
        }

        const media = ev.content.media;
        if (
          media &&
          (ev.content.msgtype === 'm.image' ||
            ev.content.msgtype === 'm.video' ||
            ev.content.msgtype === 'm.file' ||
            ev.content.msgtype === 'm.audio')
        ) {
          const resolvedUrl = await activeAdapter.resolveMediaUrl({
            previewUrl: media.previewUrl,
            mxcUrl: media.mxcUrl,
            encryptedFile: media.encryptedFile,
            mimeType: media.mimeType,
            thumbnail: false,
          });
          if (resolvedUrl) {
            try {
              const res = await fetch(resolvedUrl);
              const blob = await res.blob();
              let thumbnailBlob: Blob | undefined;
              if (media.thumbnailPreviewUrl || media.thumbnailMxcUrl || media.thumbnailEncryptedFile) {
                const thumbUrl = await activeAdapter.resolveMediaUrl({
                  previewUrl: media.thumbnailPreviewUrl,
                  mxcUrl: media.thumbnailMxcUrl,
                  encryptedFile: media.thumbnailEncryptedFile,
                  mimeType: media.thumbnailMimeType ?? 'image/jpeg',
                  thumbnail: false,
                });
                if (thumbUrl) {
                  thumbnailBlob = await fetch(thumbUrl)
                    .then((r) => r.blob())
                    .catch(() => undefined);
                }
              }
              for (const targetRoomId of uniqueTargets) {
                await activeAdapter.sendAttachment({
                  roomId: targetRoomId,
                  file: blob,
                  filename: media.name || 'attachment',
                  mimeType: media.mimeType || blob.type || 'application/octet-stream',
                  kind: media.kind,
                  caption: ev.content.body || undefined,
                  width: media.width,
                  height: media.height,
                  durationSec: media.durationSec,
                  waveform: media.waveform,
                  isVoice: media.isVoice,
                  isGif: media.isGif,
                  isVideoNote: media.isVideoNote,
                  spoiler: media.spoiler,
                  artist: media.artist,
                  blurhash: media.blurhash,
                  thumbnailBlob,
                  thumbnailMimeType: media.thumbnailMimeType,
                  forwardedFrom: senderName,
                });
              }
              forwardedMessages += 1;
              continue;
            } catch {
              // Fall back to forwarding text/metadata below if media fetch failed
            }
          }
        }

        if (ev.content.msgtype === 'm.poll' && ev.content.poll && ev.content.poll.answers.length >= 2) {
          for (const targetRoomId of uniqueTargets) {
            await activeAdapter.createPoll({
              roomId: targetRoomId,
              question: ev.content.poll.question,
              answers: ev.content.poll.answers.map((a) => a.text),
              kind: ev.content.poll.kind,
              maxSelections: ev.content.poll.maxSelections,
            });
          }
          forwardedMessages += 1;
          continue;
        }

        for (const targetRoomId of uniqueTargets) {
          await activeAdapter.sendMessage({
            roomId: targetRoomId,
            content: ev.content,
            forwardedFrom: senderName,
          });
        }
        forwardedMessages += 1;
      }

      set({ pendingForward: null, selectedEventIds: [] });
      if (uniqueTargets.length === 1) {
        get().selectRoom(uniqueTargets[0]);
        const targetName =
          get().rooms.find((r) => r.roomId === uniqueTargets[0])?.name ?? 'chat';
        get().showToast(
          `Forwarded ${forwardedMessages} message${forwardedMessages === 1 ? '' : 's'} to ${targetName}`
        );
      } else {
        get().showToast(
          `Forwarded ${forwardedMessages} message${forwardedMessages === 1 ? '' : 's'} to ${uniqueTargets.length} chats`
        );
      }
    },

    forwardMessagesToRoom: async (targetRoomId, options) => {
      await get().forwardMessagesToRooms([targetRoomId], options);
    },

    forwardSelectedMessages: async (targetRoomId) => {
      const { activeRoomId, selectedEventIds } = get();
      if (!activeRoomId || selectedEventIds.length === 0) return;
      set({ pendingForward: { sourceRoomId: activeRoomId, eventIds: selectedEventIds } });
      await get().forwardMessagesToRoom(targetRoomId);
    },

    setNotificationPrefs: (patch) => {
      const next = { ...get().notificationPrefs, ...patch };
      saveNotificationPrefs(next);
      set({ notificationPrefs: next });
    },
    setChatPrefs: (patch) => {
      const next = { ...get().chatPrefs, ...patch };
      saveChatPrefs(next);
      setHapticsEnabled(next.vibration);
      set({ chatPrefs: next });
    },

    toggleReaction: async (roomId, eventId, emoji) => {
      haptic('tap');
      const tapped = { eventId, emoji };
      set({ justReacted: tapped });
      // Long enough for the bounce in global.css; then a pill drawn again later does not bounce
      window.setTimeout(() => {
        if (get().justReacted === tapped) set({ justReacted: null });
      }, 800);
      get().recordRecentEmoji(emoji);
      await activeAdapter.toggleReaction(roomId, eventId, emoji);
    },

    toggleChecklistItem: async (roomId, eventId, itemId) => {
      await activeAdapter.toggleChecklistItem(roomId, eventId, itemId);
    },

    togglePinEvent: async (roomId, eventId) => {
      const pinned = await activeAdapter.togglePinEvent(roomId, eventId);
      get().showToast(pinned ? 'Message pinned' : 'Message unpinned');
    },

    toggleMuteRoom: async (roomId) => {
      await activeAdapter.toggleMuteRoom(roomId);
      const room = get().rooms.find((r) => r.roomId === roomId);
      get().showToast(room?.muted ? 'Notifications muted' : 'Notifications unmuted');
    },

    togglePinRoom: async (roomId) => {
      await activeAdapter.togglePinRoom(roomId);
    },

    toggleArchiveRoom: async (roomId) => {
      const wasArchived = get().rooms.find((r) => r.roomId === roomId)?.archived;
      await activeAdapter.toggleArchiveRoom(roomId);
      get().showToast(wasArchived ? 'Chat unarchived' : 'Chat archived');
    },

    markRoomReadUnread: async (roomId, read) => {
      if (read) {
        await activeAdapter.markRoomAsRead(roomId);
      } else {
        await activeAdapter.markRoomAsUnread(roomId);
      }
    },

    setRoomDraft: (roomId, draft) => {
      activeAdapter.setRoomDraft(roomId, draft);
    },

    setContactNote: (roomId, note) => {
      activeAdapter.setContactNote(roomId, note);
    },

    createRoom: async (input) => {
      const room = await activeAdapter.createRoom(input);
      const targetSpaceId = get().newChatSpaceId;
      set({ newChatOpen: false, newChatSpaceId: null });
      get().selectRoom(room.roomId);
      get().showToast(`Created ${room.name}`);
      if (targetSpaceId && input.roomKind === 'group') {
        // The room exists either way, so a failed link is reported without undoing the creation
        try {
          await activeAdapter.addRoomToSpace?.(targetSpaceId, room.roomId);
        } catch (err) {
          get().showToast(err instanceof Error ? err.message : 'Created the chat, but adding it to the space failed');
        }
      }
    },

    acceptInvite: async (roomId) => {
      try {
        const isSpace = get().invites.find((i) => i.roomId === roomId)?.isSpace === true;
        await activeAdapter.acceptInvite(roomId);
        if (isSpace) {
          // Spaces have no chat timeline of their own; open the folder they became instead
          get().setActiveFolder(spaceFolderId(roomId));
        } else {
          get().selectRoom(roomId);
        }
        get().showToast(isSpace ? 'Joined space' : 'Joined room');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Failed to accept invite');
      }
    },

    declineInvite: async (roomId) => {
      try {
        await activeAdapter.declineInvite(roomId);
        get().showToast('Invite declined');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Failed to decline invite');
      }
    },

    joinRoom: async (roomIdOrAlias, viaServers, eventId) => {
      const roomId = await activeAdapter.joinRoom(roomIdOrAlias, viaServers);
      get().setNewChatOpen(false);
      // A permalink points at one message: hold read receipts until the jump into the room lands
      if (eventId) set({ pendingRoomJump: { roomId, eventId } });
      // Spaces have no timeline of their own; joining one opens the folder it became
      if (get().spaces.some((s) => s.roomId === roomId)) {
        get().setActiveFolder(spaceFolderId(roomId));
        get().showToast('Joined space');
      } else {
        get().selectRoom(roomId);
        // Name the room rather than echoing the alias or ID that was passed in
        const name = get().rooms.find((r) => r.roomId === roomId)?.name;
        get().showToast(name ? `Joined ${name}` : 'Joined room');
      }
      if (eventId) {
        window.setTimeout(() => get().jumpToEvent(eventId), 600);
      }
    },

    leaveRoom: async (roomId) => {
      const name = get().rooms.find((r) => r.roomId === roomId)?.name ?? 'chat';
      await activeAdapter.leaveRoom?.(roomId);
      const remaining = get().rooms.filter((r) => r.roomId !== roomId && !r.archived);
      set({
        infoDrawerOpen: false,
        activeRoomId: remaining[0]?.roomId ?? null,
        activeThreadRootId: null,
      });
      get().showToast(`Left ${name}`);
    },

    inviteUser: async (roomId, userId) => {
      await activeAdapter.inviteUser?.(roomId, userId);
      get().showToast(`Invited ${userId.trim()}`);
    },

    kickUser: async (roomId, userId, reason) => {
      await activeAdapter.kickUser?.(roomId, userId, reason);
      get().showToast(`Removed ${userId}`);
    },

    banUser: async (roomId, userId, reason) => {
      await activeAdapter.banUser?.(roomId, userId, reason);
      get().showToast(`Banned ${userId}`);
    },

    setRoomName: async (roomId, name) => {
      await activeAdapter.setRoomName?.(roomId, name);
      get().showToast('Room name updated');
    },

    setRoomTopic: async (roomId, topic) => {
      await activeAdapter.setRoomTopic?.(roomId, topic);
      get().showToast('Room topic updated');
    },

    setMyProfile: async (input) => {
      await activeAdapter.setMyProfile?.(input);
      get().showToast('Profile updated');
    },

    openOrStartDm: async (userId) => {
      const { rooms, users, currentUserId } = get();
      if (userId === currentUserId) {
        const saved = rooms.find((r) => r.roomKind === 'saved');
        if (saved) {
          get().selectRoom(saved.roomId);
          set({ viewingUserId: null, viewingUserRoomId: null });
          return;
        }
      }
      const existingDm = rooms.find(
        (r) =>
          r.roomKind === 'dm' &&
          r.memberIds.includes(userId) &&
          r.memberIds.includes(currentUserId)
      );
      if (existingDm) {
        get().selectRoom(existingDm.roomId);
        set({ viewingUserId: null, viewingUserRoomId: null });
        return;
      }
      const user = users[userId];
      if (user?.bridged) {
        const status = classifyBridgedContact({ user, rooms, currentUserId });
        if (status.existingDmRoom) {
          get().selectRoom(status.existingDmRoom.roomId);
          set({ viewingUserId: null, viewingUserRoomId: null });
          return;
        }
        if (status.bridgeBotRoom) {
          get().selectRoom(status.bridgeBotRoom.roomId);
          set({ viewingUserId: null, viewingUserRoomId: null });
          get().showToast(
            `Opened ${user.bridged.protocolName} bridge bot — start a DM from there`
          );
          return;
        }
        get().showToast(
          `Cannot start a Matrix DM with group-only ${user.bridged.protocolName} bridged user`
        );
        return;
      }

      try {
        // Messaging yourself creates the self-chat that both adapters present as Saved Messages
        const isSelfChat = userId === currentUserId;
        const room = await activeAdapter.createRoom({
          name: isSelfChat ? 'Saved Messages' : (user?.displayName ?? userId.split(':')[0].replace(/^@/, '')),
          roomKind: 'dm',
          encrypted: true,
          handleOrAlias: userId,
        });
        set({ viewingUserId: null, viewingUserRoomId: null });
        get().selectRoom(room.roomId);
        get().showToast(isSelfChat ? 'Saved Messages is ready' : `Started chat with ${room.name}`);
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Could not start direct message');
      }
    },

    refreshSecurityStatus: async () => {
      await activeAdapter.refreshSecurityStatus();
    },
    unlockWithRecoveryKey: async (keyOrPassphrase) => {
      const res = await activeAdapter.unlockWithRecoveryKey(keyOrPassphrase);
      get().showToast(
        res.restoredKeys > 0
          ? `Device verified · Restored ${res.restoredKeys} room keys`
          : 'Device verified via 4S Security Key'
      );
      return res;
    },
    setupRecoveryKey: async (options) => {
      const res = await activeAdapter.setupRecoveryKey(options);
      get().showToast('New 4S Recovery Key generated — save it safely');
      return res;
    },
    startSelfVerification: async () => {
      set({ securityModalOpen: true });
      await activeAdapter.startSelfVerification();
    },
    startUserVerification: async (userId, roomId) => {
      set({ securityModalOpen: true });
      await activeAdapter.startUserVerification(userId, roomId);
    },
    acceptVerification: async () => {
      await activeAdapter.acceptVerification();
    },
    confirmSasMatch: async () => {
      await activeAdapter.confirmSasMatch();
    },
    mismatchSas: async () => {
      await activeAdapter.mismatchSas();
    },
    cancelVerification: async () => {
      await activeAdapter.cancelVerification();
    },
    dismissVerification: () => {
      activeAdapter.dismissVerification();
    },
  };
});
