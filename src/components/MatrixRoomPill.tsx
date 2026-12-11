import { useMemo } from 'react';
import { useChatStore } from '../store/useChatStore';
import type { EventId } from '../types/matrix';
import { extractSmartEmbed } from '../utils/richEmbeds';

interface MatrixRoomPillProps {
  href: string;
  label: string;
}

/**
 * A matrix.to room link inside a message. Joined rooms open in the app and anything else asks
 * before joining, the way a t.me link opens a chat preview instead of leaving Telegram.
 */
export function MatrixRoomPill({ href, label }: MatrixRoomPillProps) {
  const rooms = useChatStore((s) => s.rooms);
  const selectRoom = useChatStore((s) => s.selectRoom);
  const openRoomAtEvent = useChatStore((s) => s.openRoomAtEvent);
  const setRoomLinkTarget = useChatStore((s) => s.setRoomLinkTarget);

  const target = useMemo(() => {
    const embed = extractSmartEmbed(href);
    return embed?.kind === 'matrix_to' && embed.targetKind === 'room' ? embed : null;
  }, [href]);
  const joinedRoom = target
    ? rooms.find(
        (r) =>
          r.roomId === target.targetId ||
          r.canonicalAlias?.toLowerCase() === target.targetId.toLowerCase(),
      )
    : undefined;

  const open = () => {
    if (!target) return;
    if (joinedRoom) {
      if (target.eventId) {
        openRoomAtEvent(joinedRoom.roomId, target.eventId as EventId);
      } else {
        selectRoom(joinedRoom.roomId);
      }
      return;
    }
    setRoomLinkTarget({
      roomIdOrAlias: target.targetId,
      eventId: target.eventId as EventId | undefined,
      viaServers: target.viaServers ?? [],
    });
  };

  return (
    <a
      href={href}
      className="mx-mention-pill"
      title={target?.targetId}
      onClick={(e) => {
        e.stopPropagation();
        // Unrecognised links, modified clicks and middle clicks keep the browser's own behaviour
        if (!target || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        open();
      }}
    >
      {label}
    </a>
  );
}
