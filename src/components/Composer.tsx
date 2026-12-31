import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
  type WheelEvent,
} from 'react';
import {
  BarChart3,
  Bold,
  Check,
  Clock,
  Code,
  ContactRound,
  Download,
  EyeOff,
  FileText,
  Film,
  Image as ImageIcon,
  Italic,
  Link2,
  ListChecks,
  Loader2,
  MapPin,
  Mic,
  Music,
  Paperclip,
  Pause,
  Play,
  Plus,
  Quote,
  SendHorizontal,
  Smile,
  Sparkles,
  Square,
  Strikethrough,
  Trash2,
  Underline,
  Video,
  Volume2,
  VolumeX,
  X,
  ArrowUpCircle,
} from 'lucide-react';
import { DEMO_ONLY } from '../config/hosting';
import {
  extractAudioWaveform,
  readAudioDuration,
  readImageDimensions,
  readVideoMetadata,
} from '../services/matrixMedia';
import { useAnimateOnChange } from '../hooks/useAnimateOnChange';
import { haptic } from '../services/haptics';
import { isKeptAsNotSent, sendErrorReason } from '../services/sendFailure';
import { parseTelegramStickerLink } from '../services/telegramStickers';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoom, MatrixTimelineEvent, RoomId } from '../types/matrix';
import { getLastEventPreview } from '../utils/format';
import { withShortcut } from '../utils/shortcuts';
import {
  compileTelegramMarkdownToMatrixHtml,
  type CustomEmoteRef,
} from '../utils/markdownToMatrixHtml';
import {
  findStickersForEmoji,
  resolveEmojiTrigger,
  USER_ACCOUNT_PACK_ROOM_ID,
  type StickerSuggestion,
} from '../utils/emojiStickers';
import {
  applySkinTone,
  detectEmojiShortcodeQuery,
  loadEmojiCatalog,
  searchEmojis,
  useEmojiCatalogReady,
  type EmojiSearchResult,
} from '../utils/emojiCatalog';
import { Avatar } from './Avatar';
import { MatrixStickerImage } from './MatrixStickerImage';
import { ReplyThumbnail } from './ReplyThumbnail';
import type { ComposerPopoverKind } from './ComposerPopovers';
import { ScheduleMessageModal } from './ScheduleMessageModal';

interface MentionCandidate {
  id: string;
  insertText: string;
  displayName: string;
  subtitle: string;
  colorIndex: number;
  avatarMxcUrl?: string;
  avatarUrl?: string;
  bridgeLabel?: string;
  isRoom?: boolean;
}

interface SlashCommandDef {
  name: string;
  usage: string;
  description: string;
  needsArg: boolean;
}

const SLASH_COMMANDS: SlashCommandDef[] = [
  { name: 'me', usage: '/me <action>', description: 'Send an action message', needsArg: true },
  { name: 'shrug', usage: '/shrug [text]', description: 'Append ¯\\_(ツ)_/¯', needsArg: false },
  { name: 'tableflip', usage: '/tableflip [text]', description: 'Append (╯°□°)╯︵ ┻━┻', needsArg: false },
  { name: 'plain', usage: '/plain <text>', description: 'Send unformatted plain text', needsArg: true },
  { name: 'topic', usage: '/topic <text>', description: 'Change the room topic', needsArg: true },
  { name: 'rename', usage: '/rename <name>', description: 'Change the room name', needsArg: true },
  { name: 'nick', usage: '/nick <name>', description: 'Change your display name', needsArg: true },
  { name: 'invite', usage: '/invite <@user:server>', description: 'Invite a user to this room', needsArg: true },
  { name: 'kick', usage: '/kick <@user:server> [reason]', description: 'Remove a member from this room', needsArg: true },
  { name: 'ban', usage: '/ban <@user:server> [reason]', description: 'Ban a user from this room', needsArg: true },
  { name: 'leave', usage: '/leave', description: 'Leave this room', needsArg: false },
];

const MENTION_TRIGGER_RE = /(?:^|[\s([{—–-])(@([a-z0-9._-]{0,32}))$/i;

function detectMentionQuery(
  text: string,
  cursorPos: number
): { query: string; tokenStart: number; tokenEnd: number } | null {
  if (!text || cursorPos < 1) return null;
  const before = text.slice(0, cursorPos);
  const match = MENTION_TRIGGER_RE.exec(before);
  if (!match) return null;
  const fullToken = match[1];
  return {
    query: match[2],
    tokenStart: cursorPos - fullToken.length,
    tokenEnd: cursorPos,
  };
}

const loadStickerEmojiPicker = () => import('./StickerEmojiPicker');
const StickerEmojiPicker = lazy(() =>
  loadStickerEmojiPicker().then((m) => ({ default: m.StickerEmojiPicker }))
);
const ComposerPopovers = lazy(() =>
  import('./ComposerPopovers').then((m) => ({ default: m.ComposerPopovers }))
);

interface ComposerProps {
  room: MatrixRoom;
  events: MatrixTimelineEvent[];
}

export function Composer({ room, events }: ComposerProps) {
  const currentUserId = useChatStore((s) => s.currentUserId);
  const users = useChatStore((s) => s.users);
  const resolvedEvents = useChatStore((s) => s.resolvedEvents);
  const activeThreadRootId = useChatStore((s) => s.activeThreadRootId);
  const imagePacks = useChatStore((s) => s.imagePacks);
  const enabledPackRooms = useChatStore((s) => s.enabledPackRooms);
  const recentStickers = useChatStore((s) => s.recentStickers);
  const recentEmojis = useChatStore((s) => s.recentEmojis);
  const emojiSkinTone = useChatStore((s) => s.emojiSkinTone);
  const stickerSuggestMode = useChatStore((s) => s.stickerSuggestMode);
  const replyToEventId = useChatStore((s) => s.replyToEventId);
  const replyQuoteText = useChatStore((s) => s.replyQuoteText);
  const editingEventId = useChatStore((s) => s.editingEventId);
  const voiceDraft = useChatStore((s) => s.voiceDraftByRoom[room.roomId] ?? null);

  const setReplyTo = useChatStore((s) => s.setReplyTo);
  const setEditingEvent = useChatStore((s) => s.setEditingEvent);
  const setVoiceDraft = useChatStore((s) => s.setVoiceDraft);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const keepKeyboardOpen = useChatStore((s) => s.chatPrefs.keepKeyboardOpen);
  const sendSticker = useChatStore((s) => s.sendSticker);
  const recordRecentEmoji = useChatStore((s) => s.recordRecentEmoji);
  const sendAttachment = useChatStore((s) => s.sendAttachment);
  const stageAttachments = useChatStore((s) => s.stageAttachments);
  const saveEdit = useChatStore((s) => s.saveEdit);
  const setRoomDraft = useChatStore((s) => s.setRoomDraft);
  const leaveRoom = useChatStore((s) => s.leaveRoom);
  const inviteUser = useChatStore((s) => s.inviteUser);
  const kickUser = useChatStore((s) => s.kickUser);
  const banUser = useChatStore((s) => s.banUser);
  const setRoomName = useChatStore((s) => s.setRoomName);
  const setRoomTopic = useChatStore((s) => s.setRoomTopic);
  const setMyProfile = useChatStore((s) => s.setMyProfile);
  const toggleMuteRoom = useChatStore((s) => s.toggleMuteRoom);
  const openUpgradedRoom = useChatStore((s) => s.openUpgradedRoom);
  const notifyTyping = useChatStore((s) => s.notifyTyping);
  const openTelegramImport = useChatStore((s) => s.openTelegramImport);
  const setInspectingPack = useChatStore((s) => s.setInspectingPack);
  const setVideoNoteRecorderOpen = useChatStore((s) => s.setVideoNoteRecorderOpen);
  const showToast = useChatStore((s) => s.showToast);
  const adapterMode = useChatStore((s) => s.adapterMode);
  const incomingShare = useChatStore((s) => s.incomingShare);
  const setIncomingShare = useChatStore((s) => s.setIncomingShare);
  const scheduleMessage = useChatStore((s) => s.scheduleMessage);
  const scheduledMessages = useChatStore((s) => s.scheduledMessages);

  const [text, setText] = useState(room.draft ?? '');
  const [cursorPos, setCursorPos] = useState((room.draft ?? '').length);
  const [hasSelection, setHasSelection] = useState(false);
  const [dismissedTgPack, setDismissedTgPack] = useState<string | null>(null);
  const [dismissedEmojiSuggest, setDismissedEmojiSuggest] = useState<string | null>(null);
  const [dismissedShortcodeKey, setDismissedShortcodeKey] = useState<string | null>(null);
  const [selectedEmojiIdx, setSelectedEmojiIdx] = useState(0);
  const [dismissedMentionKey, setDismissedMentionKey] = useState<string | null>(null);
  const [selectedMentionIdx, setSelectedMentionIdx] = useState(0);
  const [selectedSlashIdx, setSelectedSlashIdx] = useState(0);
  const [dismissedSlash, setDismissedSlash] = useState(false);
  const [selectedSuggestionIdx, setSelectedSuggestionIdx] = useState(-1);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [activePopover, setActivePopover] = useState<ComposerPopoverKind | null>(null);
  const [recordingSec, setRecordingSec] = useState<number | null>(null);
  const [recPaused, setRecPaused] = useState(false);
  const [confirmDiscardVoice, setConfirmDiscardVoice] = useState(false);
  const [draftPlaying, setDraftPlaying] = useState(false);
  const [draftProgress, setDraftProgress] = useState(0);
  const [liveRecLevels, setLiveRecLevels] = useState<number[]>(() => Array(20).fill(14));
  const [uploading, setUploading] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const suggestScrollRef = useRef<HTMLDivElement>(null);
  const suggestItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const emojiAutoItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const mentionAutoItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const recMeterTimerRef = useRef<number | null>(null);
  const recAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recStreamRef = useRef<MediaStream | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recSegmentStartRef = useRef<number>(0);
  const recAccumMsRef = useRef<number>(0);
  const recFinalizeActionRef = useRef<'send' | 'draft' | 'discard'>('draft');
  const recTargetRoomIdRef = useRef(room.roomId);
  const discardConfirmTimerRef = useRef<number | null>(null);
  const draftAudioRef = useRef<HTMLAudioElement | null>(null);

  const replyEvent = replyToEventId
    ? events.find((e) => e.eventId === replyToEventId) ?? resolvedEvents[replyToEventId]
    : undefined;
  const editingEvent = editingEventId ? events.find((e) => e.eventId === editingEventId) : undefined;

  // Sync draft when switching rooms (and auto-preserve any active recording into a voice draft!)
  useEffect(() => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive' &&
      recTargetRoomIdRef.current !== room.roomId
    ) {
      recFinalizeActionRef.current = 'draft';
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
      setRecordingSec(null);
      setRecPaused(false);
      showToast('Voice memo saved as draft in previous chat');
    }
    if (draftAudioRef.current) {
      draftAudioRef.current.pause();
      draftAudioRef.current = null;
    }
    setDraftPlaying(false);
    setDraftProgress(0);
    setConfirmDiscardVoice(false);
    setText(room.draft ?? '');
    setCursorPos((room.draft ?? '').length);
    setEmojiOpen(false);
    setAttachOpen(false);
    setActivePopover(null);
    setDismissedEmojiSuggest(null);
    setDismissedShortcodeKey(null);
    setSelectedEmojiIdx(0);
    setDismissedMentionKey(null);
    setSelectedMentionIdx(0);
    setSelectedSuggestionIdx(-1);
  }, [room.roomId]);

  // Populate composer when entering edit mode
  useEffect(() => {
    if (editingEvent) {
      setText(editingEvent.content.body);
      setCursorPos(editingEvent.content.body.length);
      textareaRef.current?.focus();
    }
  }, [editingEvent?.eventId]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    // A hidden composer (the chat pane while a phone shows the chat list) measures 0: keep the
    // natural one-row height instead of collapsing the field to nothing
    if (el.scrollHeight === 0) return;
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  // Voice note recording timer (freezes cleanly while paused)
  useEffect(() => {
    if (recordingSec === null || recPaused) {
      if (recTimerRef.current) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      return;
    }
    recTimerRef.current = window.setInterval(() => {
      const elapsedMs = recAccumMsRef.current + (Date.now() - recSegmentStartRef.current);
      setRecordingSec(Math.max(1, Math.floor(elapsedMs / 1000)));
    }, 250);
    return () => {
      if (recTimerRef.current) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
    };
  }, [recordingSec !== null, recPaused]);

  const hasOpenPopover = emojiOpen || attachOpen || activePopover !== null;

  const slashCommandQuery = useMemo(() => {
    if (hasOpenPopover || recordingSec !== null || Boolean(voiceDraft) || editingEvent || dismissedSlash) {
      return null;
    }
    const m = /^\/([a-z]*)$/i.exec(text);
    return m ? m[1].toLowerCase() : null;
  }, [hasOpenPopover, recordingSec, voiceDraft, editingEvent, dismissedSlash, text]);

  const slashCommandMatches = useMemo(() => {
    if (slashCommandQuery === null) return [];
    return SLASH_COMMANDS.filter(
      (c) =>
        c.name.startsWith(slashCommandQuery) ||
        c.description.toLowerCase().includes(slashCommandQuery)
    );
  }, [slashCommandQuery]);

  useEffect(() => {
    setSelectedSlashIdx(0);
  }, [slashCommandQuery]);

  useEffect(() => {
    if (!text.startsWith('/')) setDismissedSlash(false);
  }, [text]);

  const emojiShortcodeTrigger = useMemo(() => {
    if (hasOpenPopover || recordingSec !== null) return null;
    return detectEmojiShortcodeQuery(text, cursorPos);
  }, [hasOpenPopover, recordingSec, text, cursorPos]);

  // Pre-warm the lazy Emojibase chunk as soon as the user starts typing `:…` at a word boundary
  const prewarmEmojiCatalog =
    Boolean(emojiShortcodeTrigger) ||
    /(?:^|[\s([{—–-]):[a-z0-9_+-]{0,32}:?$/i.test(text.slice(0, cursorPos));
  const emojiCatalogReady = useEmojiCatalogReady(prewarmEmojiCatalog);

  const activeShortcodeKey = emojiShortcodeTrigger
    ? `${emojiShortcodeTrigger.tokenStart}:${emojiShortcodeTrigger.query.toLowerCase()}`
    : null;

  const customEmoteCatalog = useMemo(() => {
    const map: Record<string, CustomEmoteRef & { packName: string; mimeType?: string }> = {};
    const list: Array<CustomEmoteRef & { packName: string; mimeType?: string; searchText: string }> = [];

    const isRelevant = (pRoomId: string, stateKey: string) =>
      pRoomId === USER_ACCOUNT_PACK_ROOM_ID ||
      pRoomId === room.roomId ||
      Boolean(enabledPackRooms.rooms[pRoomId as keyof typeof enabledPackRooms.rooms]?.[stateKey]);

    const sortedPacks = [
      ...imagePacks.filter((p) => isRelevant(p.roomId, p.stateKey)),
      ...imagePacks.filter((p) => !isRelevant(p.roomId, p.stateKey)),
    ];

    for (const pack of sortedPacks) {
      for (const item of Object.values(pack.images)) {
        const cleanCode = item.shortcode.replace(/^:|:$/g, '').trim();
        if (!cleanCode || cleanCode.length < 2) continue;
        if (!/^[a-zA-Z0-9_+-]+$/.test(cleanCode)) continue;
        const lower = cleanCode.toLowerCase();
        if (map[lower]) continue;
        const entry = {
          shortcode: cleanCode,
          mxcUrl: item.mxcUrl,
          url: item.url,
          packName: pack.pack.display_name,
          mimeType: item.info.mimetype,
        };
        map[lower] = entry;
        list.push({
          ...entry,
          searchText: [cleanCode, item.body ?? '', pack.pack.display_name, ...(item.keywords ?? [])]
            .join(' ')
            .toLowerCase(),
        });
      }
    }
    return { map, list };
  }, [imagePacks, enabledPackRooms, room.roomId]);

  type AutocompleteChoice =
    | {
        kind: 'custom';
        key: string;
        shortcode: string;
        packName: string;
        mxcUrl?: string;
        url?: string;
        mimeType?: string;
      }
    | {
        kind: 'unicode';
        key: string;
        result: EmojiSearchResult;
      };

  const emojiAutocompleteResults = useMemo<AutocompleteChoice[]>(() => {
    if (!emojiShortcodeTrigger || activeShortcodeKey === dismissedShortcodeKey) {
      return [];
    }
    const q = emojiShortcodeTrigger.query.toLowerCase();
    const customHits: AutocompleteChoice[] = customEmoteCatalog.list
      .filter((e) => e.shortcode.toLowerCase().includes(q) || e.searchText.includes(q))
      .slice(0, 6)
      .map((e) => ({
        kind: 'custom',
        key: `custom:${e.shortcode}`,
        shortcode: e.shortcode,
        packName: e.packName,
        mxcUrl: e.mxcUrl,
        url: e.url,
        mimeType: e.mimeType,
      }));

    const unicodeHits: AutocompleteChoice[] = emojiCatalogReady
      ? searchEmojis(emojiShortcodeTrigger.query, {
          recentEmojis,
          limit: 20,
        }).map((result) => ({
          kind: 'unicode',
          key: result.entry.hexcode,
          result,
        }))
      : [];

    // Put exact custom emote matches at the very top, otherwise unicode exact matches first
    const exactCustom = customHits.filter(
      (c) => c.kind === 'custom' && c.shortcode.toLowerCase() === q
    );
    const otherCustom = customHits.filter(
      (c) => !(c.kind === 'custom' && c.shortcode.toLowerCase() === q)
    );
    return [...exactCustom, ...unicodeHits.slice(0, 4), ...otherCustom, ...unicodeHits.slice(4)];
  }, [
    emojiShortcodeTrigger,
    activeShortcodeKey,
    dismissedShortcodeKey,
    customEmoteCatalog.list,
    recentEmojis,
    emojiCatalogReady,
  ]);

  useEffect(() => {
    if (!activeShortcodeKey && dismissedShortcodeKey !== null) {
      setDismissedShortcodeKey(null);
    }
  }, [activeShortcodeKey, dismissedShortcodeKey]);

  useEffect(() => {
    setSelectedEmojiIdx(0);
  }, [activeShortcodeKey, emojiAutocompleteResults.length]);

  useEffect(() => {
    if (emojiAutocompleteResults.length === 0) return;
    const el = emojiAutoItemRefs.current[selectedEmojiIdx];
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selectedEmojiIdx, emojiAutocompleteResults.length]);

  const mentionTrigger = useMemo(() => {
    if (hasOpenPopover || recordingSec !== null || emojiShortcodeTrigger) return null;
    return detectMentionQuery(text, cursorPos);
  }, [hasOpenPopover, recordingSec, emojiShortcodeTrigger, text, cursorPos]);

  const activeMentionKey = mentionTrigger
    ? `${mentionTrigger.tokenStart}:${mentionTrigger.query.toLowerCase()}`
    : null;

  const mentionCandidates = useMemo<MentionCandidate[]>(() => {
    if (!mentionTrigger || activeMentionKey === dismissedMentionKey) return [];
    const q = mentionTrigger.query.toLowerCase();
    const out: MentionCandidate[] = [];

    for (const memberId of room.memberIds) {
      if (memberId === currentUserId) continue;
      const u = users[memberId];
      const displayName = u?.displayName || memberId.split(':')[0].replace(/^@/, '');
      const localpart = memberId.split(':')[0].replace(/^@/, '');
      const hay = `${displayName} ${localpart} ${memberId}`.toLowerCase();
      if (q && !hay.includes(q)) continue;
      out.push({
        id: memberId,
        insertText: `${memberId} `,
        displayName,
        subtitle: memberId,
        colorIndex: u?.avatarColor ?? 0,
        avatarMxcUrl: u?.avatarMxcUrl,
        avatarUrl: u?.avatarUrl,
        bridgeLabel: u?.bridged?.protocolName,
      });
    }

    if (
      (room.roomKind === 'group' || room.roomKind === 'space') &&
      (!q || 'room'.includes(q) || 'everyone'.includes(q) || 'all'.includes(q))
    ) {
      out.push({
        id: '@room',
        insertText: '@room ',
        displayName: 'Notify Everyone',
        subtitle: '@room',
        colorIndex: 5,
        isRoom: true,
      });
    }

    return out.slice(0, 12);
  }, [mentionTrigger, activeMentionKey, dismissedMentionKey, room.memberIds, room.roomKind, currentUserId, users]);

  useEffect(() => {
    if (!activeMentionKey && dismissedMentionKey !== null) {
      setDismissedMentionKey(null);
    }
  }, [activeMentionKey, dismissedMentionKey]);

  useEffect(() => {
    setSelectedMentionIdx(0);
  }, [activeMentionKey, mentionCandidates.length]);

  useEffect(() => {
    if (mentionCandidates.length === 0) return;
    const el = mentionAutoItemRefs.current[selectedMentionIdx];
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selectedMentionIdx, mentionCandidates.length]);

  const emojiTrigger = useMemo(
    () =>
      !editingEvent &&
      !hasOpenPopover &&
      recordingSec === null &&
      emojiAutocompleteResults.length === 0
        ? resolveEmojiTrigger(text)
        : null,
    [editingEvent, hasOpenPopover, recordingSec, emojiAutocompleteResults.length, text, emojiCatalogReady]
  );

  const standaloneEmoji = emojiTrigger?.normalizedEmoji ?? null;

  const stickerSuggestions = useMemo(() => {
    if (!standaloneEmoji || standaloneEmoji === dismissedEmojiSuggest) return [];
    return findStickersForEmoji({
      normalizedEmoji: standaloneEmoji,
      imagePacks,
      enabledPackRooms,
      activeRoomId: room.roomId,
      recentStickers,
      mode: stickerSuggestMode,
    });
  }, [
    standaloneEmoji,
    dismissedEmojiSuggest,
    imagePacks,
    enabledPackRooms,
    room.roomId,
    recentStickers,
    stickerSuggestMode,
  ]);

  useEffect(() => {
    if (!standaloneEmoji && dismissedEmojiSuggest !== null) {
      setDismissedEmojiSuggest(null);
    }
  }, [standaloneEmoji, dismissedEmojiSuggest]);

  useEffect(() => {
    setSelectedSuggestionIdx(-1);
  }, [standaloneEmoji, stickerSuggestions.length]);

  useEffect(() => {
    if (selectedSuggestionIdx < 0) return;
    const el = suggestItemRefs.current[selectedSuggestionIdx];
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [selectedSuggestionIdx]);

  const trimmed = text.trim();
  const isEditingMediaCaption = Boolean(editingEvent?.content.media);
  const canSend = trimmed.length > 0 || isEditingMediaCaption;

  // The round button's icon (microphone, send, save) turns into the next one instead of just
  // swapping. Not when the chat opens: only a change while it is open plays it
  const fabIconKind =
    canSend && recordingSec === null && !voiceDraft
      ? editingEvent
        ? 'save'
        : 'send'
      : recordingSec !== null || voiceDraft
        ? 'send'
        : 'mic';
  const fabIconRef = useRef<HTMLSpanElement>(null);
  useAnimateOnChange(
    fabIconRef,
    fabIconKind,
    [
      { transform: 'scale(0.4) rotate(-60deg)', opacity: 0 },
      { transform: 'none', opacity: 1 },
    ],
    { duration: 220, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
  );
  const detectedTgLink = parseTelegramStickerLink(text);
  const showTgImportPrompt = Boolean(
    detectedTgLink && detectedTgLink.shortName !== dismissedTgPack && !editingEvent
  );

  const handleChange = (val: string, nextCursor?: number) => {
    setText(val);
    setCursorPos(nextCursor ?? val.length);
    if (!editingEvent) {
      setRoomDraft(room.roomId, val);
      notifyTyping(room.roomId, val.trim().length > 0);
    }
  };

  const insertEmojiAtCursor = (emoji: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? cursorPos;
    const end = el?.selectionEnd ?? cursorPos;
    const nextText = `${text.slice(0, start)}${emoji}${text.slice(end)}`;
    const nextPos = start + emoji.length;
    recordRecentEmoji(emoji);
    handleChange(nextText, nextPos);
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleSelectAutocompleteChoice = (choice: AutocompleteChoice) => {
    if (!emojiShortcodeTrigger) return;
    const inserted =
      choice.kind === 'custom'
        ? `:${choice.shortcode}: `
        : applySkinTone(choice.result.entry, emojiSkinTone);
    const { tokenStart, tokenEnd } = emojiShortcodeTrigger;
    const nextText = `${text.slice(0, tokenStart)}${inserted}${text.slice(tokenEnd)}`;
    const nextPos = tokenStart + inserted.length;
    if (choice.kind === 'unicode') {
      recordRecentEmoji(inserted);
    }
    setDismissedShortcodeKey(null);
    setSelectedEmojiIdx(0);
    handleChange(nextText, nextPos);
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleSelectMention = (candidate: MentionCandidate) => {
    if (!mentionTrigger) return;
    const { tokenStart, tokenEnd } = mentionTrigger;
    const nextText = `${text.slice(0, tokenStart)}${candidate.insertText}${text.slice(tokenEnd)}`;
    const nextPos = tokenStart + candidate.insertText.length;
    setDismissedMentionKey(null);
    setSelectedMentionIdx(0);
    handleChange(nextText, nextPos);
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleSubmit = async () => {
    if (!canSend) return;
    haptic('tap');
    const typed = text;
    try {
      await submitTypedText();
    } catch (err) {
      // The message is in the chat with a red mark, and Retry and Delete on it
      if (isKeptAsNotSent(err)) {
        showToast(`Not sent: ${sendErrorReason(err)}. Tap the red mark to try again`);
        return;
      }
      // Nothing reached the chat: the text comes back, to send again, unless something new was typed
      setText((current) => current || typed);
      showToast(`Not sent: ${sendErrorReason(err)}`);
    }
  };

  /** Puts what is typed in the composer on the queue for that time, and clears it, as a send would */
  const scheduleCurrentText = (sendAt: number) => {
    if (!trimmed) return;
    const compiled = compileTelegramMarkdownToMatrixHtml(
      trimmed,
      users,
      room.memberIds,
      customEmoteCatalog.map
    );
    scheduleMessage({
      roomId: room.roomId,
      preview: trimmed.length > 120 ? `${trimmed.slice(0, 120)}…` : trimmed,
      sendAt,
      content: {
        msgtype: 'm.text',
        body: compiled.body,
        format: compiled.format,
        formattedBody: compiled.formattedBody,
        mentionedUserIds: compiled.mentionedUserIds,
        mentionRoom: compiled.mentionRoom,
      },
    });
    setText('');
    setCursorPos(0);
    setRoomDraft(room.roomId, '');
    notifyTyping(room.roomId, false);
    setScheduleOpen(false);
    showToast(`Scheduled for ${new Date(sendAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`);
  };

  const submitTypedText = async () => {
    notifyTyping(room.roomId, false);
    setHasSelection(false);
    if (editingEvent) {
      await saveEdit(editingEvent.eventId, trimmed);
      setText('');
      setCursorPos(0);
      return;
    }
    setText('');
    setCursorPos(0);

    // Matrix & Telegram slash commands (`/me`, `/shrug`, `/tableflip`, `/plain`, `/topic`, `/rename`, `/nick`, `/invite`, `/kick`, `/ban`, `/leave`)
    if (trimmed.startsWith('/')) {
      const cmdMatch = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(trimmed);
      if (cmdMatch) {
        const cmd = cmdMatch[1].toLowerCase();
        const arg = (cmdMatch[2] ?? '').trim();

        if (cmd === 'me' && arg) {
          const compiled = compileTelegramMarkdownToMatrixHtml(
            arg,
            users,
            room.memberIds,
            customEmoteCatalog.map
          );
          await sendMessage({
            msgtype: 'm.emote',
            body: compiled.body,
            format: compiled.format,
            formattedBody: compiled.formattedBody,
            mentionedUserIds: compiled.mentionedUserIds,
            mentionRoom: compiled.mentionRoom,
          });
          return;
        }

        if (cmd === 'shrug') {
          await sendMessage({
            msgtype: 'm.text',
            body: arg ? `${arg} ¯\\_(ツ)_/¯` : '¯\\_(ツ)_/¯',
          });
          return;
        }

        if (cmd === 'tableflip') {
          await sendMessage({
            msgtype: 'm.text',
            body: arg ? `${arg} (╯°□°)╯︵ ┻━┻` : '(╯°□°)╯︵ ┻━┻',
          });
          return;
        }

        if (cmd === 'plain' && arg) {
          await sendMessage({ msgtype: 'm.text', body: arg });
          return;
        }

        if (cmd === 'topic') {
          try {
            await setRoomTopic(room.roomId, arg);
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Unable to change room topic');
          }
          return;
        }

        if (cmd === 'rename') {
          if (!arg) {
            showToast('Usage: /rename <new room name>');
            return;
          }
          try {
            await setRoomName(room.roomId, arg);
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Unable to rename room');
          }
          return;
        }

        if (cmd === 'nick') {
          if (!arg) {
            showToast('Usage: /nick <display name>');
            return;
          }
          try {
            await setMyProfile({ displayName: arg });
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Unable to update display name');
          }
          return;
        }

        if (cmd === 'invite') {
          if (!arg) {
            showToast('Usage: /invite @user:homeserver.org');
            return;
          }
          try {
            await inviteUser(room.roomId, arg as typeof currentUserId);
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Unable to invite user');
          }
          return;
        }

        if (cmd === 'kick' || cmd === 'ban') {
          const [targetId, ...reasonParts] = arg.split(/\s+/).filter(Boolean);
          if (!targetId || !targetId.startsWith('@')) {
            showToast(`Usage: /${cmd} @user:homeserver.org [reason]`);
            return;
          }
          const reason = reasonParts.join(' ') || undefined;
          try {
            if (cmd === 'kick') {
              await kickUser(room.roomId, targetId as typeof currentUserId, reason);
            } else {
              await banUser(room.roomId, targetId as typeof currentUserId, reason);
            }
          } catch (err) {
            showToast(err instanceof Error ? err.message : `Unable to ${cmd} user`);
          }
          return;
        }

        if (cmd === 'leave') {
          if (room.roomKind === 'saved') {
            showToast('Cannot leave Saved Messages via /leave');
            return;
          }
          if (window.confirm(`Leave "${room.name}"?`)) {
            try {
              await leaveRoom(room.roomId);
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Unable to leave room');
            }
          }
          return;
        }
      }
    }

    const compiled = compileTelegramMarkdownToMatrixHtml(
      trimmed,
      users,
      room.memberIds,
      customEmoteCatalog.map
    );
    await sendMessage({
      msgtype: 'm.text',
      body: compiled.body,
      format: compiled.format,
      formattedBody: compiled.formattedBody,
      mentionedUserIds: compiled.mentionedUserIds,
      mentionRoom: compiled.mentionRoom,
    });
  };

  /**
   * Telegram-style inline formatting wrapper (works for both keyboard shortcuts and selection toolbar).
   */
  const applyFormatWrap = (
    kind: 'bold' | 'italic' | 'underline' | 'strike' | 'spoiler' | 'code' | 'quote' | 'link'
  ) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const before = text.slice(0, start);
    const selected = text.slice(start, end);
    const after = text.slice(end);

    let nextText = text;
    let nextSelStart = start;
    let nextSelEnd = end;

    if (kind === 'quote') {
      const target = selected || 'quote';
      const quoted = target
        .split('\n')
        .map((line) => (line.startsWith('> ') ? line.slice(2) : `> ${line}`))
        .join('\n');
      const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');
      const prefix = needsLeadingNewline ? '\n' : '';
      nextText = `${before}${prefix}${quoted}${after}`;
      nextSelStart = before.length + prefix.length;
      nextSelEnd = nextSelStart + quoted.length;
    } else if (kind === 'link') {
      const label = selected || 'link text';
      const urlPlaceholder = 'https://';
      const inserted = `[${label}](${urlPlaceholder})`;
      nextText = `${before}${inserted}${after}`;
      nextSelStart = before.length + label.length + 3;
      nextSelEnd = nextSelStart + urlPlaceholder.length;
    } else {
      const delim =
        kind === 'bold'
          ? '**'
          : kind === 'italic'
          ? '*'
          : kind === 'underline'
          ? '__'
          : kind === 'strike'
          ? '~~'
          : kind === 'spoiler'
          ? '||'
          : selected.includes('\n')
          ? '```\n'
          : '`';
      const closeDelim = delim === '```\n' ? '\n```' : delim;

      if (selected.length > 0 && before.endsWith(delim) && after.startsWith(closeDelim)) {
        nextText = `${before.slice(0, -delim.length)}${selected}${after.slice(closeDelim.length)}`;
        nextSelStart = start - delim.length;
        nextSelEnd = end - delim.length;
      } else {
        nextText = `${before}${delim}${selected}${closeDelim}${after}`;
        nextSelStart = start + delim.length;
        nextSelEnd = end + delim.length;
      }
    }

    handleChange(nextText);
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(nextSelStart, nextSelEnd);
      setHasSelection(nextSelStart !== nextSelEnd);
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'b' && !e.shiftKey) {
        e.preventDefault();
        applyFormatWrap('bold');
        return;
      }
      if (key === 'i' && !e.shiftKey) {
        e.preventDefault();
        applyFormatWrap('italic');
        return;
      }
      if (key === 'u' && !e.shiftKey) {
        e.preventDefault();
        applyFormatWrap('underline');
        return;
      }
      if (key === 'x' && e.shiftKey) {
        e.preventDefault();
        applyFormatWrap('strike');
        return;
      }
      if (key === 'p' && e.shiftKey) {
        e.preventDefault();
        applyFormatWrap('spoiler');
        return;
      }
      if ((key === 'm' && e.shiftKey) || (key === 'e' && !e.shiftKey)) {
        e.preventDefault();
        applyFormatWrap('code');
        return;
      }
      if (key === 'k' && !e.shiftKey) {
        e.preventDefault();
        applyFormatWrap('link');
        return;
      }
    }

    // Telegram-style keyboard navigation for `/` slash command autocomplete
    if (slashCommandMatches.length > 0 && slashCommandQuery !== null) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedSlashIdx((prev) =>
          prev >= slashCommandMatches.length - 1 ? 0 : prev + 1
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedSlashIdx((prev) =>
          prev <= 0 ? slashCommandMatches.length - 1 : prev - 1
        );
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        const chosen = slashCommandMatches[selectedSlashIdx] ?? slashCommandMatches[0];
        if (chosen) {
          if (e.key === 'Enter' && !chosen.needsArg && slashCommandQuery === chosen.name) {
            e.preventDefault();
            void handleSubmit();
            return;
          }
          e.preventDefault();
          const inserted = `/${chosen.name}${chosen.needsArg ? ' ' : ''}`;
          setText(inserted);
          setCursorPos(inserted.length);
          setDismissedSlash(false);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissedSlash(true);
        return;
      }
    }

    // Telegram-style keyboard navigation for `@mention` autocomplete
    if (mentionCandidates.length > 0 && mentionTrigger) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedMentionIdx((prev) =>
          prev >= mentionCandidates.length - 1 ? 0 : prev + 1
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedMentionIdx((prev) =>
          prev <= 0 ? mentionCandidates.length - 1 : prev - 1
        );
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        const chosen = mentionCandidates[selectedMentionIdx] ?? mentionCandidates[0];
        if (chosen) handleSelectMention(chosen);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (activeMentionKey) setDismissedMentionKey(activeMentionKey);
        return;
      }
    }

    // Telegram-style keyboard navigation for `:emoji_name` shortcode autocomplete
    if (emojiAutocompleteResults.length > 0 && emojiShortcodeTrigger) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedEmojiIdx((prev) =>
          prev >= emojiAutocompleteResults.length - 1 ? 0 : prev + 1
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedEmojiIdx((prev) =>
          prev <= 0 ? emojiAutocompleteResults.length - 1 : prev - 1
        );
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        const chosen = emojiAutocompleteResults[selectedEmojiIdx] ?? emojiAutocompleteResults[0];
        if (chosen) handleSelectAutocompleteChoice(chosen);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (activeShortcodeKey) setDismissedShortcodeKey(activeShortcodeKey);
        return;
      }
    }

    // Telegram-style keyboard navigation for the emoji -> sticker suggestion strip
    if (stickerSuggestions.length > 0) {
      if (e.key === 'Tab') {
        e.preventDefault();
        setSelectedSuggestionIdx((prev) => {
          if (e.shiftKey) {
            return prev <= 0 ? stickerSuggestions.length - 1 : prev - 1;
          }
          return prev < 0 || prev >= stickerSuggestions.length - 1 ? 0 : prev + 1;
        });
        return;
      }
      if (e.key === 'ArrowUp' && selectedSuggestionIdx === -1) {
        e.preventDefault();
        setSelectedSuggestionIdx(0);
        return;
      }
      if (selectedSuggestionIdx >= 0) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setSelectedSuggestionIdx((prev) =>
            prev >= stickerSuggestions.length - 1 ? 0 : prev + 1
          );
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setSelectedSuggestionIdx((prev) =>
            prev <= 0 ? stickerSuggestions.length - 1 : prev - 1
          );
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSelectedSuggestionIdx(-1);
          return;
        }
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (selectedSuggestionIdx >= 0 && stickerSuggestions[selectedSuggestionIdx]) {
        void handlePickSuggestedSticker(stickerSuggestions[selectedSuggestionIdx]);
        return;
      }
      void handleSubmit();
      return;
    }
    // Signature Telegram shortcut: ArrowUp on empty input edits your last sent text message
    if (e.key === 'ArrowUp' && text.length === 0 && !editingEvent) {
      const lastMine = [...events]
        .reverse()
        .find((ev) => ev.senderId === currentUserId && ev.type !== 'm.sticker' && ev.content.msgtype === 'm.text');
      if (lastMine) {
        e.preventDefault();
        setEditingEvent(lastMine.eventId);
      }
    }
    if (e.key === 'Escape') {
      if (selectedSuggestionIdx >= 0) {
        setSelectedSuggestionIdx(-1);
      } else if (stickerSuggestions.length > 0 && standaloneEmoji) {
        setDismissedEmojiSuggest(standaloneEmoji);
      } else if (editingEvent) {
        setEditingEvent(null);
        setText('');
      } else if (replyEvent) {
        setReplyTo(null);
      }
    }
  };

  const handlePickSuggestedSticker = async (suggestion: StickerSuggestion) => {
    const { pack, item } = suggestion;
    setText('');
    setRoomDraft(room.roomId, '');
    notifyTyping(room.roomId, false);
    setDismissedEmojiSuggest(null);
    setSelectedSuggestionIdx(-1);
    await sendSticker({
      body: item.body ?? item.shortcode,
      url: item.url,
      mxcUrl: item.mxcUrl,
      info: item.info,
      packRoomId: pack.roomId,
      packStateKey: pack.stateKey,
      shortcode: item.shortcode,
    });
    textareaRef.current?.focus();
  };

  const handleSuggestWheel = (e: WheelEvent<HTMLDivElement>) => {
    const el = suggestScrollRef.current;
    if (!el) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    }
  };

  const stopLiveMeter = () => {
    if (recMeterTimerRef.current !== null) {
      window.clearInterval(recMeterTimerRef.current);
      recMeterTimerRef.current = null;
    }
    if (recAudioCtxRef.current) {
      void recAudioCtxRef.current.close().catch(() => {});
      recAudioCtxRef.current = null;
    }
    setLiveRecLevels(Array(20).fill(14));
  };

  const startLiveMeter = (stream: MediaStream | null) => {
    stopLiveMeter();
    if (stream) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 128;
          analyser.smoothingTimeConstant = 0.65;
          source.connect(analyser);
          recAudioCtxRef.current = ctx;

          const data = new Uint8Array(analyser.fftSize);
          recMeterTimerRef.current = window.setInterval(() => {
            analyser.getByteTimeDomainData(data);
            let sumSq = 0;
            for (let i = 0; i < data.length; i += 1) {
              const norm = (data[i] - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / data.length);
            const pct = Math.max(14, Math.min(100, Math.round(14 + rms * 290)));
            setLiveRecLevels((prev) => [...prev.slice(1), pct]);
          }, 70);
          return;
        }
      } catch {
        // fall through to gentle simulated wave
      }
    }
    recMeterTimerRef.current = window.setInterval(() => {
      const pct = Math.max(16, Math.min(88, Math.round(24 + Math.random() * 58)));
      setLiveRecLevels((prev) => [...prev.slice(1), pct]);
    }, 90);
  };

  const stopStreamTracks = () => {
    stopLiveMeter();
    recStreamRef.current?.getTracks().forEach((t) => t.stop());
    recStreamRef.current = null;
  };

  useEffect(() => {
    return () => {
      if (discardConfirmTimerRef.current !== null) {
        window.clearTimeout(discardConfirmTimerRef.current);
      }
      if (draftAudioRef.current) {
        draftAudioRef.current.pause();
        draftAudioRef.current = null;
      }
      // On unmount, preserve active recording as a room draft instead of discarding it!
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        recFinalizeActionRef.current = 'draft';
        mediaRecorderRef.current.stop();
        mediaRecorderRef.current = null;
      } else {
        stopStreamTracks();
      }
    };
  }, []);

  // Content shared from another app into this chat (ShareTargetModal): its files are staged as
  // attachments and its text joins the draft, so the user can add a caption and send. A locked
  // chat (below) takes nothing: ShareTargetModal does not offer it, and stageLocalFile is only
  // defined past the locked composers' early return
  const takeIncomingShare = useEffectEvent(() => {
    if (!incomingShare || incomingShare.targetRoomId !== room.roomId) return;
    setIncomingShare(null);
    if (room.tombstone || room.readOnly) return;
    for (const file of incomingShare.files) void stageLocalFile(file);
    if (incomingShare.text) {
      // The chat's saved draft, not `text`: when picking the chat just switched rooms, `text` still
      // holds the previous chat's draft for this one render
      const draft = room.draft ?? '';
      const next = draft ? `${draft}\n${incomingShare.text}` : incomingShare.text;
      setText(next);
      setCursorPos(next.length);
      setRoomDraft(room.roomId, next);
    }
  });
  useEffect(() => {
    takeIncomingShare();
  }, [incomingShare, room.roomId]);

  // Locked composers return after the last hook: an earlier return would change the hook
  // count between renders and crash the whole app when a room becomes read-only or upgraded
  if (room.tombstone) {
    // An upgraded room is closed for sending; the only move is to its replacement
    return (
      <div className="composer-dock">
        <button
          type="button"
          className="readonly-channel-bar"
          onClick={() => void openUpgradedRoom(room.roomId)}
        >
          <ArrowUpCircle size={18} />
          Room upgraded — open the new room
        </button>
      </div>
    );
  }

  if (room.readOnly) {
    return (
      <div className="composer-dock">
        <button
          type="button"
          className="readonly-channel-bar"
          onClick={() => void toggleMuteRoom(room.roomId)}
        >
          {room.muted ? <Volume2 size={18} /> : <VolumeX size={18} />}
          {room.muted ? 'Unmute Channel' : 'Mute Channel'}
        </button>
      </div>
    );
  }

  const stageLocalFile = async (
    file: File,
    forcedKind?: 'media' | 'image' | 'video' | 'audio' | 'file'
  ) => {
    setAttachOpen(false);
    const isVideo =
      forcedKind === 'video' ||
      file.type.startsWith('video/') ||
      /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name);
    const isAudio =
      !isVideo &&
      (forcedKind === 'audio' ||
        file.type.startsWith('audio/') ||
        /\.(mp3|m4a|wav|ogg|opus|flac|aac)$/i.test(file.name));
    const isImage =
      !isVideo && !isAudio && (forcedKind === 'image' || file.type.startsWith('image/'));
    const dims = isImage ? await readImageDimensions(file) : null;
    const vidMeta = isVideo ? await readVideoMetadata(file) : null;
    const audioDur = isAudio ? await readAudioDuration(file) : undefined;
    const ext =
      file.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') ||
      (isVideo ? 'mp4' : isAudio ? 'mp3' : 'png');
    const filename =
      file.name && file.name !== 'image.png'
        ? file.name
        : isVideo
        ? `video-${Date.now()}.${ext}`
        : isAudio
        ? `audio-${Date.now()}.${ext}`
        : isImage
        ? `pasted-image-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${ext}`
        : `file-${Date.now()}`;

    stageAttachments([
      {
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        filename,
        mimeType:
          file.type ||
          (isVideo
            ? 'video/mp4'
            : isAudio
            ? 'audio/mpeg'
            : isImage
            ? 'image/png'
            : 'application/octet-stream'),
        kind: isVideo ? 'video' : isAudio ? 'audio' : isImage ? 'image' : 'file',
        isVoice: isAudio ? false : undefined,
        previewUrl: isImage || isVideo || isAudio ? URL.createObjectURL(file) : undefined,
        width: vidMeta?.width ?? dims?.width,
        height: vidMeta?.height ?? dims?.height,
        durationSec: vidMeta?.durationSec ?? audioDur,
        thumbnailBlob: vidMeta?.thumbnailBlob,
        thumbnailMimeType: vidMeta?.thumbnailMimeType,
        thumbnailWidth: vidMeta?.thumbnailWidth,
        thumbnailHeight: vidMeta?.thumbnailHeight,
        thumbnailPreviewUrl: vidMeta?.thumbnailPreviewUrl,
      },
    ]);
  };

  const handleFileInputChange = (
    e: ChangeEvent<HTMLInputElement>,
    forcedKind: 'media' | 'image' | 'audio' | 'file'
  ) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    for (const file of files) {
      void stageLocalFile(file, forcedKind);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void stageLocalFile(file, 'image');
          return;
        }
      }
    }
  };

  const resetConfirmDiscard = () => {
    setConfirmDiscardVoice(false);
    if (discardConfirmTimerRef.current !== null) {
      window.clearTimeout(discardConfirmTimerRef.current);
      discardConfirmTimerRef.current = null;
    }
  };

  const stopDraftAudio = () => {
    if (draftAudioRef.current) {
      draftAudioRef.current.pause();
      draftAudioRef.current = null;
    }
    setDraftPlaying(false);
    setDraftProgress(0);
  };

  const discardVoiceNow = () => {
    resetConfirmDiscard();
    stopDraftAudio();
    if (recordingSec !== null) {
      recFinalizeActionRef.current = 'discard';
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      mediaRecorderRef.current = null;
      stopStreamTracks();
      setRecordingSec(null);
      setRecPaused(false);
    }
    if (voiceDraft) {
      setVoiceDraft(room.roomId, null);
    }
  };

  const handleRequestDiscardVoice = () => {
    const elapsed = recordingSec ?? voiceDraft?.durationSec ?? 0;
    // Protect voice memos >= 5s from accidental single-tap deletion on mobile touchscreens
    if (elapsed >= 5 && !confirmDiscardVoice) {
      setConfirmDiscardVoice(true);
      if (discardConfirmTimerRef.current !== null) {
        window.clearTimeout(discardConfirmTimerRef.current);
      }
      discardConfirmTimerRef.current = window.setTimeout(() => {
        setConfirmDiscardVoice(false);
      }, 3500);
      return;
    }
    discardVoiceNow();
  };

  const togglePauseResumeRecording = () => {
    resetConfirmDiscard();
    const recorder = mediaRecorderRef.current;
    if (!recPaused) {
      recAccumMsRef.current += Math.max(0, Date.now() - recSegmentStartRef.current);
      if (recorder && recorder.state === 'recording' && typeof recorder.pause === 'function') {
        try {
          recorder.pause();
        } catch {
          // ignore if browser doesn't support MediaRecorder.pause()
        }
      }
      stopLiveMeter();
      setRecPaused(true);
    } else {
      recSegmentStartRef.current = Date.now();
      if (recorder && recorder.state === 'paused' && typeof recorder.resume === 'function') {
        try {
          recorder.resume();
        } catch {
          // ignore
        }
      }
      startLiveMeter(recStreamRef.current);
      setRecPaused(false);
    }
  };

  const finalizeRecording = async (action: 'send' | 'draft') => {
    resetConfirmDiscard();
    const totalMs =
      recAccumMsRef.current + (recPaused ? 0 : Math.max(0, Date.now() - recSegmentStartRef.current));
    const dur = Math.max(1, Math.round(totalMs / 1000), recordingSec ?? 1);
    setRecordingSec(null);
    setRecPaused(false);

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      recFinalizeActionRef.current = action;
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
      return;
    }

    stopLiveMeter();
    const simulatedWaveform = Array.from({ length: 26 }, () => 20 + Math.floor(Math.random() * 75));
    if (action === 'draft') {
      setVoiceDraft(room.roomId, {
        blob: null,
        mimeType: 'audio/ogg',
        ext: 'ogg',
        durationSec: dur,
        waveform: simulatedWaveform,
      });
      return;
    }

    await sendMessage({
      msgtype: 'm.audio',
      body: `Voice message (0:${dur.toString().padStart(2, '0')})`,
      media: {
        kind: 'audio',
        isVoice: true,
        name: `voice-${Date.now()}.ogg`,
        mimeType: 'audio/ogg',
        durationSec: dur,
        waveform: simulatedWaveform,
      },
    });
  };

  /** A voice message that did not reach the chat stays as a draft, to send again, instead of being lost */
  const keepVoiceAfterFailedSend = (
    err: unknown,
    roomId: RoomId,
    draft: NonNullable<typeof voiceDraft>,
  ) => {
    if (isKeptAsNotSent(err)) {
      showToast(`Not sent: ${sendErrorReason(err)}. Tap the red mark to try again`);
      return;
    }
    setVoiceDraft(roomId, draft);
    showToast(`Voice message not sent: ${sendErrorReason(err)}. It is kept as a draft`);
  };

  const sendVoiceDraft = async () => {
    if (!voiceDraft || uploading) return;
    resetConfirmDiscard();
    stopDraftAudio();
    const draft = voiceDraft;
    setVoiceDraft(room.roomId, null);

    if (draft.blob) {
      setUploading(true);
      try {
        await sendAttachment({
          file: draft.blob,
          filename: `voice-${Date.now()}.${draft.ext}`,
          mimeType: draft.mimeType.split(';')[0],
          kind: 'audio',
          isVoice: true,
          durationSec: draft.durationSec,
          waveform: draft.waveform,
        });
      } catch (err) {
        keepVoiceAfterFailedSend(err, room.roomId, draft);
      } finally {
        setUploading(false);
      }
    } else {
      await sendMessage({
        msgtype: 'm.audio',
        body: `Voice message (${Math.floor(draft.durationSec / 60)}:${(draft.durationSec % 60)
          .toString()
          .padStart(2, '0')})`,
        media: {
          kind: 'audio',
          isVoice: true,
          name: `voice-${Date.now()}.${draft.ext}`,
          mimeType: draft.mimeType,
          durationSec: draft.durationSec,
          waveform: draft.waveform,
        },
      });
    }
  };

  const toggleDraftPlayback = () => {
    if (!voiceDraft?.previewUrl) return;
    if (!draftAudioRef.current) {
      const audio = new Audio(voiceDraft.previewUrl);
      audio.addEventListener('timeupdate', () => {
        if (audio.duration > 0 && Number.isFinite(audio.duration)) {
          setDraftProgress(audio.currentTime / audio.duration);
        }
      });
      audio.addEventListener('ended', () => {
        setDraftPlaying(false);
        setDraftProgress(0);
      });
      draftAudioRef.current = audio;
    }
    const audio = draftAudioRef.current;
    if (draftPlaying) {
      audio.pause();
      setDraftPlaying(false);
    } else {
      void audio.play().then(
        () => setDraftPlaying(true),
        () => setDraftPlaying(false)
      );
    }
  };

  const handleVoiceAction = async () => {
    // If a reviewed voice draft is ready, tapping Send sends it
    if (voiceDraft) {
      haptic('tap');
      await sendVoiceDraft();
      return;
    }

    // Hands-free tap-to-record (never cancels on touch release or screen rotation!)
    if (recordingSec === null) {
      resetConfirmDiscard();
      recFinalizeActionRef.current = 'draft';
      recChunksRef.current = [];
      recAccumMsRef.current = 0;
      recSegmentStartRef.current = Date.now();
      recTargetRoomIdRef.current = room.roomId;
      setRecPaused(false);

      if (
        typeof navigator !== 'undefined' &&
        navigator.mediaDevices?.getUserMedia &&
        typeof MediaRecorder !== 'undefined'
      ) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          recStreamRef.current = stream;
          const preferredMime = MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
            ? 'audio/ogg;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';
          const recorder = preferredMime
            ? new MediaRecorder(stream, { mimeType: preferredMime })
            : new MediaRecorder(stream);

          recorder.ondataavailable = (ev) => {
            if (ev.data.size > 0) recChunksRef.current.push(ev.data);
          };

          // If OS/Bluetooth/phone call unexpectedly ends the mic track, preserve progress as a draft!
          const audioTrack = stream.getAudioTracks()[0];
          if (audioTrack) {
            audioTrack.onended = () => {
              if (mediaRecorderRef.current === recorder && recorder.state !== 'inactive') {
                recFinalizeActionRef.current = 'draft';
                recorder.stop();
                mediaRecorderRef.current = null;
                setRecordingSec(null);
                setRecPaused(false);
                showToast('Microphone interrupted — voice memo saved as draft');
              }
            };
          }

          recorder.onstop = async () => {
            const action = recFinalizeActionRef.current;
            const targetRoom = recTargetRoomIdRef.current;
            const totalMs =
              recAccumMsRef.current + Math.max(0, Date.now() - recSegmentStartRef.current);
            stopStreamTracks();
            if (action === 'discard') return;

            const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
            const ext = mimeType.includes('ogg')
              ? 'ogg'
              : mimeType.includes('mp4') || mimeType.includes('m4a')
              ? 'm4a'
              : 'webm';
            const blob = new Blob(recChunksRef.current, { type: mimeType });
            if (blob.size === 0) return;

            const dur = Math.max(1, Math.round(totalMs / 1000));
            const waveform = await extractAudioWaveform(blob, 26);

            if (action === 'draft') {
              setVoiceDraft(targetRoom, {
                blob,
                previewUrl: URL.createObjectURL(blob),
                mimeType: mimeType.split(';')[0],
                ext,
                durationSec: dur,
                waveform,
              });
              return;
            }

            setUploading(true);
            try {
              await sendAttachment({
                file: blob,
                filename: `voice-${Date.now()}.${ext}`,
                mimeType: mimeType.split(';')[0],
                kind: 'audio',
                isVoice: true,
                durationSec: dur,
                waveform,
              });
            } catch (err) {
              keepVoiceAfterFailedSend(err, targetRoom, {
                blob,
                previewUrl: URL.createObjectURL(blob),
                mimeType: mimeType.split(';')[0],
                ext,
                durationSec: dur,
                waveform,
              });
            } finally {
              setUploading(false);
            }
          };

          mediaRecorderRef.current = recorder;
          recorder.start(250);
          haptic('press');
          startLiveMeter(stream);
          setRecordingSec(1);
          return;
        } catch {
          // A signed-in account would send the simulated note below to a real room as a voice
          // message without sound, so it records nothing there and says why
          if (adapterMode === 'live') {
            showToast('Microphone access denied — allow it for Neogram in the system settings');
            return;
          }
          showToast('Microphone unavailable — recording simulated voice note');
        }
      } else if (adapterMode === 'live') {
        showToast('Voice messages cannot be recorded on this device');
        return;
      }

      // Demo Mode only: a simulated voice note with a made-up waveform
      haptic('press');
      startLiveMeter(null);
      setRecordingSec(1);
      return;
    }

    // Tapping the Send FAB while recording or paused finalizes and sends immediately
    haptic('tap');
    await finalizeRecording('send');
  };

  const handleSendSampleImage = async () => {
    setAttachOpen(false);
    const previewUrl = `data:image/svg+xml;utf8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">
        <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0EA5E9"/><stop offset="100%" stop-color="#6366F1"/></linearGradient></defs>
        <rect width="800" height="500" fill="url(#g)"/>
        <rect x="64" y="64" width="672" height="372" rx="28" fill="rgba(15,23,42,0.22)" stroke="rgba(255,255,255,0.26)" stroke-width="2"/>
        <text x="104" y="242" fill="white" font-family="-apple-system,Segoe UI,sans-serif" font-size="38" font-weight="700">Snapshot Attachment</text>
        <text x="104" y="292" fill="rgba(255,255,255,0.85)" font-family="-apple-system,Segoe UI,sans-serif" font-size="22">Ready for Matrix mxc:// upload</text>
      </svg>`
    )}`;
    await sendMessage({
      msgtype: 'm.image',
      body: 'Quick UI screenshot from Neogram',
      media: {
        kind: 'image',
        name: `screenshot-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.png`,
        mimeType: 'image/png',
        width: 1600,
        height: 1000,
        sizeBytes: 246_000,
        previewUrl,
      },
    });
  };

  const handleSendSampleFile = async () => {
    setAttachOpen(false);
    await sendMessage({
      msgtype: 'm.file',
      body: 'Shared spec draft',
      media: {
        kind: 'file',
        name: 'neogram-matrix-adapter-plan.md',
        mimeType: 'text/markdown',
        sizeBytes: 14_820,
      },
    });
  };

  // What this chat has waiting for a time, for the chip above the composer
  const waitingHere = scheduledMessages.filter((message) => message.roomId === room.roomId);

  return (
    <div className="composer-dock">
      {scheduleOpen && (
        <ScheduleMessageModal
          roomId={room.roomId}
          canSchedule={canSend && !editingEvent}
          onSchedule={scheduleCurrentText}
          onClose={() => setScheduleOpen(false)}
        />
      )}
      {/* What is waiting in this chat, one tap from taking it back */}
      {waitingHere.length > 0 && (
        <button type="button" className="scheduled-chip" onClick={() => setScheduleOpen(true)}>
          <Clock size={13} />
          {waitingHere.length === 1 ? '1 scheduled message' : `${waitingHere.length} scheduled messages`}
        </button>
      )}
      <div className="composer-shell">
        {/* Unified Telegram-style Emoji & Matrix Sticker Picker (lazy-loaded on first open) */}
        {emojiOpen && (
          <Suspense fallback={null}>
            <StickerEmojiPicker
              activeRoomId={room.roomId}
              initialTab="emoji"
              composerText={text}
              onPickEmoji={(emoji) => {
                insertEmojiAtCursor(emoji);
              }}
              onSentSticker={(clearComposer) => {
                if (clearComposer) {
                  setText('');
                  setCursorPos(0);
                  setRoomDraft(room.roomId, '');
                  notifyTyping(room.roomId, false);
                }
                setEmojiOpen(false);
              }}
            />
          </Suspense>
        )}

        {/* Hidden file inputs for real local photo/video/file uploads */}
        <input
          ref={photoInputRef}
          id="upload-photo-input"
          name="upload-photo-input"
          type="file"
          accept="image/*,video/*"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => handleFileInputChange(e, 'media')}
        />
        <input
          ref={audioInputRef}
          id="upload-audio-input"
          name="upload-audio-input"
          type="file"
          accept="audio/*"
          style={{ display: 'none' }}
          onChange={(e) => handleFileInputChange(e, 'audio')}
        />
        <input
          ref={fileInputRef}
          id="upload-file-input"
          name="upload-file-input"
          type="file"
          style={{ display: 'none' }}
          onChange={(e) => handleFileInputChange(e, 'file')}
        />

        {/* Attachment Popover */}
        {attachOpen && (
          <div className="popover-card attach-popover" role="menu">
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => photoInputRef.current?.click()}
            >
              <Film size={18} color="#3390EC" /> Photo, Video or GIF
            </button>
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                setAttachOpen(false);
                setVideoNoteRecorderOpen(true);
              }}
            >
              <Video size={18} color="#EE7AAE" /> Round Video Note
            </button>
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => audioInputRef.current?.click()}
            >
              <Music size={18} color="#6EC9CB" /> Audio / Music
            </button>
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <FileText size={18} color="#FAA774" /> Upload File
            </button>
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                setAttachOpen(false);
                setActivePopover('poll');
              }}
            >
              <BarChart3 size={18} color="#A695E7" /> Create Poll
            </button>
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                setAttachOpen(false);
                setActivePopover('location');
              }}
            >
              <MapPin size={18} color="#E17076" /> Share Location
            </button>
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                setAttachOpen(false);
                setActivePopover('contact');
              }}
            >
              <ContactRound size={18} color="#65AADD" /> Share Contact
            </button>
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                setAttachOpen(false);
                setActivePopover('checklist');
              }}
            >
              <ListChecks size={18} color="#7BC862" /> Interactive Checklist
            </button>
            <div style={{ height: 1, background: 'var(--border-subtle)', margin: '4px 6px' }} />
            <button type="button" className="menu-item-btn" onClick={() => void handleSendSampleImage()}>
              <ImageIcon size={17} color="var(--text-muted)" /> Quick Demo Snapshot
            </button>
            <button type="button" className="menu-item-btn" onClick={() => void handleSendSampleFile()}>
              <FileText size={17} color="var(--text-muted)" /> Quick Demo File
            </button>
          </div>
        )}

        {/* Lazy-loaded Location, Poll, Contact & Checklist Popovers */}
        {activePopover && (
          <Suspense fallback={null}>
            <ComposerPopovers
              kind={activePopover}
              room={room}
              onClose={() => setActivePopover(null)}
            />
          </Suspense>
        )}

        {/* Telegram-style `/` Slash Command Autocomplete Popup */}
        {slashCommandMatches.length > 0 && slashCommandQuery !== null && (
          <div
            className="emoji-autocomplete-popover mention-autocomplete-popover"
            role="listbox"
            aria-label="Slash command suggestions"
          >
            <div className="emoji-autocomplete-header">
              <span>Commands</span>
              <span className="emoji-autocomplete-hint">↑↓ · Tab / Enter</span>
            </div>
            <div className="emoji-autocomplete-list">
              {slashCommandMatches.map((cmd, idx) => {
                const isSelected = idx === selectedSlashIdx;
                return (
                  <button
                    key={cmd.name}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`emoji-autocomplete-row slash-cmd-row ${isSelected ? 'selected' : ''}`}
                    onMouseEnter={() => setSelectedSlashIdx(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      const inserted = `/${cmd.name}${cmd.needsArg ? ' ' : ''}`;
                      setText(inserted);
                      setCursorPos(inserted.length);
                      textareaRef.current?.focus();
                    }}
                  >
                    <code className="slash-cmd-usage">{cmd.usage}</code>
                    <span className="slash-cmd-desc">{cmd.description}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Telegram-style `@mention` Autocomplete Popup */}
        {mentionCandidates.length > 0 && mentionTrigger && (
          <div
            className="emoji-autocomplete-popover mention-autocomplete-popover"
            role="listbox"
            aria-label="Mention member suggestions"
          >
            <div className="emoji-autocomplete-header">
              <span>
                Mention <code>@{mentionTrigger.query}</code>
              </span>
              <span className="emoji-autocomplete-hint">↑↓ · Tab / Enter</span>
            </div>
            <div className="emoji-autocomplete-list">
              {mentionCandidates.map((cand, idx) => {
                const isSelected = idx === selectedMentionIdx;
                return (
                  <button
                    key={cand.id}
                    ref={(el) => {
                      mentionAutoItemRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`emoji-autocomplete-row ${isSelected ? 'selected' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setSelectedMentionIdx(idx)}
                    onClick={() => handleSelectMention(cand)}
                  >
                    <Avatar
                      name={cand.isRoom ? '@' : cand.displayName}
                      colorIndex={cand.colorIndex}
                      size={26}
                      avatarMxcUrl={cand.avatarMxcUrl}
                      avatarUrl={cand.avatarUrl}
                    />
                    <span className="emoji-autocomplete-code" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span>{cand.displayName}</span>
                      {cand.bridgeLabel && (
                        <span className="sender-bridge-chip">{cand.bridgeLabel}</span>
                      )}
                    </span>
                    <span className="emoji-autocomplete-label">{cand.subtitle}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Telegram-style `:emoji_name` Autocomplete Popup (2+ chars, substring matching) */}
        {emojiAutocompleteResults.length > 0 && emojiShortcodeTrigger && (
          <div
            className="emoji-autocomplete-popover"
            role="listbox"
            aria-label={`Emoji suggestions for :${emojiShortcodeTrigger.query}`}
          >
            <div className="emoji-autocomplete-header">
              <span>
                Emoji matching <code>:{emojiShortcodeTrigger.query}</code>
              </span>
              <span className="emoji-autocomplete-hint">↑↓ · Tab / Enter</span>
            </div>
            <div className="emoji-autocomplete-list">
              {emojiAutocompleteResults.map((choice, idx) => {
                const isSelected = idx === selectedEmojiIdx;
                const qLower = emojiShortcodeTrigger.query.toLowerCase();
                const sc =
                  choice.kind === 'custom'
                    ? choice.shortcode
                    : choice.result.matchedShortcode;
                const matchAt = sc.toLowerCase().indexOf(qLower);
                const label =
                  choice.kind === 'custom'
                    ? choice.packName
                    : choice.result.entry.label.replace(/\s+/g, '_') !== sc &&
                      choice.result.entry.label !== sc.replace(/_/g, ' ')
                    ? choice.result.entry.label
                    : '';
                return (
                  <button
                    key={choice.key}
                    ref={(el) => {
                      emojiAutoItemRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`emoji-autocomplete-row ${isSelected ? 'selected' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setSelectedEmojiIdx(idx)}
                    onClick={() => handleSelectAutocompleteChoice(choice)}
                  >
                    <span className="emoji-autocomplete-glyph">
                      {choice.kind === 'custom' ? (
                        <MatrixStickerImage
                          url={choice.url}
                          mxcUrl={choice.mxcUrl}
                          mimeType={choice.mimeType}
                          alt={choice.shortcode}
                          size={48}
                          className="emoji-autocomplete-custom-img"
                        />
                      ) : (
                        applySkinTone(choice.result.entry, emojiSkinTone)
                      )}
                    </span>
                    <span className="emoji-autocomplete-code">
                      :
                      {matchAt >= 0 ? (
                        <>
                          {sc.slice(0, matchAt)}
                          <mark>{sc.slice(matchAt, matchAt + qLower.length)}</mark>
                          {sc.slice(matchAt + qLower.length)}
                        </>
                      ) : (
                        sc
                      )}
                      :
                    </span>
                    {label && <span className="emoji-autocomplete-label">{label}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Telegram-style Emoji -> Sticker Suggestion Strip */}
        {stickerSuggestions.length > 0 && emojiTrigger && (
          <div
            className="sticker-suggest-strip"
            role="listbox"
            aria-label={`Suggested stickers for ${emojiTrigger.displayEmoji}`}
          >
            <div
              className="sticker-suggest-badge"
              title={`Matching stickers for ${emojiTrigger.displayEmoji} · ↑/Tab to select · Enter to send · Right-click for pack`}
            >
              <span className="sticker-suggest-emoji">{emojiTrigger.displayEmoji}</span>
              <span className="sticker-suggest-count">{stickerSuggestions.length}</span>
            </div>

            <div
              ref={suggestScrollRef}
              className="sticker-suggest-scroll"
              onWheel={handleSuggestWheel}
            >
              {stickerSuggestions.map((suggestion, idx) => {
                const { pack, item, isRecent, isInstalled, matchKind } = suggestion;
                const prev = idx > 0 ? stickerSuggestions[idx - 1] : null;
                const showDiscoverDivider = Boolean(
                  prev && (prev.isInstalled || prev.isRecent) && !isInstalled && !isRecent
                );
                const isSelected = idx === selectedSuggestionIdx;
                const metaParts = [
                  item.body ?? item.shortcode,
                  pack.pack.display_name,
                  isRecent ? 'Recent' : !isInstalled ? 'More packs · Right-click to add' : null,
                  matchKind === 'related' ? 'Related' : null,
                ].filter(Boolean);

                return (
                  <div
                    key={`${pack.roomId}:${pack.stateKey}:${item.shortcode}`}
                    className="sticker-suggest-slot"
                  >
                    {showDiscoverDivider && (
                      <span
                        className="sticker-suggest-divider"
                        aria-hidden="true"
                        title="More packs"
                      />
                    )}
                    <button
                      ref={(el) => {
                        suggestItemRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`sticker-suggest-item ${isSelected ? 'selected' : ''} ${
                        !isInstalled ? 'discover' : ''
                      }`}
                      title={metaParts.join(' · ')}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setSelectedSuggestionIdx(idx)}
                      onClick={() => void handlePickSuggestedSticker(suggestion)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setInspectingPack({ roomId: pack.roomId, stateKey: pack.stateKey });
                      }}
                    >
                      <MatrixStickerImage
                        url={item.url}
                        mxcUrl={item.mxcUrl}
                        mimeType={item.info.mimetype}
                        alt={item.body ?? item.shortcode}
                        size={160}
                      />
                      {!isInstalled && (
                        <span className="sticker-suggest-plus" aria-hidden="true">
                          <Plus size={10} strokeWidth={3} />
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="icon-btn sticker-suggest-close"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => standaloneEmoji && setDismissedEmojiSuggest(standaloneEmoji)}
              aria-label="Dismiss sticker suggestions"
              title="Dismiss (Esc)"
            >
              <X size={15} />
            </button>
          </div>
        )}

        <div className="composer-box">
          {hasSelection && recordingSec === null && (
            <div className="composer-format-bar" role="toolbar" aria-label="Text formatting">
              <button
                type="button"
                className="format-bar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyFormatWrap('bold');
                }}
                title={withShortcut('Bold', 'B')}
                aria-label="Bold"
              >
                <Bold size={14} />
              </button>
              <button
                type="button"
                className="format-bar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyFormatWrap('italic');
                }}
                title={withShortcut('Italic', 'I')}
                aria-label="Italic"
              >
                <Italic size={14} />
              </button>
              <button
                type="button"
                className="format-bar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyFormatWrap('underline');
                }}
                title={withShortcut('Underline', 'U')}
                aria-label="Underline"
              >
                <Underline size={14} />
              </button>
              <button
                type="button"
                className="format-bar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyFormatWrap('strike');
                }}
                title={withShortcut('Strikethrough', 'X', true)}
                aria-label="Strikethrough"
              >
                <Strikethrough size={14} />
              </button>
              <button
                type="button"
                className="format-bar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyFormatWrap('spoiler');
                }}
                title={withShortcut('Spoiler', 'P', true)}
                aria-label="Spoiler"
              >
                <EyeOff size={14} />
              </button>
              <button
                type="button"
                className="format-bar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyFormatWrap('code');
                }}
                title={withShortcut('Monospace / Code', 'M', true)}
                aria-label="Code"
              >
                <Code size={14} />
              </button>
              <button
                type="button"
                className="format-bar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyFormatWrap('quote');
                }}
                title="Quote (> )"
                aria-label="Quote"
              >
                <Quote size={14} />
              </button>
              <button
                type="button"
                className="format-bar-btn"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyFormatWrap('link');
                }}
                title={withShortcut('Link', 'K')}
                aria-label="Insert link"
              >
                <Link2 size={14} />
              </button>
            </div>
          )}

          {!DEMO_ONLY && showTgImportPrompt && detectedTgLink && (
            <div className="tg-paste-banner" role="region" aria-label="Telegram sticker pack detected">
              <span className="tg-paste-icon" aria-hidden="true">
                <Sparkles size={15} />
              </span>
              <div className="composer-context-text">
                <div className="composer-context-title">
                  Telegram {detectedTgLink.kind === 'emoji' ? 'emoji' : 'sticker'} pack detected:{' '}
                  <code>{detectedTgLink.shortName}</code>
                </div>
                <div className="composer-context-snippet">
                  Import into your Matrix sticker picker or press Enter to just send the link
                </div>
              </div>
              <button
                type="button"
                className="pill-action-btn primary"
                style={{ padding: '5px 11px', fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0 }}
                onClick={() => {
                  const canonical = detectedTgLink.canonicalUrl;
                  if (trimmed === detectedTgLink.matchedText) {
                    setText('');
                    setRoomDraft(room.roomId, '');
                  }
                  setDismissedTgPack(null);
                  openTelegramImport(canonical);
                }}
              >
                <Download size={13} /> Import Pack
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 28, height: 28 }}
                onClick={() => setDismissedTgPack(detectedTgLink.shortName)}
                aria-label="Dismiss sticker import prompt"
                title="Dismiss (send link as text)"
              >
                <X size={16} />
              </button>
            </div>
          )}

          {(replyEvent || editingEvent) && (
            <div className="composer-context-bar">
              <span className="composer-context-accent" />
              <ReplyThumbnail event={(editingEvent ?? replyEvent)!} />
              <div className="composer-context-text">
                <div className="composer-context-title">
                  {editingEvent
                    ? isEditingMediaCaption
                      ? 'Edit Caption'
                      : 'Edit Message'
                    : replyQuoteText
                    ? `Quote from ${users[replyEvent!.senderId]?.displayName ?? replyEvent!.senderId}`
                    : `Reply to ${users[replyEvent!.senderId]?.displayName ?? replyEvent!.senderId}`}
                </div>
                <div className="composer-context-snippet">
                  {editingEvent
                    ? getLastEventPreview(editingEvent)
                    : replyQuoteText
                    ? `“${replyQuoteText}”`
                    : getLastEventPreview(replyEvent)}
                </div>
              </div>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 30, height: 30 }}
                onClick={() => {
                  if (editingEvent) {
                    setEditingEvent(null);
                    setText('');
                  } else {
                    setReplyTo(null);
                  }
                }}
                aria-label="Cancel reply or edit"
              >
                <X size={17} />
              </button>
            </div>
          )}

          <div className="composer-input-row">
            {recordingSec === null && !voiceDraft && (
              <button
                type="button"
                className={`icon-btn ${emojiOpen ? 'active' : ''}`}
                onMouseEnter={() => {
                  void loadStickerEmojiPicker();
                  void loadEmojiCatalog();
                }}
                onFocus={() => {
                  void loadStickerEmojiPicker();
                  void loadEmojiCatalog();
                }}
                onClick={() => {
                  setEmojiOpen((v) => !v);
                  setAttachOpen(false);
                  setActivePopover(null);
                }}
                aria-label="Toggle stickers and emoji picker"
                title="Stickers & Emoji"
              >
                <Smile size={21} />
              </button>
            )}

            {recordingSec !== null ? (
              <div className="voice-recording-bar">
                <button
                  type="button"
                  className={`voice-rec-discard-btn ${confirmDiscardVoice ? 'confirming' : ''}`}
                  onClick={handleRequestDiscardVoice}
                  title={confirmDiscardVoice ? 'Tap again to discard voice memo' : 'Discard voice memo'}
                  aria-label={confirmDiscardVoice ? 'Confirm discard voice memo' : 'Discard voice memo'}
                >
                  <Trash2 size={15} />
                  {confirmDiscardVoice && <span>Discard?</span>}
                </button>
                <span className="voice-rec-indicator">
                  <span
                    className={`voice-rec-dot ${recPaused ? 'paused' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="voice-rec-timer">
                    {Math.floor(recordingSec / 60)}:{(recordingSec % 60).toString().padStart(2, '0')}
                  </span>
                </span>
                {recPaused ? (
                  <span className="voice-rec-paused-label">Paused</span>
                ) : (
                  <div className="voice-rec-meter" aria-hidden="true">
                    {liveRecLevels.map((lvl, idx) => (
                      <span
                        key={idx}
                        className="voice-rec-bar"
                        style={{ height: `${lvl}%` }}
                      />
                    ))}
                  </div>
                )}
                <div className="voice-rec-controls">
                  <button
                    type="button"
                    className="voice-rec-ctrl-btn"
                    onClick={togglePauseResumeRecording}
                    title={recPaused ? 'Resume recording' : 'Pause recording'}
                    aria-label={recPaused ? 'Resume recording' : 'Pause recording'}
                  >
                    {recPaused ? <Mic size={15} /> : <Pause size={15} />}
                  </button>
                  <button
                    type="button"
                    className="voice-rec-ctrl-btn"
                    onClick={() => void finalizeRecording('draft')}
                    title="Stop & review before sending"
                    aria-label="Stop and review voice memo"
                  >
                    <Square size={13} fill="currentColor" />
                  </button>
                </div>
              </div>
            ) : voiceDraft ? (
              <div className="voice-recording-bar voice-draft-bar">
                <button
                  type="button"
                  className={`voice-rec-discard-btn ${confirmDiscardVoice ? 'confirming' : ''}`}
                  onClick={handleRequestDiscardVoice}
                  title={confirmDiscardVoice ? 'Tap again to discard draft' : 'Discard voice draft'}
                  aria-label={confirmDiscardVoice ? 'Confirm discard voice draft' : 'Discard voice draft'}
                >
                  <Trash2 size={15} />
                  {confirmDiscardVoice && <span>Discard?</span>}
                </button>
                <button
                  type="button"
                  className="voice-draft-play-btn"
                  onClick={toggleDraftPlayback}
                  disabled={!voiceDraft.previewUrl}
                  title={draftPlaying ? 'Pause preview' : 'Listen before sending'}
                  aria-label={draftPlaying ? 'Pause voice preview' : 'Play voice preview'}
                >
                  {draftPlaying ? (
                    <Pause size={14} fill="currentColor" />
                  ) : (
                    <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                  )}
                </button>
                <div
                  className="voice-draft-wave"
                  onClick={(e) => {
                    const audio = draftAudioRef.current;
                    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    audio.currentTime = ratio * audio.duration;
                    setDraftProgress(ratio);
                  }}
                >
                  {voiceDraft.waveform.map((v, i) => {
                    const played = i / voiceDraft.waveform.length <= draftProgress && draftProgress > 0;
                    return (
                      <span
                        key={i}
                        className={`voice-draft-bar-col ${played ? 'played' : ''}`}
                        style={{ height: `${Math.max(18, v)}%` }}
                      />
                    );
                  })}
                </div>
                <span className="voice-rec-timer">
                  {Math.floor(voiceDraft.durationSec / 60)}:
                  {(voiceDraft.durationSec % 60).toString().padStart(2, '0')}
                </span>
              </div>
            ) : (
              <textarea
                ref={textareaRef}
                id="message-composer-input"
                name="message-composer-input"
                className="composer-textarea"
                rows={1}
                value={text}
                onMouseDown={() => {
                  if (emojiOpen) setEmojiOpen(false);
                  if (attachOpen) setAttachOpen(false);
                }}
                onChange={(e) => handleChange(e.target.value, e.target.selectionStart ?? e.target.value.length)}
                onKeyDown={handleKeyDown}
                onKeyUp={(e) => {
                  const t = e.currentTarget;
                  setCursorPos(t.selectionStart ?? t.value.length);
                  setHasSelection(t.selectionStart !== t.selectionEnd);
                }}
                onMouseUp={(e) => {
                  const t = e.currentTarget;
                  setCursorPos(t.selectionStart ?? t.value.length);
                  setHasSelection(t.selectionStart !== t.selectionEnd);
                }}
                onSelect={(e) => {
                  const t = e.currentTarget;
                  setCursorPos(t.selectionStart ?? t.value.length);
                  setHasSelection(t.selectionStart !== t.selectionEnd);
                }}
                onBlur={() => setHasSelection(false)}
                onPaste={handlePaste}
                placeholder={
                  uploading
                    ? 'Encrypting & uploading…'
                    : activeThreadRootId
                    ? 'Write a reply…'
                    : room.roomKind === 'saved'
                    ? 'Write a note… (#ideas, #matrix)'
                    : 'Message'
                }
                aria-label="Message input"
              />
            )}

            {recordingSec === null && !voiceDraft && (
              <button
                type="button"
                className={`icon-btn ${attachOpen || activePopover !== null ? 'active' : ''}`}
                disabled={uploading}
                onClick={() => {
                  setAttachOpen((v) => !v);
                  setEmojiOpen(false);
                  setActivePopover(null);
                }}
                aria-label="Attach media or checklist"
                title="Attach (or drag & drop / paste image)"
              >
                {uploading ? <Loader2 size={19} className="spin" /> : <Paperclip size={20} />}
              </button>
            )}

            {recordingSec === null && !voiceDraft && canSend && !editingEvent && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => setScheduleOpen(true)}
                aria-label="Send the message later"
                title="Send later"
              >
                <Clock size={19} />
              </button>
            )}
          </div>
        </div>

        {/* Detached circular Send / Save Edit / Voice FAB (Telegram Web A signature) */}
        {canSend && recordingSec === null && !voiceDraft ? (
          <button
            type="button"
            className="composer-action-fab ready"
            // A tap on the button would take the focus from the message field, and a phone then puts
            // its keyboard away. Unless that is turned off in Settings, the field keeps the focus
            onMouseDown={(e) => {
              if (keepKeyboardOpen) e.preventDefault();
            }}
            onClick={() => {
              if (keepKeyboardOpen) textareaRef.current?.focus();
              else textareaRef.current?.blur();
              void handleSubmit();
            }}
            aria-label={editingEvent ? 'Save edited message' : 'Send message'}
            title={editingEvent ? 'Save edit (Enter)' : 'Send (Enter)'}
          >
            <span ref={fabIconRef} className="fab-icon">
              {editingEvent ? <Check size={22} strokeWidth={2.6} /> : <SendHorizontal size={21} />}
            </span>
          </button>
        ) : (
          <button
            type="button"
            className={`composer-action-fab ${
              recordingSec !== null || voiceDraft ? 'ready' : ''
            }`}
            style={{ touchAction: 'manipulation' }}
            onClick={() => void handleVoiceAction()}
            aria-label={
              voiceDraft
                ? 'Send voice draft'
                : recordingSec !== null
                ? 'Send voice message'
                : 'Tap to record voice message (hands-free)'
            }
            title={
              voiceDraft
                ? 'Send voice memo'
                : recordingSec !== null
                ? 'Send voice memo'
                : 'Tap to record voice message (hands-free)'
            }
          >
            <span ref={fabIconRef} className="fab-icon">
              {recordingSec !== null || voiceDraft ? <SendHorizontal size={21} /> : <Mic size={21} />}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
