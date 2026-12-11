import type { MouseEvent } from 'react';
import { Cable, Lock, Pin, VolumeX } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoom, MatrixTimelineEvent } from '../types/matrix';
import { findDmPeerId } from '../utils/bridgedAccounts';
import { formatChatListTime, getLastEventPreview } from '../utils/format';
import { Avatar, DeliveryTicks } from './Avatar';
import { ErrorBoundary } from './ErrorBoundary';

interface ChatListItemProps {
  room: MatrixRoom;
  lastEvent?: MatrixTimelineEvent;
  active: boolean;
}

/**
 * A chat list row behind an error boundary: one chat whose preview cannot be rendered
 * must not take the rest of the list with it.
 */
export function ChatListItem(props: ChatListItemProps) {
  return (
    <ErrorBoundary
      fallback={<ChatRowError room={props.room} active={props.active} />}
      resetKeys={[props.room, props.lastEvent]}
    >
      <ChatRow {...props} />
    </ErrorBoundary>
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
              <span className={`unread-pill ${room.muted ? 'muted' : ''}`}>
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
