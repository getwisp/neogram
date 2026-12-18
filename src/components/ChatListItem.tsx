import { useRef, type MouseEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  Cable,
  Lock,
  Mail,
  MailOpen,
  Pin,
  PinOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { useAnimateOnChange } from '../hooks/useAnimateOnChange';
import { useLongPress } from '../hooks/useLongPress';
import type { MatrixRoom, MatrixTimelineEvent } from '../types/matrix';
import { findDmPeerId } from '../utils/bridgedAccounts';
import { formatChatListTime, getLastEventPreview } from '../utils/format';
import { Avatar, DeliveryTicks } from './Avatar';
import { ErrorBoundary } from './ErrorBoundary';
import { SwipeableRow, type SwipeAction } from './SwipeableRow';

interface ChatListItemProps {
  room: MatrixRoom;
  lastEvent?: MatrixTimelineEvent;
  active: boolean;
  /** Swiping the row reveals its actions (touch screens) */
  swipeable?: boolean;
}

/**
 * A chat list row behind an error boundary: one chat whose preview cannot be rendered
 * must not take the rest of the list with it.
 */
export function ChatListItem(props: ChatListItemProps) {
  const { room } = props;
  const markRoomReadUnread = useChatStore((s) => s.markRoomReadUnread);
  const togglePinRoom = useChatStore((s) => s.togglePinRoom);
  const toggleArchiveRoom = useChatStore((s) => s.toggleArchiveRoom);
  const toggleMuteRoom = useChatStore((s) => s.toggleMuteRoom);

  // As in Telegram: swiping right reads (or marks unread) and pins, swiping left archives and mutes
  const isUnread = room.unreadCount > 0 || Boolean(room.markedUnread);
  const pinned = room.pinnedOrder !== null;
  const leading: SwipeAction[] = [
    {
      key: 'read',
      label: isUnread ? 'Read' : 'Unread',
      icon: isUnread ? <MailOpen size={20} /> : <Mail size={20} />,
      color: 'var(--accent)',
      run: () => void markRoomReadUnread(room.roomId, isUnread),
    },
    {
      key: 'pin',
      label: pinned ? 'Unpin' : 'Pin',
      icon: pinned ? <PinOff size={20} /> : <Pin size={20} />,
      color: '#34a853',
      run: () => void togglePinRoom(room.roomId),
    },
  ];
  // Saved Messages is one's own notes: nothing to archive or mute
  const trailing: SwipeAction[] =
    room.roomKind === 'saved'
      ? []
      : [
          {
            key: 'archive',
            label: room.archived ? 'Unarchive' : 'Archive',
            icon: room.archived ? <ArchiveRestore size={20} /> : <Archive size={20} />,
            color: '#8a8f98',
            run: () => void toggleArchiveRoom(room.roomId),
            removesRow: true,
          },
          {
            key: 'mute',
            label: room.muted ? 'Unmute' : 'Mute',
            icon: room.muted ? <Volume2 size={20} /> : <VolumeX size={20} />,
            color: '#f29b1d',
            run: () => void toggleMuteRoom(room.roomId),
          },
        ];

  return (
    <SwipeableRow leading={leading} trailing={trailing} enabled={Boolean(props.swipeable)}>
      <ErrorBoundary
        fallback={<ChatRowError room={props.room} active={props.active} />}
        resetKeys={[props.room, props.lastEvent]}
      >
        <ChatRow {...props} />
      </ErrorBoundary>
    </SwipeableRow>
  );
}

/** Keeps a chat reachable from the list when its full row fails to render */
function ChatRowError({ room, active }: Pick<ChatListItemProps, 'room' | 'active'>) {
  const selectRoom = useChatStore((s) => s.selectRoom);

  return (
    <button
      type="button"
      className={`chat-row ${active ? 'active' : ''}`}
      onClick={() => selectRoom(room.roomId)}
      title="This chat couldn't be displayed"
    >
      <Avatar
        name={room.name}
        colorIndex={room.avatarColor}
        size={48}
        kind={room.roomKind}
        avatarMxcUrl={room.avatarMxcUrl}
      />
      <div className="chat-row-body">
        <div className="chat-row-top">
          <span className="chat-row-title">{room.name}</span>
        </div>
      </div>
    </button>
  );
}

function ChatRow({ room, lastEvent, active }: ChatListItemProps) {
  const currentUserId = useChatStore((s) => s.currentUserId);
  const users = useChatStore((s) => s.users);
  const selectRoom = useChatStore((s) => s.selectRoom);
  const openContextMenu = useChatStore((s) => s.openContextMenu);
  const longPress = useLongPress((x, y) => openContextMenu({ kind: 'room', x, y, roomId: room.roomId }));
  // A new message bumps the counter, as in Telegram; reading the chat does not
  const unreadPillRef = useRef<HTMLSpanElement>(null);
  useAnimateOnChange(
    unreadPillRef,
    room.unreadCount,
    [{ transform: 'scale(1)' }, { transform: 'scale(1.28)' }, { transform: 'scale(1)' }],
    { duration: 260, easing: 'ease-out' },
    (before, after) => after > before,
  );

  const peerId = findDmPeerId(room, currentUserId);
  const peerOnline = peerId ? users[peerId]?.presence === 'online' : false;

  const isTyping = room.typingUserIds.length > 0;
  const hasDraft = !!room.draft && room.draft.trim().length > 0 && !active;

  const lastSender = lastEvent ? users[lastEvent.senderId] : undefined;
  const isOutgoingLast = lastEvent?.senderId === currentUserId;
  const showGroupSenderPrefix =
    !hasDraft &&
    !isTyping &&
    lastEvent &&
    lastEvent.content.msgtype !== 'm.notice' &&
    (room.roomKind === 'group' || room.roomKind === 'space');

  const handleContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    openContextMenu({
      kind: 'room',
      x: e.clientX,
      y: e.clientY,
      roomId: room.roomId,
    });
  };

  return (
    <button
      type="button"
      className={`chat-row ${active ? 'active' : ''}`}
      onClick={() => selectRoom(room.roomId)}
      onContextMenu={handleContextMenu}
      {...longPress}
      aria-current={active ? 'true' : undefined}
    >
      <Avatar
        name={room.name}
        colorIndex={room.avatarColor}
        size={48}
        kind={room.roomKind}
        online={peerOnline}
        avatarMxcUrl={room.avatarMxcUrl}
      />

      <div className="chat-row-body">
        <div className="chat-row-top">
          <div className="chat-row-title-wrap">
            <span className="chat-row-title">{room.name}</span>
            {room.bridgeInfo && (
              <span
                className="chat-row-icon"
                title={
                  room.roomKind === 'dm'
                    ? `Bridged ${room.bridgeInfo.protocolName} DM`
                    : `Bridged ${room.bridgeInfo.protocolName} group`
                }
                aria-label={`Bridged ${room.bridgeInfo.protocolName}`}
              >
                <Cable size={12} />
              </span>
            )}
            {room.encrypted && room.roomKind !== 'saved' && (
              <Lock size={12} className="chat-row-icon" aria-label="Encrypted" />
            )}
            {room.muted && <VolumeX size={13} className="chat-row-icon" aria-label="Muted" />}
          </div>

          <div className="chat-row-meta">
            {isOutgoingLast && !hasDraft && <DeliveryTicks status={lastEvent?.status} />}
            {lastEvent && <span>{formatChatListTime(lastEvent.originServerTs)}</span>}
          </div>
        </div>

        <div className="chat-row-bottom">
          <div className="chat-row-preview">
            {isTyping ? (
              <span className="preview-typing">
                {room.roomKind === 'dm' ? 'typing...' : `${users[room.typingUserIds[0]]?.displayName.split(' ')[0]} typing...`}
              </span>
            ) : hasDraft ? (
              <>
                <span className="preview-draft">Draft: </span>
                <span>{room.draft}</span>
              </>
            ) : (
              <>
                {showGroupSenderPrefix && (
                  <span className="preview-sender">
                    {isOutgoingLast ? 'You' : lastSender?.displayName.split(' ')[0] ?? 'Member'}:{' '}
                  </span>
                )}
                <span>{getLastEventPreview(lastEvent)}</span>
              </>
            )}
          </div>

          <div className="chat-row-badges">
            {room.mentionCount > 0 && <span className="mention-pill">@</span>}
            {room.unreadCount > 0 ? (
              <span ref={unreadPillRef} className={`unread-pill ${room.muted ? 'muted' : ''}`}>
                {room.unreadCount}
              </span>
            ) : room.markedUnread ? (
              <span
                className={`unread-pill marked-dot ${room.muted ? 'muted' : ''}`}
                title="Marked unread"
                aria-label="Marked unread"
              />
            ) : (
              room.pinnedOrder !== null && (
                <Pin size={14} className="chat-row-icon" aria-label="Pinned chat" />
              )
            )}
          </div>
        </div>
      </div>
    </button>
  );
}
