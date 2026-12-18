import { lazy, Suspense, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  Download,
  Eye,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Loader2,
  MessageCircle,
  Pause,
  Play,
  Quote,
  Reply,
} from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { triggerBlobDownload, useMatrixMedia } from '../hooks/useMatrixMedia';
import { useLongPress } from '../hooks/useLongPress';
import { getCachedBlobMime } from '../services/matrixMedia';
import type { MatrixTimelineEvent, MediaSourceDescriptor } from '../types/matrix';
import type { BubblePosition } from '../utils/grouping';
import { blurHashToDataUrl } from '../utils/blurhash';
import { getDocumentPreviewKind } from '../utils/documentPreview';
import {
  formatBytes,
  formatDuration,
  formatTime,
  getLastEventPreview,
  getPeerColor,
} from '../utils/format';
import { extractJumboEmojis } from '../utils/emojiStickers';
import { computeImageBubbleBox, MAX_IMAGE_BUBBLE_W } from '../utils/mediaBox';
import { AudioTrackCard } from './AudioTrackCard';
import { Avatar, DeliveryTicks } from './Avatar';
import { ContactCard } from './ContactCard';
import { LinkPreviewCard } from './LinkPreviewCard';
import { LocationCard } from './LocationCard';
import { isTgsStickerMime, isVideoStickerMime, MatrixStickerImage } from './MatrixStickerImage';
import { PollCard } from './PollCard';
import { ReplyThumbnail } from './ReplyThumbnail';
import { RichMessageBody } from './RichMessageBody';
import { useKeepTimelineItemMounted } from './timelineItemContext';
import { VideoCard } from './VideoCard';
import { VideoNoteCard } from './VideoNoteCard';

const LottieStickerPlayer = lazy(() =>
  import('./LottieStickerPlayer').then((m) => ({ default: m.LottieStickerPlayer }))
);

interface MessageBubbleProps {
  event: MatrixTimelineEvent;
  position: BubblePosition;
  showSenderName: boolean;
  showAvatar: boolean;
  hasTail: boolean;
  isGroupLike: boolean;
  replyTarget?: MatrixTimelineEvent;
  highlightTerms?: string[];
  isSearchActiveMatch?: boolean;
}

const QUICK_REACTS = ['👍', '❤️', '🔥'];

function ReactionGlyph({ emoji }: { emoji: string }) {
  if (emoji.startsWith('mxc://')) {
    return (
      <span className="reaction-custom-emoji">
        <MatrixStickerImage mxcUrl={emoji} alt="Custom reaction" size={48} />
      </span>
    );
  }
  if (
    emoji.startsWith('data:image/') ||
    emoji.startsWith('data:video/') ||
    emoji.startsWith('data:application/x-tgsticker') ||
    emoji.startsWith('data:application/gzip') ||
    emoji.startsWith('https://')
  ) {
    return (
      <span className="reaction-custom-emoji">
        <MatrixStickerImage url={emoji} alt="Custom reaction" size={48} />
      </span>
    );
  }
  return <span>{emoji}</span>;
}

function getFileVisual(name: string, mimeType: string): {
  extLabel: string;
  tone: 'pdf' | 'archive' | 'code' | 'sheet' | 'default';
} {
  const extMatch = /\.([a-z0-9]{1,5})$/i.exec(name.trim());
  const ext = extMatch ? extMatch[1].toLowerCase() : '';
  const mime = mimeType.toLowerCase();
  if (ext === 'pdf' || mime === 'application/pdf') {
    return { extLabel: 'PDF', tone: 'pdf' };
  }
  if (['zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'xz', 'bz2'].includes(ext) || mime.includes('zip') || mime.includes('compressed')) {
    return { extLabel: ext.toUpperCase() || 'ZIP', tone: 'archive' };
  }
  if (['ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'go', 'json', 'yaml', 'yml', 'toml', 'sh', 'md', 'html', 'css', 'sql', 'c', 'cpp', 'h', 'java', 'kt', 'swift'].includes(ext)) {
    return { extLabel: ext.toUpperCase(), tone: 'code' };
  }
  if (['csv', 'xls', 'xlsx', 'ods'].includes(ext) || mime.includes('spreadsheet') || mime.includes('csv')) {
    return { extLabel: ext.toUpperCase() || 'XLS', tone: 'sheet' };
  }
  return { extLabel: ext ? ext.toUpperCase() : 'FILE', tone: 'default' };
}

function BubbleTail({ side }: { side: 'incoming' | 'outgoing' }) {
  return (
    <svg
      className={`bubble-tail ${side}`}
      viewBox="0 0 11 18"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M11 18H0c4.5-1.5 7.5-5.6 8.3-11.2L8.6 0H11v18z" />
    </svg>
  );
}

const VOICE_SPEEDS = [1, 1.5, 2] as const;

function VoicePlayer({
  durationSec,
  waveform,
  audioSource,
}: {
  durationSec: number;
  waveform: number[];
  audioSource?: MediaSourceDescriptor;
}) {
  const { url: audioUrl, loading: loadingAudio } = useMatrixMedia(audioSource);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [realDuration, setRealDuration] = useState(durationSec);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const speed = VOICE_SPEEDS[speedIdx];
  const hasRealAudio = Boolean(audioUrl);
  // Scrolling the message far away would otherwise unmount it and stop the playback
  useKeepTimelineItemMounted(playing);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  // Simulated timer fallback for seeded demo voice notes without raw audio bytes
  useEffect(() => {
    if (hasRealAudio) return;
    if (!playing) {
      if (timerRef.current) window.clearInterval(timerRef.current);
      return;
    }
    const stepMs = 120;
    const totalMs = Math.max(durationSec, 3) * 1000;
    timerRef.current = window.setInterval(() => {
      setProgress((prev) => {
        const next = prev + (stepMs * speed) / totalMs;
        if (next >= 1) {
          setPlaying(false);
          return 0;
        }
        return next;
      });
    }, stepMs);

    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [playing, durationSec, hasRealAudio, speed]);

  const togglePlay = () => {
    if (!hasRealAudio) {
      setPlaying((p) => !p);
      return;
    }
    if (!audioRef.current && audioUrl) {
      const audio = new Audio(audioUrl);
      audio.playbackRate = speed;
      audio.addEventListener('loadedmetadata', () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setRealDuration(Math.round(audio.duration));
        }
      });
      audio.addEventListener('timeupdate', () => {
        if (audio.duration > 0) {
          setProgress(audio.currentTime / audio.duration);
        }
      });
      audio.addEventListener('ended', () => {
        setPlaying(false);
        setProgress(0);
      });
      audioRef.current = audio;
    }

    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = speed;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      void audio.play().then(
        () => setPlaying(true),
        () => setPlaying(false)
      );
    }
  };

  const cycleSpeed = () => {
    setSpeedIdx((i) => (i + 1) % VOICE_SPEEDS.length);
  };

  const totalDur = hasRealAudio ? realDuration : durationSec;
  const elapsed = playing ? Math.round(progress * totalDur) : totalDur;

  return (
    <div className="voice-card">
      <button
        type="button"
        className="voice-play-btn"
        onClick={(e) => {
          e.stopPropagation();
          togglePlay();
        }}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
      >
        {loadingAudio ? (
          <Loader2 size={18} className="spin" />
        ) : playing ? (
          <Pause size={18} fill="currentColor" />
        ) : (
          <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />
        )}
      </button>

      <div className="voice-wave-wrap">
        <div
          className="voice-bars"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            setProgress(ratio);
            if (audioRef.current && Number.isFinite(audioRef.current.duration) && audioRef.current.duration > 0) {
              audioRef.current.currentTime = ratio * audioRef.current.duration;
            }
          }}
        >
          {waveform.map((v, i) => {
            const barRatio = i / waveform.length;
            const played = barRatio <= progress && progress > 0;
            return (
              <span
                key={i}
                className={`voice-bar ${played ? 'played' : ''}`}
                style={{ height: `${Math.max(18, v)}%` }}
              />
            );
          })}
        </div>
        <div className="voice-footer-row">
          <span className="voice-dur">{formatDuration(elapsed)}</span>
          <button
            type="button"
            className={`voice-speed-pill ${speed > 1 ? 'fast' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              cycleSpeed();
            }}
            title="Change playback speed (1x / 1.5x / 2x)"
            aria-label={`Playback speed ${speed}x`}
          >
            {speed}×
          </button>
        </div>
      </div>
    </div>
  );
}

export function MessageBubble({
  event,
  position,
  showSenderName,
  showAvatar,
  hasTail,
  isGroupLike,
  replyTarget,
  highlightTerms,
  isSearchActiveMatch,
}: MessageBubbleProps) {
  const currentUserId = useChatStore((s) => s.currentUserId);
  const rooms = useChatStore((s) => s.rooms);
  const users = useChatStore((s) => s.users);
  const selectedEventIds = useChatStore((s) => s.selectedEventIds);
  const highlightedEventId = useChatStore((s) => s.highlightedEventId);
  const activeThreadRootId = useChatStore((s) => s.activeThreadRootId);

  const openContextMenu = useChatStore((s) => s.openContextMenu);
  const longPress = useLongPress((x, y) =>
    openContextMenu({ kind: 'message', x, y, roomId: event.roomId, eventId: event.eventId })
  );
  const openThread = useChatStore((s) => s.openThread);
  const selectRoom = useChatStore((s) => s.selectRoom);
  const joinRoom = useChatStore((s) => s.joinRoom);
  const toggleReaction = useChatStore((s) => s.toggleReaction);
  const justReactedEmoji = useChatStore((s) =>
    s.justReacted?.eventId === event.eventId ? s.justReacted.emoji : null,
  );
  const toggleChecklistItem = useChatStore((s) => s.toggleChecklistItem);
  const toggleSelectEvent = useChatStore((s) => s.toggleSelectEvent);
  const setReplyTo = useChatStore((s) => s.setReplyTo);
  const jumpToEvent = useChatStore((s) => s.jumpToEvent);
  const setLightbox = useChatStore((s) => s.setLightbox);
  const setPreviewingFile = useChatStore((s) => s.setPreviewingFile);
  const setInspectingPack = useChatStore((s) => s.setInspectingPack);
  const openUserProfile = useChatStore((s) => s.openUserProfile);
  const setActiveSavedTag = useChatStore((s) => s.setActiveSavedTag);
  const resolveMediaUrl = useChatStore((s) => s.resolveMediaUrl);
  const stopLiveLocation = useChatStore((s) => s.stopLiveLocation);
  const votePoll = useChatStore((s) => s.votePoll);
  const endPoll = useChatStore((s) => s.endPoll);
  const openUpgradedRoom = useChatStore((s) => s.openUpgradedRoom);
  const showToast = useChatStore((s) => s.showToast);

  const isSticker = event.type === 'm.sticker' && !!event.sticker;
  const hasLocation = !isSticker && event.content.msgtype === 'm.location' && !!event.content.location;
  const hasPoll = !isSticker && event.content.msgtype === 'm.poll' && !!event.content.poll;
  const hasVideo =
    !isSticker &&
    event.content.msgtype === 'm.video' &&
    Boolean(
      event.content.media?.previewUrl ||
        event.content.media?.mxcUrl ||
        event.content.media?.encryptedFile
    );
  const isVideoNote = hasVideo && Boolean(event.content.media?.isVideoNote);
  const hasImage =
    !isSticker &&
    event.content.msgtype === 'm.image' &&
    Boolean(
      event.content.media?.previewUrl ||
        event.content.media?.mxcUrl ||
        event.content.media?.encryptedFile
    );
  const isImageGif =
    hasImage &&
    Boolean(
      event.content.media?.isGif ||
        event.content.media?.mimeType?.toLowerCase() === 'image/gif'
    );
  const jumboEmojis =
    !isSticker &&
    !event.forwardedFrom &&
    event.content.msgtype === 'm.text' &&
    !event.content.formattedBody &&
    !event.content.media &&
    !event.content.location &&
    !event.content.poll &&
    !event.content.checklist &&
    (!event.tags || event.tags.length === 0)
      ? extractJumboEmojis(event.content.body)
      : null;

  const [imageRevealed, setImageRevealed] = useState(!event.content.media?.spoiler);
  const [naturalImageDims, setNaturalImageDims] = useState<{ w: number; h: number } | null>(null);
  const [quoteSelection, setQuoteSelection] = useState<string | null>(null);
  const bubbleBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!quoteSelection) return;
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        setQuoteSelection(null);
      }
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [quoteSelection]);

  const imgWidth = event.content.media?.width ?? naturalImageDims?.w;
  const imgHeight = event.content.media?.height ?? naturalImageDims?.h;
  const imageBox = hasImage ? computeImageBubbleBox(imgWidth, imgHeight) : null;
  const isCaptionlessImage =
    hasImage && !event.content.body && (!event.tags || event.tags.length === 0) && event.reactions.length === 0;

  const { url: resolvedImageUrl, loading: loadingImage } = useMatrixMedia(
    hasImage && event.content.media
      ? {
          previewUrl: event.content.media.previewUrl,
          mxcUrl: event.content.media.mxcUrl,
          encryptedFile: event.content.media.encryptedFile,
          mimeType: event.content.media.mimeType,
          // Keep full animated GIF frames instead of static homeserver thumbnail
          thumbnail: !event.content.media.encryptedFile && !isImageGif,
        }
      : null
  );
  const imageBlurhashUrl = useMemo(
    () => (hasImage ? blurHashToDataUrl(event.content.media?.blurhash) : null),
    [hasImage, event.content.media?.blurhash]
  );

  const { url: resolvedStickerUrl } = useMatrixMedia(
    isSticker && event.sticker
      ? {
          previewUrl:
            event.sticker.url && !event.sticker.mxcUrl && !event.sticker.encryptedFile
              ? event.sticker.url
              : undefined,
          mxcUrl: event.sticker.mxcUrl,
          encryptedFile: event.sticker.encryptedFile,
          mimeType: event.sticker.info.mimetype,
          thumbnail: false,
        }
      : null
  );
  const resolvedStickerMime =
    getCachedBlobMime(resolvedStickerUrl) ?? event.sticker?.info.mimetype;

  if (event.isSystemNotice) {
    const replacementRoomId = event.replacementRoomId;
    const joinedReplacement = replacementRoomId
      ? rooms.find((r) => r.roomId === replacementRoomId)
      : undefined;
    return (
      <div className="service-notice" data-event-id={event.eventId}>
        <span>{event.content.body}</span>
        {replacementRoomId && (
          <button
            type="button"
            className="service-notice-cta"
            onClick={() => {
              if (joinedReplacement) {
                selectRoom(joinedReplacement.roomId);
              } else {
                const roomHasTombstone = rooms.some(
                  (r) => r.roomId === event.roomId && r.tombstone?.replacementRoomId === replacementRoomId,
                );
                if (roomHasTombstone) {
                  void openUpgradedRoom(event.roomId);
                } else {
                  void joinRoom(replacementRoomId).catch((err) =>
                    showToast(err instanceof Error ? err.message : 'Unable to open upgraded chat'),
                  );
                }
              }
            }}
          >
            {joinedReplacement ? 'Open Upgraded Chat' : 'Join Upgraded Chat'}
          </button>
        )}
      </div>
    );
  }

  const isBotNotice = event.content.msgtype === 'm.notice';
  const isOutgoing = event.senderId === currentUserId;
  const myLocalpart = currentUserId.split(':')[0].toLowerCase();
  const mentionsMe =
    !isOutgoing &&
    Boolean(
      event.content.mentionRoom ||
        event.content.mentionedUserIds?.includes(currentUserId) ||
        /(^|[\s(>])@room\b/i.test(event.content.body) ||
        event.content.body.toLowerCase().includes(currentUserId.toLowerCase()) ||
        (myLocalpart.length > 2 &&
          new RegExp(`(^|[\\s(>])@${myLocalpart.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(
            event.content.body
          ))
    );
  const sender = users[event.senderId];
  const senderColor = getPeerColor(sender?.avatarColor ?? 0);
  const isSelecting = selectedEventIds.length > 0;
  const isSelected = selectedEventIds.includes(event.eventId);
  const isHighlighted = highlightedEventId === event.eventId || Boolean(isSearchActiveMatch);

  const replyAuthor = replyTarget ? users[replyTarget.senderId] : undefined;
  const replyColor = getPeerColor(replyAuthor?.avatarColor ?? 4);

  const handleContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    openContextMenu({
      kind: 'message',
      x: e.clientX,
      y: e.clientY,
      roomId: event.roomId,
      eventId: event.eventId,
    });
  };

  const handleRowClick = () => {
    if (isSelecting) {
      toggleSelectEvent(event.eventId);
    }
  };

  const hoverActions = !isSelecting && (
    <div className="msg-hover-actions" aria-label="Quick message actions">
      {QUICK_REACTS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          className="quick-react-btn"
          onClick={(e) => {
            e.stopPropagation();
            void toggleReaction(event.roomId, event.eventId, emoji);
          }}
          title={`React ${emoji}`}
        >
          {emoji}
        </button>
      ))}
      <button
        type="button"
        className="quick-react-btn"
        onClick={(e) => {
          e.stopPropagation();
          setReplyTo(event.eventId);
        }}
        title="Reply"
        aria-label="Reply to message"
      >
        <Reply size={14} />
      </button>
    </div>
  );

  return (
    <div
      data-event-id={event.eventId}
      className={`msg-row ${isOutgoing ? 'outgoing' : 'incoming'} pos-${position} ${
        isSelected ? 'selected' : ''
      } ${isHighlighted ? 'highlighted' : ''}`}
      onContextMenu={handleContextMenu}
      {...longPress}
      onClick={handleRowClick}
      onDoubleClick={() => {
        if (!isSelecting && event.status !== 'failed') setReplyTo(event.eventId);
      }}
    >
      {isSelecting && (
        <button
          type="button"
          className={`msg-select-check ${isSelected ? 'checked' : ''}`}
          aria-label={isSelected ? 'Deselect message' : 'Select message'}
        >
          {isSelected && <Check size={13} strokeWidth={3} />}
        </button>
      )}

      {!isOutgoing && isGroupLike && (
        <div className="msg-avatar-slot">
          {showAvatar && (
            <button
              type="button"
              className="msg-avatar-btn"
              onClick={(e) => {
                e.stopPropagation();
                openUserProfile(event.senderId, event.roomId);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              title={`View ${sender?.displayName ?? event.senderId}'s profile`}
              aria-label={`View ${sender?.displayName ?? event.senderId}'s profile`}
            >
              <Avatar
                name={sender?.displayName ?? event.senderId}
                colorIndex={sender?.avatarColor ?? 0}
                size={34}
                avatarMxcUrl={sender?.avatarMxcUrl}
                avatarUrl={sender?.avatarUrl}
              />
            </button>
          )}
        </div>
      )}

      {isOutgoing && hoverActions}
      {/* As in Telegram: a red mark beside a message that was not sent, which offers Retry and Delete */}
      {isOutgoing && event.status === 'failed' && (
        <button
          type="button"
          className="msg-failed-btn"
          aria-label="Not sent. Retry or delete"
          title="Not sent"
          onClick={(e) => {
            e.stopPropagation();
            const box = e.currentTarget.getBoundingClientRect();
            openContextMenu({ kind: 'message', x: box.left, y: box.bottom, roomId: event.roomId, eventId: event.eventId });
          }}
        >
          <AlertCircle size={22} />
        </button>
      )}

      <div className="bubble-wrap">
        {isSticker && event.sticker ? (
          <div className="sticker-bubble">
            {showSenderName && (
              <button
                type="button"
                className="sticker-sender-pill clickable-sender"
                style={{ color: senderColor }}
                onClick={(e) => {
                  e.stopPropagation();
                  openUserProfile(event.senderId, event.roomId);
                }}
                onDoubleClick={(e) => e.stopPropagation()}
                title={`View ${sender?.displayName ?? event.senderId}'s profile`}
              >
                <span>{sender?.displayName ?? event.senderId}</span>
                {sender?.bridged && (
                  <span className="sender-bridge-chip">{sender.bridged.protocolName}</span>
                )}
              </button>
            )}

            {event.forwardedFrom && (
              <div className="sticker-sender-pill" style={{ fontSize: 11.5, opacity: 0.85 }}>
                Forwarded from {event.forwardedFrom}
              </div>
            )}

            {(replyTarget || event.replyToEventId) && (
              <button
                type="button"
                className="bubble-reply sticker-reply-pill"
                style={{ borderLeftColor: replyColor }}
                onClick={(e) => {
                  e.stopPropagation();
                  jumpToEvent(replyTarget?.eventId ?? event.replyToEventId!);
                }}
              >
                {replyTarget && <ReplyThumbnail event={replyTarget} />}
                <span className="bubble-reply-body">
                  <span className="bubble-reply-author" style={{ color: replyColor }}>
                    {replyTarget
                      ? replyAuthor?.displayName ?? replyTarget.senderId
                      : 'Original message'}
                  </span>
                  <span className="bubble-reply-text">
                    {replyTarget ? getLastEventPreview(replyTarget) : 'Loading earlier message…'}
                  </span>
                </span>
              </button>
            )}

            <div className="sticker-stage">
              <button
                type="button"
                className="sticker-img-btn"
                title={
                  event.sticker.packRoomId && event.sticker.packStateKey
                    ? `${event.sticker.body} — click to view sticker pack`
                    : event.sticker.body
                }
                onClick={(e) => {
                  e.stopPropagation();
                  if (event.sticker?.packRoomId && event.sticker?.packStateKey) {
                    setInspectingPack({
                      roomId: event.sticker.packRoomId,
                      stateKey: event.sticker.packStateKey,
                    });
                  }
                }}
              >
                {resolvedStickerUrl ? (
                  isVideoStickerMime(resolvedStickerMime, resolvedStickerUrl) ? (
                    <video
                      src={resolvedStickerUrl}
                      autoPlay
                      loop
                      muted
                      playsInline
                      disablePictureInPicture
                      aria-label={event.sticker.body}
                    />
                  ) : isTgsStickerMime(resolvedStickerMime, resolvedStickerUrl) ? (
                    <Suspense fallback={<div className="media-placeholder">✨</div>}>
                      <LottieStickerPlayer src={resolvedStickerUrl} alt={event.sticker.body} />
                    </Suspense>
                  ) : (
                    <img src={resolvedStickerUrl} alt={event.sticker.body} />
                  )
                ) : (
                  <div className="media-placeholder">🎨</div>
                )}
              </button>

              <span className="sticker-meta-pill">
                <span>{formatTime(event.originServerTs)}</span>
                {isOutgoing && <DeliveryTicks status={event.status} />}
              </span>
            </div>

            {event.reactions.length > 0 && (
              <div className="reactions-row" style={{ paddingRight: 0, marginTop: 4 }}>
                {event.reactions.map((r) => {
                  const mine = r.senders.includes(currentUserId);
                  return (
                    <button
                      key={r.emoji}
                      type="button"
                      className={`reaction-pill ${mine ? 'mine' : ''}${justReactedEmoji === r.emoji ? ' just-reacted' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleReaction(event.roomId, event.eventId, r.emoji);
                      }}
                      title={r.senders.map((id) => users[id]?.displayName ?? id).join(', ')}
                    >
                      <span><ReactionGlyph emoji={r.emoji} /></span>
                      <span className="reaction-count">{r.senders.length}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : isVideoNote && event.content.media ? (
          <div className="sticker-bubble video-note-bubble">
            {showSenderName && (
              <button
                type="button"
                className="sticker-sender-pill clickable-sender"
                style={{ color: senderColor }}
                onClick={(e) => {
                  e.stopPropagation();
                  openUserProfile(event.senderId, event.roomId);
                }}
                onDoubleClick={(e) => e.stopPropagation()}
                title={`View ${sender?.displayName ?? event.senderId}'s profile`}
              >
                <span>{sender?.displayName ?? event.senderId}</span>
                {sender?.bridged && (
                  <span className="sender-bridge-chip">{sender.bridged.protocolName}</span>
                )}
              </button>
            )}

            {event.forwardedFrom && (
              <div className="sticker-sender-pill" style={{ fontSize: 11.5, opacity: 0.85 }}>
                Forwarded from {event.forwardedFrom}
              </div>
            )}

            {(replyTarget || event.replyToEventId) && (
              <button
                type="button"
                className="bubble-reply sticker-reply-pill"
                style={{ borderLeftColor: replyColor }}
                onClick={(e) => {
                  e.stopPropagation();
                  jumpToEvent(replyTarget?.eventId ?? event.replyToEventId!);
                }}
              >
                {replyTarget && <ReplyThumbnail event={replyTarget} />}
                <span className="bubble-reply-body">
                  <span className="bubble-reply-author" style={{ color: replyColor }}>
                    {replyTarget
                      ? replyAuthor?.displayName ?? replyTarget.senderId
                      : 'Original message'}
                  </span>
                  <span className="bubble-reply-text">
                    {replyTarget ? getLastEventPreview(replyTarget) : 'Loading earlier message…'}
                  </span>
                </span>
              </button>
            )}

            <div className="sticker-stage">
              <VideoNoteCard media={event.content.media} />
              <span className="sticker-meta-pill">
                <span>{formatTime(event.originServerTs)}</span>
                {isOutgoing && <DeliveryTicks status={event.status} />}
              </span>
            </div>

            {event.reactions.length > 0 && (
              <div className="reactions-row" style={{ paddingRight: 0, marginTop: 4 }}>
                {event.reactions.map((r) => {
                  const mine = r.senders.includes(currentUserId);
                  return (
                    <button
                      key={r.emoji}
                      type="button"
                      className={`reaction-pill ${mine ? 'mine' : ''}${justReactedEmoji === r.emoji ? ' just-reacted' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleReaction(event.roomId, event.eventId, r.emoji);
                      }}
                      title={r.senders.map((id) => users[id]?.displayName ?? id).join(', ')}
                    >
                      <span><ReactionGlyph emoji={r.emoji} /></span>
                      <span className="reaction-count">{r.senders.length}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : jumboEmojis ? (
          <div className="sticker-bubble jumbo-emoji-bubble">
            {showSenderName && (
              <button
                type="button"
                className="sticker-sender-pill clickable-sender"
                style={{ color: senderColor }}
                onClick={(e) => {
                  e.stopPropagation();
                  openUserProfile(event.senderId, event.roomId);
                }}
                onDoubleClick={(e) => e.stopPropagation()}
                title={`View ${sender?.displayName ?? event.senderId}'s profile`}
              >
                <span>{sender?.displayName ?? event.senderId}</span>
                {sender?.bridged && (
                  <span className="sender-bridge-chip">{sender.bridged.protocolName}</span>
                )}
              </button>
            )}

            {event.forwardedFrom && (
              <div className="sticker-sender-pill" style={{ fontSize: 11.5, opacity: 0.85 }}>
                Forwarded from {event.forwardedFrom}
              </div>
            )}

            {(replyTarget || event.replyToEventId) && (
              <button
                type="button"
                className="bubble-reply sticker-reply-pill"
                style={{ borderLeftColor: replyColor }}
                onClick={(e) => {
                  e.stopPropagation();
                  jumpToEvent(replyTarget?.eventId ?? event.replyToEventId!);
                }}
              >
                {replyTarget && <ReplyThumbnail event={replyTarget} />}
                <span className="bubble-reply-body">
                  <span className="bubble-reply-author" style={{ color: replyColor }}>
                    {replyTarget
                      ? replyAuthor?.displayName ?? replyTarget.senderId
                      : 'Original message'}
                  </span>
                  <span className="bubble-reply-text">
                    {replyTarget ? getLastEventPreview(replyTarget) : 'Loading earlier message…'}
                  </span>
                </span>
              </button>
            )}

            <div className={`jumbo-emoji-stage count-${jumboEmojis.length}`}>
              <span className="jumbo-emoji-glyphs" aria-label={event.content.body}>
                {jumboEmojis.join('')}
              </span>
              <span className="sticker-meta-pill jumbo-meta-pill">
                {event.editedAt && <span>edited</span>}
                <span>{formatTime(event.originServerTs)}</span>
                {isOutgoing && <DeliveryTicks status={event.status} />}
              </span>
            </div>

            {event.reactions.length > 0 && (
              <div className="reactions-row" style={{ paddingRight: 0, marginTop: 4 }}>
                {event.reactions.map((r) => {
                  const mine = r.senders.includes(currentUserId);
                  return (
                    <button
                      key={r.emoji}
                      type="button"
                      className={`reaction-pill ${mine ? 'mine' : ''}${justReactedEmoji === r.emoji ? ' just-reacted' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleReaction(event.roomId, event.eventId, r.emoji);
                      }}
                      title={r.senders.map((id) => users[id]?.displayName ?? id).join(', ')}
                    >
                      <span><ReactionGlyph emoji={r.emoji} /></span>
                      <span className="reaction-count">{r.senders.length}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
        <div
          className={`bubble ${hasImage || hasVideo || hasLocation ? 'has-image' : ''} ${
            isCaptionlessImage ? 'image-only' : ''
          } ${mentionsMe ? 'mentions-me' : ''}`}
          style={
            hasImage && imageBox
              ? {
                  width: Math.min(
                    MAX_IMAGE_BUBBLE_W + 8,
                    Math.max(
                      imageBox.width + 8,
                      event.content.body || replyTarget || event.forwardedFrom ? 240 : 0
                    )
                  ),
                }
              : undefined
          }
        >
          {hasTail && <BubbleTail side={isOutgoing ? 'outgoing' : 'incoming'} />}

          <div style={hasImage || hasVideo || hasLocation ? { padding: '4px 8px 2px' } : undefined}>
            {showSenderName && (
              <button
                type="button"
                className="bubble-sender clickable-sender"
                style={{ color: senderColor }}
                onClick={(e) => {
                  e.stopPropagation();
                  openUserProfile(event.senderId, event.roomId);
                }}
                onDoubleClick={(e) => e.stopPropagation()}
                title={`View ${sender?.displayName ?? event.senderId}'s profile`}
              >
                <span>{sender?.displayName ?? event.senderId}</span>
                {isBotNotice && <span className="sender-bot-chip">bot</span>}
                {sender?.bridged && (
                  <span className="sender-bridge-chip">{sender.bridged.protocolName}</span>
                )}
              </button>
            )}

            {event.forwardedFrom && (
              <div className="bubble-forwarded">Forwarded from {event.forwardedFrom}</div>
            )}

            {(replyTarget || event.replyToEventId) && (
              <button
                type="button"
                className={`bubble-reply ${event.replyQuote ? 'is-quote' : ''}`}
                style={!isOutgoing ? { borderLeftColor: replyColor } : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  jumpToEvent(replyTarget?.eventId ?? event.replyToEventId!);
                }}
              >
                {replyTarget && <ReplyThumbnail event={replyTarget} />}
                <span className="bubble-reply-body">
                  <span
                    className="bubble-reply-author"
                    style={!isOutgoing ? { color: replyColor } : undefined}
                  >
                    {event.replyQuote && <Quote size={11} style={{ marginRight: 4, verticalAlign: -1 }} />}
                    {replyTarget
                      ? replyAuthor?.displayName ?? replyTarget.senderId
                      : 'Original message'}
                  </span>
                  <span className="bubble-reply-text">
                    {event.replyQuote
                      ? `“${event.replyQuote}”`
                      : replyTarget
                      ? getLastEventPreview(replyTarget)
                      : 'Loading earlier message…'}
                  </span>
                </span>
              </button>
            )}
          </div>

          {/* Image attachment (authenticated / E2EE-decrypted via useMatrixMedia, with Spoiler & GIF support) */}
          {hasImage && event.content.media && (
            <button
              type="button"
              className={`bubble-image-btn ${!imageRevealed ? 'spoiler-blurred' : ''} ${
                imageBox?.isTallCropped ? 'tall-cropped' : ''
              }`}
              style={
                imageBox
                  ? {
                      aspectRatio: `${imageBox.width} / ${imageBox.height}`,
                    }
                  : undefined
              }
              onClick={async (e) => {
                e.stopPropagation();
                if (!imageRevealed) {
                  setImageRevealed(true);
                  return;
                }
                const fullUrl =
                  (await resolveMediaUrl({
                    previewUrl: event.content.media!.previewUrl,
                    mxcUrl: event.content.media!.mxcUrl,
                    encryptedFile: event.content.media!.encryptedFile,
                    mimeType: event.content.media!.mimeType,
                    thumbnail: false,
                  }).catch(() => null)) ?? resolvedImageUrl;
                if (!fullUrl) return;
                setLightbox({
                  url: fullUrl,
                  caption: event.content.body,
                  senderName: sender?.displayName ?? event.senderId,
                  timestamp: event.originServerTs,
                  filename: event.content.media!.name,
                });
              }}
            >
              {resolvedImageUrl ? (
                <img
                  src={resolvedImageUrl}
                  alt={event.content.body || event.content.media.name}
                  onLoad={(e) => {
                    if (!event.content.media?.width || !event.content.media?.height) {
                      const imgEl = e.currentTarget;
                      if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
                        setNaturalImageDims({
                          w: imgEl.naturalWidth,
                          h: imgEl.naturalHeight,
                        });
                      }
                    }
                  }}
                />
              ) : imageBlurhashUrl ? (
                <div className="media-blurhash-wrap">
                  <img src={imageBlurhashUrl} alt="" aria-hidden="true" className="media-blurhash-img" />
                  {loadingImage && (
                    <span className="media-blurhash-spinner">
                      <Loader2 size={20} className="spin" />
                    </span>
                  )}
                </div>
              ) : (
                <div className="media-placeholder" style={{ minHeight: 160 }}>
                  {loadingImage ? <Loader2 size={22} className="spin" /> : '🖼 Image unavailable'}
                </div>
              )}
              {isImageGif && imageRevealed && <span className="gif-corner-badge">GIF</span>}
              {!imageRevealed && (
                <div className="media-spoiler-veil">
                  <span className="media-spoiler-pill">
                    <Eye size={14} /> {isImageGif ? 'Spoiler GIF' : 'Spoiler Photo'}
                  </span>
                </div>
              )}
            </button>
          )}

          {/* Video attachment (m.video — authenticated / E2EE-decrypted with poster thumbnail) */}
          {hasVideo && event.content.media && (
            <>
              <VideoCard
                media={event.content.media}
                onOpen={(posterUrl) =>
                  setLightbox({
                    url: posterUrl ?? '',
                    caption: event.content.body,
                    senderName: sender?.displayName ?? event.senderId,
                    timestamp: event.originServerTs,
                    filename: event.content.media!.name,
                    video: event.content.media,
                  })
                }
              />
              {!event.content.body && <div style={{ height: 18 }} />}
            </>
          )}

          {/* File attachment (with in-app preview for PDF / text / code / SVG + 1-click download) */}
          {event.content.msgtype === 'm.file' && event.content.media && (() => {
            const media = event.content.media;
            const fileVis = getFileVisual(media.name, media.mimeType);
            const previewKind = getDocumentPreviewKind(media.name, media.mimeType);
            const resolveFileUrl = () =>
              resolveMediaUrl({
                previewUrl: media.previewUrl,
                mxcUrl: media.mxcUrl,
                encryptedFile: media.encryptedFile,
                mimeType: media.mimeType,
              }).catch(() => null);
            return (
            <div
              className="file-card"
              role="button"
              tabIndex={0}
              onClick={async (e) => {
                e.stopPropagation();
                const dlUrl = await resolveFileUrl();
                if (dlUrl && previewKind) {
                  setPreviewingFile({
                    name: media.name,
                    mimeType: media.mimeType,
                    sizeBytes: media.sizeBytes,
                    url: dlUrl,
                    encrypted: Boolean(media.encryptedFile),
                  });
                } else if (dlUrl) {
                  triggerBlobDownload(dlUrl, media.name);
                  showToast(`Downloading ${media.name}`);
                } else {
                  showToast(`Downloaded ${media.name} (demo)`);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.click();
              }}
            >
              <div className={`file-icon-circle tone-${fileVis.tone}`}>
                {fileVis.tone === 'archive' ? (
                  <FileArchive size={20} />
                ) : fileVis.tone === 'code' ? (
                  <FileCode2 size={20} />
                ) : fileVis.tone === 'sheet' ? (
                  <FileSpreadsheet size={20} />
                ) : (
                  <FileText size={20} />
                )}
              </div>
              <div className="file-info">
                <div className="file-name">{media.name}</div>
                <div className="file-size">
                  {fileVis.extLabel} · {formatBytes(media.sizeBytes)}
                  {media.encryptedFile ? ' · E2EE' : ''}
                  {previewKind ? ' · Preview' : ''}
                </div>
              </div>
              {previewKind && (
                <button
                  type="button"
                  className="file-card-dl-btn"
                  title={`Download ${media.name}`}
                  aria-label={`Download ${media.name}`}
                  onClick={async (e) => {
                    e.stopPropagation();
                    const dlUrl = await resolveFileUrl();
                    if (dlUrl) {
                      triggerBlobDownload(dlUrl, media.name);
                      showToast(`Downloading ${media.name}`);
                    } else {
                      showToast(`Downloaded ${media.name} (demo)`);
                    }
                  }}
                >
                  <Download size={15} />
                </button>
              )}
            </div>
            );
          })()}

          {/* Voice message (MSC3245) vs Music / Audio file track */}
          {event.content.msgtype === 'm.audio' &&
            event.content.media &&
            (event.content.media.isVoice === false ? (
              <AudioTrackCard media={event.content.media} />
            ) : (
              <VoicePlayer
                durationSec={event.content.media.durationSec ?? 12}
                waveform={
                  event.content.media.waveform ?? [
                    25, 45, 70, 55, 85, 60, 40, 75, 90, 50, 35, 65, 80, 45, 30, 55, 70, 40, 25,
                  ]
                }
                audioSource={
                  event.content.media.previewUrl ||
                  event.content.media.mxcUrl ||
                  event.content.media.encryptedFile
                    ? {
                        previewUrl: event.content.media.previewUrl,
                        mxcUrl: event.content.media.mxcUrl,
                        encryptedFile: event.content.media.encryptedFile,
                        mimeType: event.content.media.mimeType,
                      }
                    : undefined
                }
              />
            ))}

          {/* Matrix m.location / MSC3488 / MSC3672 live location map preview card */}
          {hasLocation && event.content.location && (
            <LocationCard
              location={event.content.location}
              canStop={isOutgoing && Boolean(event.content.location.isLive)}
              onStop={() => void stopLiveLocation(event.roomId)}
            />
          )}

          {/* Matrix MSC3381 Poll */}
          {hasPoll && event.content.poll && (
            <PollCard
              roomId={event.roomId}
              eventId={event.eventId}
              poll={event.content.poll}
              currentUserId={currentUserId}
              users={users}
              canEnd={isOutgoing}
              onVote={(rid, pid, ans) => void votePoll(rid, pid, ans)}
              onEnd={(rid, pid) => void endPoll(rid, pid)}
            />
          )}

          {/* Interactive Checklist (Telegram July 2025 feature) */}
          {event.content.msgtype === 'org.neogram.checklist' && event.content.checklist && (
            <div className="checklist-card">
              <div className="checklist-header">
                <span className="checklist-title">{event.content.checklist.title}</span>
                <span className="checklist-progress">
                  {event.content.checklist.items.filter((i) => i.checked).length}/
                  {event.content.checklist.items.length}
                </span>
              </div>
              <div className="checklist-items">
                {event.content.checklist.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="checklist-row"
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleChecklistItem(event.roomId, event.eventId, item.id);
                    }}
                  >
                    <span className={`checklist-box ${item.checked ? 'checked' : ''}`}>
                      {item.checked && <Check size={12} strokeWidth={3} />}
                    </span>
                    <span className={`checklist-text ${item.checked ? 'checked' : ''}`}>
                      {item.text}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Contact Card (org.neogram.contact / bridged vCard / Telegram contact) */}
          {event.content.msgtype === 'org.neogram.contact' && event.content.contact && (
            <>
              <ContactCard
                contact={event.content.contact}
                roomId={event.roomId}
                media={event.content.media}
              />
              <div style={{ height: 14 }} />
            </>
          )}

          {/* Text / emote / bot notice / caption body (with full org.matrix.custom.html support) */}
          {(event.content.msgtype === 'm.text' ||
            event.content.msgtype === 'm.emote' ||
            event.content.msgtype === 'm.notice' ||
            (event.content.msgtype === 'm.image' && event.content.body) ||
            (event.content.msgtype === 'm.video' && event.content.body) ||
            (event.content.msgtype === 'm.audio' &&
              event.content.media?.isVoice === false &&
              event.content.body) ||
            (event.content.msgtype === 'm.file' && event.content.body)) && (
            <div
              ref={bubbleBodyRef}
              className={`bubble-body ${hasImage || hasVideo ? 'bubble-caption' : ''} ${
                event.content.msgtype === 'm.emote' ? 'mx-emote-body' : ''
              } ${isBotNotice ? 'mx-bot-notice-body' : ''}`}
              onMouseUp={() => {
                if (isSelecting) return;
                const sel = window.getSelection();
                const selectedText = sel?.toString().trim() ?? '';
                if (
                  selectedText.length >= 2 &&
                  bubbleBodyRef.current &&
                  sel?.anchorNode &&
                  bubbleBodyRef.current.contains(sel.anchorNode)
                ) {
                  setQuoteSelection(selectedText.slice(0, 320));
                } else {
                  setQuoteSelection(null);
                }
              }}
            >
              {quoteSelection && (
                <button
                  type="button"
                  className="quote-selection-fab"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setReplyTo(event.eventId, quoteSelection);
                    setQuoteSelection(null);
                    window.getSelection()?.removeAllRanges();
                    document.getElementById('message-composer-input')?.focus();
                  }}
                >
                  <Quote size={12} /> Quote
                </button>
              )}
              {event.content.msgtype === 'm.emote' && (
                <span className="mx-emote-prefix">
                  * {sender?.displayName ?? event.senderId}{' '}
                </span>
              )}
              <RichMessageBody
                body={event.content.body}
                format={event.content.format}
                formattedBody={event.content.formattedBody}
                users={users}
                currentUserId={currentUserId}
                highlightTerms={highlightTerms}
                onTagClick={setActiveSavedTag}
                onCopyCode={() => showToast('Code copied to clipboard')}
                onMentionUserClick={(uid) => openUserProfile(uid, event.roomId)}
              />
              <span className={`bubble-meta-spacer ${event.editedAt ? 'wide' : ''}`} />
            </div>
          )}

          {/* Rich Link Previews (com.beeper.linkpreviews + Homeserver URL Preview) & Smart Embeds (YouTube, TG Packs, matrix.to Room Previews, GitHub) */}
          {(event.content.msgtype === 'm.text' ||
            event.content.msgtype === 'm.emote' ||
            event.content.msgtype === 'm.notice' ||
            ((event.content.msgtype === 'm.image' ||
              event.content.msgtype === 'm.video' ||
              event.content.msgtype === 'm.file' ||
              event.content.msgtype === 'm.audio') &&
              Boolean(event.content.body))) && (
            <LinkPreviewCard
              body={event.content.body}
              linkPreviews={event.content.linkPreviews}
              roomId={event.roomId}
            />
          )}

          {/* Saved Messages tags */}
          {event.tags && event.tags.length > 0 && (
            <div className="msg-tags" style={hasImage ? { padding: '0 8px' } : undefined}>
              {event.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="msg-tag-pill"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveSavedTag(tag);
                  }}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}

          {/* Reactions */}
          {event.reactions.length > 0 && (
            <div className="reactions-row" style={hasImage ? { padding: '0 62px 4px 8px' } : undefined}>
              {event.reactions.map((r) => {
                const mine = r.senders.includes(currentUserId);
                return (
                  <button
                    key={r.emoji}
                    type="button"
                    className={`reaction-pill ${mine ? 'mine' : ''}${justReactedEmoji === r.emoji ? ' just-reacted' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleReaction(event.roomId, event.eventId, r.emoji);
                    }}
                    title={r.senders.map((id) => users[id]?.displayName ?? id).join(', ')}
                  >
                    <span><ReactionGlyph emoji={r.emoji} /></span>
                    <span className="reaction-count">{r.senders.length}</span>
                  </button>
                );
              })}
            </div>
          )}

          <span className="bubble-meta">
            {event.editedAt && <span>edited</span>}
            <span>{formatTime(event.originServerTs)}</span>
            {isOutgoing && <DeliveryTicks status={event.status} />}
          </span>

          {/* Telegram-Style Thread Replies Footer Bar (MSC3440) */}
          {event.threadReplyCount &&
            event.threadReplyCount > 0 &&
            activeThreadRootId !== event.eventId && (
              <button
                type="button"
                className="bubble-thread-bar"
                onClick={(e) => {
                  e.stopPropagation();
                  openThread(event.eventId);
                }}
                title="View thread replies"
              >
                <span className="bubble-thread-avatars" aria-hidden="true">
                  {(event.threadParticipants ?? []).slice(0, 3).map((uid) => {
                    const p = users[uid];
                    const pname = p?.displayName ?? uid.split(':')[0].replace(/^@/, '');
                    return (
                      <span key={uid} className="bubble-thread-av-ring">
                        <Avatar
                          name={pname}
                          colorIndex={p?.avatarColor ?? 0}
                          size={18}
                          avatarMxcUrl={p?.avatarMxcUrl}
                          avatarUrl={p?.avatarUrl}
                        />
                      </span>
                    );
                  })}
                </span>
                <MessageCircle size={13} className="bubble-thread-icon" />
                <span className="bubble-thread-label">
                  {event.threadReplyCount}{' '}
                  {event.threadReplyCount === 1 ? 'reply' : 'replies'}
                </span>
                <ChevronRight size={14} className="bubble-thread-chev" />
              </button>
            )}
        </div>
        )}
      </div>

      {!isOutgoing && hoverActions}
    </div>
  );
}
