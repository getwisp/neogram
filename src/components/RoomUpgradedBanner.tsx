import { ArrowUpCircle } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoom } from '../types/matrix';

/**
 * `m.room.tombstone`: the room was replaced by an upgrade. Sending is closed here; the banner
 * leads to the replacement room (joining it if needed), the way Telegram points from an
 * upgraded group to its supergroup.
 */
export function RoomUpgradedBanner({ room }: { room: MatrixRoom }) {
  const openUpgradedRoom = useChatStore((s) => s.openUpgradedRoom);
  if (!room.tombstone) return null;

  return (
    <div className="room-upgraded-banner" role="status">
      <ArrowUpCircle size={18} className="room-upgraded-icon" />
      <button
        type="button"
        className="room-upgraded-text"
        onClick={() => void openUpgradedRoom(room.roomId)}
      >
        <strong>This room has been upgraded</strong>
        <span>Sending is closed here. Open the new room to continue the conversation.</span>
      </button>
    </div>
  );
}
