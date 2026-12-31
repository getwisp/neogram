import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  Archive,
  Bookmark,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  FolderMinus,
  FolderPlus,
  Forward,
  Layers,
  LogOut,
  MailOpen,
  MessageCircle,
  Pencil,
  Pin,
  Plus,
  Reply,
  RotateCw,
  Search,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import {
  applySkinTone,
  getEmojisByCategory,
  searchEmojis,
  useEmojiCatalogReady,
} from '../utils/emojiCatalog';
import { USER_ACCOUNT_PACK_ROOM_ID } from '../utils/emojiStickers';
import { formatTime } from '../utils/format';
import { useFitInViewport } from '../hooks/useFitInViewport';
import { Avatar } from './Avatar';
import { MatrixStickerImage } from './MatrixStickerImage';

const MENU_REACTIONS = ['👍', '❤️', '🔥', '🎉', '😂', '👀'];

export function ContextMenu() {
  const menu = useChatStore((s) => s.contextMenu);
  const openContextMenu = useChatStore((s) => s.openContextMenu);
  const currentUserId = useChatStore((s) => s.currentUserId);
  const users = useChatStore((s) => s.users);
  const rooms = useChatStore((s) => s.rooms);
  const timelines = useChatStore((s) => s.timelines);
  const imagePacks = useChatStore((s) => s.imagePacks);
  const enabledPackRooms = useChatStore((s) => s.enabledPackRooms);
  const recentEmojis = useChatStore((s) => s.recentEmojis);
  const savedGifs = useChatStore((s) => s.savedGifs);
  const emojiSkinTone = useChatStore((s) => s.emojiSkinTone);

  const toggleReaction = useChatStore((s) => s.toggleReaction);
  const saveGif = useChatStore((s) => s.saveGif);
  const removeSavedGif = useChatStore((s) => s.removeSavedGif);
  const setReplyTo = useChatStore((s) => s.setReplyTo);
  const openThread = useChatStore((s) => s.openThread);
  const setEditingEvent = useChatStore((s) => s.setEditingEvent);
  const togglePinEvent = useChatStore((s) => s.togglePinEvent);
  const toggleSelectEvent = useChatStore((s) => s.toggleSelectEvent);
  const requestDeleteMessages = useChatStore((s) => s.requestDeleteMessages);
  const resendMessage = useChatStore((s) => s.resendMessage);
  const discardMessage = useChatStore((s) => s.discardMessage);
  const openForwardModal = useChatStore((s) => s.openForwardModal);
  const openUserProfile = useChatStore((s) => s.openUserProfile);

  const togglePinRoom = useChatStore((s) => s.togglePinRoom);
  const toggleMuteRoom = useChatStore((s) => s.toggleMuteRoom);
  const toggleArchiveRoom = useChatStore((s) => s.toggleArchiveRoom);
  const markRoomReadUnread = useChatStore((s) => s.markRoomReadUnread);
  const showToast = useChatStore((s) => s.showToast);
  const spaces = useChatStore((s) => s.spaces);
  const addRoomToSpace = useChatStore((s) => s.addRoomToSpace);
  const removeRoomFromSpace = useChatStore((s) => s.removeRoomFromSpace);
  const leaveSpace = useChatStore((s) => s.leaveSpace);
  const setAddToSpaceTarget = useChatStore((s) => s.setAddToSpaceTarget);
  const setNewChatSpaceId = useChatStore((s) => s.setNewChatSpaceId);
  const setNewChatOpen = useChatStore((s) => s.setNewChatOpen);

  const [reactPickerOpen, setReactPickerOpen] = useState(false);
  const [reactSearch, setReactSearch] = useState('');
  const [seenListOpen, setSeenListOpen] = useState(false);
  const emojiCatalogReady = useEmojiCatalogReady(reactPickerOpen);

  useEffect(() => {
    setReactPickerOpen(false);
    setReactSearch('');
    setSeenListOpen(false);
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const close = () => openContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, openContextMenu]);

  // On a phone the menu covers the chat, so holding a message gives the keyboard back instead of
  // leaving it under the menu: it comes back with a tap on the composer, and with the search field
  // of the reaction picker. Desktop keeps typing, since a right click there does not cover anything
  useEffect(() => {
    if (!menu) return;
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) focused.blur();
  }, [menu]);

  // Holding a message opens this menu with the finger still down, and the chat must not scroll away
  // under it: global.css stops the lists on touch screens while this is set
  const isOpen = menu !== null;
  useLayoutEffect(() => {
    if (!isOpen) return;
    const root = document.documentElement;
    root.dataset.contextMenu = 'open';
    return () => {
      delete root.dataset.contextMenu;
    };
  }, [isOpen]);

  const customImageReactions = useMemo(() => {
    if (!reactPickerOpen || !menu) return [];
    const q = reactSearch.trim().toLowerCase();
    const out: { key: string; reactionValue: string; url?: string; mxcUrl?: string; title: string }[] = [];
    const seen = new Set<string>();

    const isPackRelevant = (pRoomId: string, stateKey: string) =>
      pRoomId === USER_ACCOUNT_PACK_ROOM_ID ||
      pRoomId === menu.roomId ||
      Boolean(enabledPackRooms.rooms[pRoomId as keyof typeof enabledPackRooms.rooms]?.[stateKey]);

    const sortedPacks = [
      ...imagePacks.filter((p) => isPackRelevant(p.roomId, p.stateKey)),
      ...imagePacks.filter((p) => !isPackRelevant(p.roomId, p.stateKey)),
    ];

    for (const pack of sortedPacks) {
      for (const item of Object.values(pack.images)) {
        const reactionValue = item.mxcUrl || item.url;
        if (!reactionValue || seen.has(reactionValue)) continue;
        if (q) {
          const hay = [item.shortcode, item.body ?? '', pack.pack.display_name, ...(item.keywords ?? [])]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) continue;
        }
        seen.add(reactionValue);
        out.push({
          key: `${pack.roomId}:${pack.stateKey}:${item.shortcode}`,
          reactionValue,
          url: item.url,
          mxcUrl: item.mxcUrl,
          title: `:${item.shortcode}: — ${pack.pack.display_name}`,
        });
        if (out.length >= 21) return out;
      }
    }
    return out;
  }, [reactPickerOpen, reactSearch, imagePacks, enabledPackRooms, menu]);

  const reactionChoices = useMemo(() => {
    if (!reactPickerOpen) return [];
    const q = reactSearch.trim();
    if (q) {
      return searchEmojis(q, { recentEmojis, limit: 48 }).map((r) => ({
        key: r.entry.hexcode,
        glyph: applySkinTone(r.entry, emojiSkinTone),
        title: `:${r.matchedShortcode}: — ${r.entry.label}`,
      }));
    }
    const base = getEmojisByCategory(0).slice(0, 48);
    const recentList = recentEmojis
      .filter((glyph) => !glyph.startsWith('mxc://') && !glyph.startsWith('data:image/'))
      .slice(0, 12)
      .map((glyph) => ({
        key: `rec-${glyph}`,
        glyph,
        title: 'Recently used',
      }));
    const seen = new Set(recentList.map((r) => r.glyph));
    const smileys = base
      .map((entry) => ({
        key: entry.hexcode,
        glyph: applySkinTone(entry, emojiSkinTone),
        title: `:${entry.shortcode}: — ${entry.label}`,
      }))
      .filter((x) => !seen.has(x.glyph));
    return [...recentList, ...smileys].slice(0, 48);
  }, [reactPickerOpen, reactSearch, recentEmojis, emojiSkinTone, emojiCatalogReady]);

  // Measured after it renders and kept on screen, clear of the notch and home indicator
  const fit = useFitInViewport<HTMLDivElement>(
    menu?.x ?? 0,
    menu?.y ?? 0,
    `${menu?.kind}:${menu?.roomId}:${menu?.eventId}:${reactPickerOpen}:${seenListOpen}`,
  );

  if (!menu) return null;

  const room = menu.kind === 'space' ? undefined : rooms.find((r) => r.roomId === menu.roomId);
  if (menu.kind !== 'space' && !room) return null;
  const space = menu.kind === 'space' ? spaces.find((s) => s.roomId === menu.roomId) : undefined;
  if (menu.kind === 'space' && !space) return null;

  // Spaces the user may link this chat to / unlink it from
  const editableSpaces = spaces.filter((s) => s.canEditChildren).sort((a, b) => a.name.localeCompare(b.name));
  const spacesWithRoom = room ? editableSpaces.filter((s) => room.spaceIds?.includes(s.roomId)) : [];
  const spacesWithoutRoom = room ? editableSpaces.filter((s) => !room.spaceIds?.includes(s.roomId)).slice(0, 3) : [];

  if (space) {
    return (
      <div
        ref={fit.ref}
        className="context-menu"
        style={fit.style}
        onClick={(e) => e.stopPropagation()}
        role="menu"
      >
        {space.canEditChildren && (
          <>
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                setNewChatSpaceId(space.roomId);
                setNewChatOpen(true);
                openContextMenu(null);
              }}
            >
              <Layers size={16} /> Create Room in Space
            </button>

            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                setAddToSpaceTarget(space.roomId);
                openContextMenu(null);
              }}
            >
              <FolderPlus size={16} /> Add / Remove Chats
            </button>

            <div className="context-menu-divider" />
          </>
        )}

        <button
          type="button"
          className="menu-item-btn danger"
          onClick={() => {
            void leaveSpace(space.roomId);
            openContextMenu(null);
          }}
        >
          <LogOut size={16} /> Leave Space
        </button>
      </div>
    );
  }

  if (room && menu.kind === 'room') {
    const isUnread = room.unreadCount > 0 || Boolean(room.markedUnread);
    return (
      <div
        ref={fit.ref}
        className="context-menu"
        style={fit.style}
        onClick={(e) => e.stopPropagation()}
        role="menu"
      >
        <button
          type="button"
          className="menu-item-btn"
          onClick={() => {
            void togglePinRoom(room.roomId);
            openContextMenu(null);
          }}
        >
          <Pin size={16} /> {room.pinnedOrder !== null ? 'Unpin Chat' : 'Pin Chat'}
        </button>

        <button
          type="button"
          className="menu-item-btn"
          onClick={() => {
            void toggleMuteRoom(room.roomId);
            openContextMenu(null);
          }}
        >
          {room.muted ? <Volume2 size={16} /> : <VolumeX size={16} />}
          {room.muted ? 'Unmute Notifications' : 'Mute Notifications'}
        </button>

        <button
          type="button"
          className="menu-item-btn"
          onClick={() => {
            void markRoomReadUnread(room.roomId, isUnread);
            openContextMenu(null);
          }}
        >
          <MailOpen size={16} /> {isUnread ? 'Mark as Read' : 'Mark as Unread'}
        </button>

        <button
          type="button"
          className="menu-item-btn"
          onClick={() => {
            void toggleArchiveRoom(room.roomId);
            openContextMenu(null);
          }}
        >
          <Archive size={16} /> {room.archived ? 'Unarchive' : 'Archive Chat'}
        </button>

        {!room.archived && (spacesWithRoom.length > 0 || spacesWithoutRoom.length > 0) && (
          <div className="context-menu-divider" />
        )}

        {spacesWithRoom.map((s) => (
          <button
            key={s.roomId}
            type="button"
            className="menu-item-btn"
            onClick={() => {
              void removeRoomFromSpace(s.roomId, room.roomId);
              openContextMenu(null);
            }}
          >
            <FolderMinus size={16} /> Remove from {s.name}
          </button>
        ))}

        {spacesWithoutRoom.map((s) => (
          <button
            key={s.roomId}
            type="button"
            className="menu-item-btn"
            onClick={() => {
              void addRoomToSpace(s.roomId, room.roomId);
              openContextMenu(null);
            }}
          >
            <FolderPlus size={16} /> Add to {s.name}
          </button>
        ))}
      </div>
    );
  }

  // Past the space and room menus only the message menu remains, which needs the room too
  if (!room) return null;

  const event = (timelines[menu.roomId] ?? []).find((e) => e.eventId === menu.eventId);
  if (!event) return null;

  const isMine = event.senderId === currentUserId;
  const isPinned = room.pinnedEventIds.includes(event.eventId);
  const readers = (event.readBy ?? []).filter((r) => r.userId !== event.senderId);
  const gifMedia =
    event.content.media &&
    (event.content.media.isGif || event.content.media.mimeType.toLowerCase() === 'image/gif')
      ? event.content.media
      : null;
  const gifMatchKey = gifMedia?.mxcUrl || gifMedia?.encryptedFile?.url || gifMedia?.previewUrl;
  const savedGifEntry = gifMatchKey
    ? savedGifs.find((g) => (g.mxcUrl || g.encryptedFile?.url || g.url) === gifMatchKey)
    : undefined;
  const canEditText =
    isMine &&
    event.type !== 'm.sticker' &&
    (event.content.msgtype === 'm.text' || event.content.msgtype === 'm.emote');
  const canEditCaption =
    isMine &&
    event.type !== 'm.sticker' &&
    (event.content.msgtype === 'm.image' ||
      (event.content.msgtype === 'm.video' && !event.content.media?.isVideoNote) ||
      event.content.msgtype === 'm.file' ||
      (event.content.msgtype === 'm.audio' && event.content.media?.isVoice === false));

  // The server never got it: replying, reacting, editing or forwarding would point at nothing there
  if (event.status === 'failed') {
    return (
      <div ref={fit.ref} className="context-menu" style={fit.style} onClick={(e) => e.stopPropagation()} role="menu">
        <div className="context-menu-note">Not sent</div>
        <button
          type="button"
          className="menu-item-btn"
          onClick={() => {
            void resendMessage(room.roomId, event.eventId);
            openContextMenu(null);
          }}
        >
          <RotateCw size={16} /> Retry
        </button>
        {event.content.body && !event.content.media && (
          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              void navigator.clipboard?.writeText(event.content.body);
              showToast('Message copied');
              openContextMenu(null);
            }}
          >
            <Copy size={16} /> Copy Text
          </button>
        )}
        <button
          type="button"
          className="menu-item-btn danger"
          onClick={() => {
            void discardMessage(room.roomId, event.eventId);
            openContextMenu(null);
          }}
        >
          <Trash2 size={16} /> Delete
        </button>
      </div>
    );
  }

  return (
    <div
      ref={fit.ref}
      className="context-menu"
      style={{ ...fit.style, minWidth: reactPickerOpen ? 276 : undefined }}
      onClick={(e) => e.stopPropagation()}
      role="menu"
    >
      <div className="context-react-strip">
        {MENU_REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            className="context-react-btn"
            onClick={() => {
              void toggleReaction(room.roomId, event.eventId, emoji);
              openContextMenu(null);
            }}
          >
            {emoji}
          </button>
        ))}
        <button
          type="button"
          className={`context-react-btn more ${reactPickerOpen ? 'active' : ''}`}
          onClick={() => setReactPickerOpen((v) => !v)}
          title="More emoji & custom image reactions"
          aria-label="Choose any emoji or custom image reaction"
        >
          <Plus size={15} />
        </button>
      </div>

      {seenListOpen && readers.length > 0 ? (
        <div className="context-seen-panel">
          <button
            type="button"
            className="context-seen-back"
            onClick={() => setSeenListOpen(false)}
          >
            <ChevronLeft size={15} />
            <span>Seen by {readers.length}</span>
          </button>
          <div className="context-seen-list">
            {readers.map((entry) => {
              const reader = users[entry.userId];
              const name =
                reader?.displayName ?? entry.userId.split(':')[0].replace(/^@/, '');
              return (
                <button
                  key={entry.userId}
                  type="button"
                  className="context-seen-row"
                  onClick={() => {
                    openUserProfile(entry.userId, room.roomId);
                    openContextMenu(null);
                  }}
                >
                  <Avatar
                    name={name}
                    colorIndex={reader?.avatarColor ?? 0}
                    size={26}
                    avatarMxcUrl={reader?.avatarMxcUrl}
                    avatarUrl={reader?.avatarUrl}
                  />
                  <span className="context-seen-info">
                    <span className="context-seen-name">{name}</span>
                    <span className="context-seen-time">Seen at {formatTime(entry.ts)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : reactPickerOpen ? (
        <div className="context-react-picker">
          <div className="search-pill" style={{ height: 30, padding: '0 8px', marginBottom: 8 }}>
            <Search size={13} className="search-pill-icon" />
            <input
              type="text"
              value={reactSearch}
              onChange={(e) => setReactSearch(e.target.value)}
              placeholder="Search emoji or custom reacts…"
              aria-label="Search reaction emojis"
              autoFocus
            />
          </div>

          {customImageReactions.length > 0 && (
            <div className="context-custom-reacts">
              <div className="context-react-section-label">Custom Image Reacts</div>
              <div className="context-react-grid custom">
                {customImageReactions.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className="context-react-btn custom-img-btn"
                    title={item.title}
                    onClick={() => {
                      void toggleReaction(room.roomId, event.eventId, item.reactionValue);
                      openContextMenu(null);
                    }}
                  >
                    <MatrixStickerImage
                      url={item.url}
                      mxcUrl={item.mxcUrl}
                      alt={item.title}
                      size={48}
                    />
                  </button>
                ))}
              </div>
            </div>
          )}

          {!emojiCatalogReady && reactionChoices.length === 0 ? (
            <div className="picker-empty" style={{ padding: '18px 8px' }}>
              Loading emojis…
            </div>
          ) : reactionChoices.length === 0 && customImageReactions.length === 0 ? (
            <div className="picker-empty" style={{ padding: '18px 8px' }}>
              No reactions matching &ldquo;{reactSearch}&rdquo;
            </div>
          ) : reactionChoices.length > 0 ? (
            <>
              {customImageReactions.length > 0 && (
                <div className="context-react-section-label">Emoji</div>
              )}
              <div className="context-react-grid">
                {reactionChoices.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className="context-react-btn"
                    title={item.title}
                    onClick={() => {
                      void toggleReaction(room.roomId, event.eventId, item.glyph);
                      openContextMenu(null);
                    }}
                  >
                    {item.glyph}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
      ) : (
        <>
          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              setReplyTo(event.eventId);
              openContextMenu(null);
            }}
          >
            <Reply size={16} /> Reply
          </button>

          {!event.isSystemNotice && room.roomKind !== 'saved' && (
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                openThread(event.threadRootId ?? event.eventId);
                openContextMenu(null);
              }}
            >
              <MessageCircle size={16} />{' '}
              {event.threadReplyCount && event.threadReplyCount > 0
                ? `View Replies (${event.threadReplyCount})`
                : event.threadRootId
                ? 'View Thread'
                : 'Reply in Thread'}
            </button>
          )}

          {!event.isSystemNotice && (
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                openForwardModal(room.roomId, [event.eventId]);
                openContextMenu(null);
              }}
            >
              <Forward size={16} /> Forward
            </button>
          )}

          {(canEditText || canEditCaption) && (
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                setEditingEvent(event.eventId);
                openContextMenu(null);
              }}
            >
              <Pencil size={16} /> {canEditCaption ? 'Edit Caption' : 'Edit'}
            </button>
          )}

          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              void navigator.clipboard?.writeText(event.content.body);
              showToast('Message copied');
              openContextMenu(null);
            }}
          >
            <Copy size={16} /> Copy Text
          </button>

          {gifMedia && (
            <button
              type="button"
              className="menu-item-btn"
              onClick={() => {
                if (savedGifEntry) {
                  removeSavedGif(savedGifEntry.id);
                } else {
                  saveGif({
                    id: `ev_${event.eventId}`,
                    title: event.content.body || gifMedia.name || 'GIF',
                    url: gifMedia.previewUrl,
                    mxcUrl: gifMedia.mxcUrl,
                    encryptedFile: gifMedia.encryptedFile,
                    mimeType: gifMedia.mimeType,
                    width: gifMedia.width,
                    height: gifMedia.height,
                    isVideo:
                      gifMedia.kind === 'video' || gifMedia.mimeType.startsWith('video/'),
                    savedAt: Date.now(),
                  });
                }
                openContextMenu(null);
              }}
            >
              <Bookmark size={16} fill={savedGifEntry ? 'currentColor' : 'none'} />{' '}
              {savedGifEntry ? 'Remove from Saved GIFs' : 'Save to GIFs'}
            </button>
          )}

          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              void togglePinEvent(room.roomId, event.eventId);
              openContextMenu(null);
            }}
          >
            <Pin size={16} /> {isPinned ? 'Unpin' : 'Pin'}
          </button>

          <button
            type="button"
            className="menu-item-btn"
            onClick={() => {
              toggleSelectEvent(event.eventId);
              openContextMenu(null);
            }}
          >
            <CheckCircle2 size={16} /> Select
          </button>

          <button
            type="button"
            className="menu-item-btn danger"
            onClick={() => {
              requestDeleteMessages(room.roomId, [event.eventId]);
              openContextMenu(null);
            }}
          >
            <Trash2 size={16} /> Delete
          </button>

          {readers.length > 0 && room.roomKind !== 'saved' && (
            <>
              <div className="context-menu-divider" />
              <button
                type="button"
                className="menu-item-btn context-seen-trigger"
                onClick={() => setSeenListOpen(true)}
              >
                <CheckCheck size={16} className="context-seen-icon" />
                <span className="context-seen-label">
                  {room.roomKind === 'dm' && readers.length === 1
                    ? `Seen at ${formatTime(readers[0].ts)}`
                    : `${readers.length} Seen`}
                </span>
                <span className="context-seen-avatars" aria-hidden="true">
                  {readers.slice(0, 3).map((entry) => {
                    const reader = users[entry.userId];
                    const name =
                      reader?.displayName ?? entry.userId.split(':')[0].replace(/^@/, '');
                    return (
                      <span key={entry.userId} className="context-seen-av-ring">
                        <Avatar
                          name={name}
                          colorIndex={reader?.avatarColor ?? 0}
                          size={18}
                          avatarMxcUrl={reader?.avatarMxcUrl}
                          avatarUrl={reader?.avatarUrl}
                        />
                      </span>
                    );
                  })}
                </span>
                <ChevronRight size={14} className="context-seen-chev" />
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
