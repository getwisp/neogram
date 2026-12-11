import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { RoomId, UserId } from '../types/matrix';
import { Avatar } from './Avatar';

/** Every pending knock in one room, each with its reason and Accept / Decline. */
export function JoinRequestsModal() {
  const roomId = useChatStore((s) => s.joinRequestRoomId);
  const setJoinRequestRoomId = useChatStore((s) => s.setJoinRequestRoomId);
  const rooms = useChatStore((s) => s.rooms);
  const approveKnock = useChatStore((s) => s.approveKnock);
  const declineKnock = useChatStore((s) => s.declineKnock);
  const [busyUserId, setBusyUserId] = useState<UserId | null>(null);

  useEffect(() => {
    if (!roomId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && busyUserId === null) {
        setJoinRequestRoomId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [roomId, busyUserId, setJoinRequestRoomId]);

  const room = roomId ? rooms.find((r) => r.roomId === roomId) : undefined;
  if (!roomId || !room) return null;

  const requests = room.knockRequests ?? [];

  const run = async (
    action: (roomId: RoomId, userId: UserId) => Promise<void>,
    userId: UserId,
  ) => {
    setBusyUserId(userId);
    try {
      await action(roomId, userId);
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => busyUserId === null && setJoinRequestRoomId(null)}
      role="dialog"
      aria-modal="true"
      aria-label={`Join requests for ${room.name}`}
    >
      <div className="modal-card space-edit-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="space-edit-heading">
            <Avatar
              name={room.name}
              colorIndex={room.avatarColor}
              size={30}
              kind={room.roomKind}
              avatarMxcUrl={room.avatarMxcUrl}
            />
            <div>
              <div className="space-edit-title">Join Requests</div>
              <div className="space-edit-sub">
                {requests.length} pending in {room.name}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            disabled={busyUserId !== null}
            onClick={() => setJoinRequestRoomId(null)}
            aria-label="Close"
          >
            <X size={19} />
          </button>
        </div>

        <div className="modal-body space-edit-body">
          {requests.length === 0 ? (
            <div className="space-preview-status">No pending requests</div>
          ) : (
            <div className="space-picker-list">
              {requests.map((k) => {
                const busy = busyUserId !== null;
                return (
                  <div key={k.userId} className="join-request-row">
                    <Avatar
                      name={k.displayName}
                      colorIndex={k.avatarColor}
                      size={38}
                      avatarMxcUrl={k.avatarMxcUrl}
                    />
                    <div className="join-request-body">
                      <div className="space-picker-name">{k.displayName}</div>
                      <div className="join-request-reason">{k.reason || 'No reason given'}</div>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={!k.canDecline || busy}
                      onClick={() => void run(declineKnock, k.userId)}
                      aria-label={`Decline ${k.displayName}`}
                      title="Decline"
                    >
                      <X size={16} />
                    </button>
                    <button
                      type="button"
                      className="invite-btn accept"
                      disabled={!k.canApprove || busy}
                      onClick={() => void run(approveKnock, k.userId)}
                    >
                      <Check size={13} strokeWidth={2.8} /> Accept
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="pill-action-btn primary" onClick={() => setJoinRequestRoomId(null)}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
