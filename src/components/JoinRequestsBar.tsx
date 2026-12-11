import { useState } from 'react';
import { Check, Loader2, UserPlus, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoom, RoomId, UserId } from '../types/matrix';
import { Avatar } from './Avatar';

/**
 * People who knocked on a room, for members allowed to let them in: a compact bar under the
 * chat header (like Element's knocks bar) that also opens the full list.
 */
export function JoinRequestsBar({ room }: { room: MatrixRoom }) {
  const setJoinRequestRoomId = useChatStore((s) => s.setJoinRequestRoomId);
  const approveKnock = useChatStore((s) => s.approveKnock);
  const declineKnock = useChatStore((s) => s.declineKnock);
  const [busyUserId, setBusyUserId] = useState<UserId | null>(null);

  const requests = (room.knockRequests ?? []).filter((k) => k.canApprove || k.canDecline);
  if (requests.length === 0) return null;

  const first = requests[0];
  const single = requests.length === 1;
  const run = async (
    action: (roomId: RoomId, userId: UserId) => Promise<void>,
    userId: UserId,
  ) => {
    setBusyUserId(userId);
    try {
      await action(room.roomId, userId);
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div className="join-requests-bar" role="status" aria-label="Join requests">
      <div className="join-requests-avatars">
        {requests.slice(0, 2).map((k) => (
          <Avatar
            key={k.userId}
            name={k.displayName}
            colorIndex={k.avatarColor}
            size={30}
            avatarMxcUrl={k.avatarMxcUrl}
          />
        ))}
      </div>
      <button
        type="button"
        className="join-requests-text"
        onClick={() => setJoinRequestRoomId(room.roomId)}
        title="Review join requests"
      >
        <strong>
          {single ? `${first.displayName} wants to join` : `${requests.length} people want to join`}
        </strong>
        <span>{single && first.reason ? first.reason : 'Review join requests'}</span>
      </button>
      {single ? (
        <div className="join-requests-actions">
          <button
            type="button"
            className="icon-btn"
            disabled={!first.canDecline || busyUserId !== null}
            onClick={() => void run(declineKnock, first.userId)}
            aria-label="Decline request"
            title="Decline"
          >
            {busyUserId === first.userId ? <Loader2 size={16} className="spin" /> : <X size={16} />}
          </button>
          <button
            type="button"
            className="icon-btn accent"
            disabled={!first.canApprove || busyUserId !== null}
            onClick={() => void run(approveKnock, first.userId)}
            aria-label="Accept request"
            title="Accept"
          >
            <Check size={16} strokeWidth={2.6} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="invite-btn accept"
          onClick={() => setJoinRequestRoomId(room.roomId)}
        >
          <UserPlus size={13} strokeWidth={2.6} /> Review
        </button>
      )}
    </div>
  );
}
