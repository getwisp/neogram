import { useMemo, type MouseEvent } from 'react';
import { Check, Loader2, Reply } from 'lucide-react';
import { useMatrixMedia } from '../hooks/useMatrixMedia';
import { useLongPress } from '../hooks/useLongPress';
import { useChatStore, type LightboxGalleryItem } from '../store/useChatStore';
import type { MatrixTimelineEvent, UserId } from '../types/matrix';
import type { BubblePosition } from '../utils/grouping';
import { blurHashToDataUrl } from '../utils/blurhash';
import { formatTime, getLastEventPreview, getPeerColor } from '../utils/format';
import { Avatar, DeliveryTicks } from './Avatar';
import { MatrixStickerImage } from './MatrixStickerImage';
import { ReplyThumbnail } from './ReplyThumbnail';
import { RichMessageBody } from './RichMessageBody';

interface MediaAlbumBubbleProps {
  events: MatrixTimelineEvent[];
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

function AlbumTile({
  event,
  onOpen,
  onContext,
}: {
  event: MatrixTimelineEvent;
  onOpen: (fallbackUrl: string | null) => void;
  onContext: (e: MouseEvent) => void;
}) {
  const media = event.content.media!;
  const isGif = Boolean(media.isGif || media.mimeType?.toLowerCase() === 'image/gif');
  const { url, loading } = useMatrixMedia({
    previewUrl: media.previewUrl,
    mxcUrl: media.mxcUrl,
    encryptedFile: media.encryptedFile,
    mimeType: media.mimeType,
    thumbnail: !media.encryptedFile && !isGif,
  });
  const blurhashUrl = useMemo(() => blurHashToDataUrl(media.blurhash), [media.blurhash]);

  return (
    <button
      type="button"
      className="album-tile"
      data-event-id={event.eventId}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(url);
      }}
      onContextMenu={onContext}
      aria-label={`Open ${media.name}`}
    >
      {url ? (
        <img src={url} alt={event.content.body || media.name} loading="lazy" />
      ) : blurhashUrl ? (
        <div className="media-blurhash-wrap">
          <img src={blurhashUrl} alt="" aria-hidden="true" className="media-blurhash-img" />
          {loading && (
            <span className="media-blurhash-spinner">
              <Loader2 size={16} className="spin" />
            </span>
          )}
        </div>
      ) : (
        <div className="media-placeholder album-tile-placeholder">
          {loading ? <Loader2 size={18} className="spin" /> : '🖼'}
        </div>
      )}
      {isGif && <span className="gif-corner-badge">GIF</span>}
    </button>
  );
}

export function MediaAlbumBubble({
  events,
  position,
  showSenderName,
  showAvatar,
  hasTail,
  isGroupLike,
  replyTarget,
  highlightTerms,
  isSearchActiveMatch,
}: MediaAlbumBubbleProps) {
  const currentUserId = useChatStore((s) => s.currentUserId);
  const users = useChatStore((s) => s.users);
  const selectedEventIds = useChatStore((s) => s.selectedEventIds);
  const highlightedEventId = useChatStore((s) => s.highlightedEventId);

  const openContextMenu = useChatStore((s) => s.openContextMenu);
  const toggleReaction = useChatStore((s) => s.toggleReaction);
  const justReacted = useChatStore((s) => s.justReacted);
  const toggleSelectEvent = useChatStore((s) => s.toggleSelectEvent);
  const setReplyTo = useChatStore((s) => s.setReplyTo);
  const jumpToEvent = useChatStore((s) => s.jumpToEvent);
  const setLightbox = useChatStore((s) => s.setLightbox);
  const openUserProfile = useChatStore((s) => s.openUserProfile);
  const setActiveSavedTag = useChatStore((s) => s.setActiveSavedTag);
  const resolveMediaUrl = useChatStore((s) => s.resolveMediaUrl);
  const showToast = useChatStore((s) => s.showToast);

  const first = events[0];
  const last = events[events.length - 1];
  const captionEvent = events.find((ev) => ev.content.body.trim().length > 0);
  const primaryEvent = captionEvent ?? last;
  const longPress = useLongPress((x, y) =>
    openContextMenu({ kind: 'message', x, y, roomId: first.roomId, eventId: primaryEvent.eventId })
  );

  const isOutgoing = first.senderId === currentUserId;
  const sender = users[first.senderId];
  const senderColor = getPeerColor(sender?.avatarColor ?? 0);
  const isSelecting = selectedEventIds.length > 0;
  const isSelected = events.some((ev) => selectedEventIds.includes(ev.eventId));
  const isHighlighted =
    Boolean(isSearchActiveMatch) || events.some((ev) => ev.eventId === highlightedEventId);

  const replyAuthor = replyTarget ? users[replyTarget.senderId] : undefined;
  const replyColor = getPeerColor(replyAuthor?.avatarColor ?? 4);

  // Merge reactions across album items (typically placed on the first or last event)
  const mergedReactions = (() => {
    const map = new Map<string, { emoji: string; senders: UserId[]; eventId: MatrixTimelineEvent['eventId'] }>();
    for (const ev of events) {
      for (const r of ev.reactions) {
        const existing = map.get(r.emoji);
        if (existing) {
          for (const s of r.senders) {
            if (!existing.senders.includes(s)) existing.senders.push(s);
          }
        } else {
          map.set(r.emoji, { emoji: r.emoji, senders: [...r.senders], eventId: ev.eventId });
        }
      }
    }
    return [...map.values()];
  })();

  const isCaptionless = !captionEvent && mergedReactions.length === 0;

  const openTileInLightbox = async (clickedIdx: number, clickedFallbackUrl: string | null) => {
    const galleryItems = await Promise.all(
      events.map(async (ev, idx): Promise<LightboxGalleryItem | null> => {
        const m = ev.content.media;
        if (!m) return null;
        const resolved =
          (await resolveMediaUrl({
            previewUrl: m.previewUrl,
            mxcUrl: m.mxcUrl,
            encryptedFile: m.encryptedFile,
            mimeType: m.mimeType,
            thumbnail: false,
          }).catch(() => null)) ??
          (idx === clickedIdx ? clickedFallbackUrl : null);
        if (!resolved) return null;
        return {
          url: resolved,
          caption: ev.content.body || captionEvent?.content.body || '',
          senderName: sender?.displayName ?? ev.senderId,
          timestamp: ev.originServerTs,
          filename: m.name,
        };
      })
    );

    const validGallery = galleryItems.filter((item): item is LightboxGalleryItem => item !== null);
    if (validGallery.length === 0) return;

    const targetItem = galleryItems[clickedIdx] ?? validGallery[0];
    const targetIdx = Math.max(0, validGallery.indexOf(targetItem));

    setLightbox({
      ...targetItem,
      gallery: validGallery,
      index: targetIdx,
    });
  };

  const openMenuFor = (e: MouseEvent, targetEventId: MatrixTimelineEvent['eventId']) => {
    e.preventDefault();
    e.stopPropagation();
    openContextMenu({
      kind: 'message',
      x: e.clientX,
      y: e.clientY,
      roomId: first.roomId,
      eventId: targetEventId,
    });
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
            void toggleReaction(primaryEvent.roomId, primaryEvent.eventId, emoji);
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
          setReplyTo(primaryEvent.eventId);
        }}
        title="Reply"
        aria-label="Reply to album"
      >
        <Reply size={14} />
      </button>
    </div>
  );

  return (
    <div
      data-event-id={first.eventId}
      className={`msg-row ${isOutgoing ? 'outgoing' : 'incoming'} pos-${position} ${
        isSelected ? 'selected' : ''
      } ${isHighlighted ? 'highlighted' : ''}`}
      onContextMenu={(e) => openMenuFor(e, primaryEvent.eventId)}
      {...longPress}
      onClick={() => {
        if (isSelecting) {
          for (const ev of events) toggleSelectEvent(ev.eventId);
        }
      }}
      onDoubleClick={() => {
        if (!isSelecting) setReplyTo(primaryEvent.eventId);
      }}
    >
      {isSelecting && (
        <button
          type="button"
          className={`msg-select-check ${isSelected ? 'checked' : ''}`}
          aria-label={isSelected ? 'Deselect album' : 'Select album'}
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
                openUserProfile(first.senderId, first.roomId);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              title={`View ${sender?.displayName ?? first.senderId}'s profile`}
            >
              <Avatar
                name={sender?.displayName ?? first.senderId}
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

      <div className="bubble-wrap">
        <div className={`bubble has-image album-bubble ${isCaptionless ? 'image-only' : ''}`}>
          {hasTail && (
            <svg
              className={`bubble-tail ${isOutgoing ? 'outgoing' : 'incoming'}`}
              viewBox="0 0 11 18"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M11 18H0c4.5-1.5 7.5-5.6 8.3-11.2L8.6 0H11v18z" />
            </svg>
          )}

          {(showSenderName || first.forwardedFrom || replyTarget || first.replyToEventId) && (
            <div style={{ padding: '4px 8px 2px' }}>
              {showSenderName && (
                <button
                  type="button"
                  className="bubble-sender clickable-sender"
                  style={{ color: senderColor }}
                  onClick={(e) => {
                    e.stopPropagation();
                    openUserProfile(first.senderId, first.roomId);
                  }}
                  onDoubleClick={(e) => e.stopPropagation()}
                >
                  <span>{sender?.displayName ?? first.senderId}</span>
                  {sender?.bridged && (
                    <span className="sender-bridge-chip">{sender.bridged.protocolName}</span>
                  )}
                </button>
              )}

              {first.forwardedFrom && (
                <div className="bubble-forwarded">Forwarded from {first.forwardedFrom}</div>
              )}

              {(replyTarget || first.replyToEventId) && (
                <button
                  type="button"
                  className="bubble-reply"
                  style={!isOutgoing ? { borderLeftColor: replyColor } : undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    jumpToEvent(replyTarget?.eventId ?? first.replyToEventId!);
                  }}
                >
                  {replyTarget && <ReplyThumbnail event={replyTarget} />}
                  <span className="bubble-reply-body">
                    <span
                      className="bubble-reply-author"
                      style={!isOutgoing ? { color: replyColor } : undefined}
                    >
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
            </div>
          )}

          <div className={`album-grid count-${events.length <= 6 ? events.length : 'many'}`}>
            {events.map((ev, idx) => (
              <AlbumTile
                key={ev.eventId}
                event={ev}
                onOpen={(fallbackUrl) => void openTileInLightbox(idx, fallbackUrl)}
                onContext={(e) => openMenuFor(e, ev.eventId)}
              />
            ))}
          </div>

          {captionEvent && (
            <div className="bubble-body bubble-caption">
              <RichMessageBody
                body={captionEvent.content.body}
                format={captionEvent.content.format}
                formattedBody={captionEvent.content.formattedBody}
                users={users}
                currentUserId={currentUserId}
                highlightTerms={highlightTerms}
                onTagClick={setActiveSavedTag}
                onCopyCode={() => showToast('Code copied to clipboard')}
                onMentionUserClick={(uid) => openUserProfile(uid, first.roomId)}
              />
              <span className={`bubble-meta-spacer ${captionEvent.editedAt ? 'wide' : ''}`} />
            </div>
          )}

          {mergedReactions.length > 0 && (
            <div className="reactions-row" style={{ padding: '0 62px 4px 8px' }}>
              {mergedReactions.map((r) => {
                const mine = r.senders.includes(currentUserId);
                return (
                  <button
                    key={r.emoji}
                    type="button"
                    className={`reaction-pill ${mine ? 'mine' : ''}${
                      justReacted?.eventId === r.eventId && justReacted.emoji === r.emoji ? ' just-reacted' : ''
                    }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleReaction(first.roomId, r.eventId, r.emoji);
                    }}
                    title={r.senders.map((id) => users[id]?.displayName ?? id).join(', ')}
                  >
                    <span>
                      {r.emoji.startsWith('mxc://') ? (
                        <span className="reaction-custom-emoji">
                          <MatrixStickerImage mxcUrl={r.emoji} alt="Custom reaction" size={48} />
                        </span>
                      ) : r.emoji.startsWith('data:image/') ||
                        r.emoji.startsWith('data:video/') ||
                        r.emoji.startsWith('data:application/x-tgsticker') ||
                        r.emoji.startsWith('data:application/gzip') ||
                        r.emoji.startsWith('https://') ? (
                        <span className="reaction-custom-emoji">
                          <MatrixStickerImage url={r.emoji} alt="Custom reaction" size={48} />
                        </span>
                      ) : (
                        r.emoji
                      )}
                    </span>
                    <span className="reaction-count">{r.senders.length}</span>
                  </button>
                );
              })}
            </div>
          )}

          <span className="bubble-meta">
            <span>{formatTime(last.originServerTs)}</span>
            {isOutgoing && <DeliveryTicks status={last.status} />}
          </span>
        </div>
      </div>

      {!isOutgoing && hoverActions}
    </div>
  );
}
