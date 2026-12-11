import { useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { RoomId } from '../types/matrix';
import { Avatar } from './Avatar';

/**
 * Telegram-style folder editor for a space: tick a joined chat to link it (`m.space.child`)
 * or untick it to remove the link. Rooms not joined yet are joined from the space folder itself.
 */
export function EditSpaceModal() {
  const spaceId = useChatStore((s) => s.addToSpaceTarget);
  const setTarget = useChatStore((s) => s.setAddToSpaceTarget);
  const spaces = useChatStore((s) => s.spaces);
  const rooms = useChatStore((s) => s.rooms);
  const addRoomToSpace = useChatStore((s) => s.addRoomToSpace);
  const removeRoomFromSpace = useChatStore((s) => s.removeRoomFromSpace);
  const [pendingRoomId, setPendingRoomId] = useState<RoomId | null>(null);

  const space = spaceId ? spaces.find((s) => s.roomId === spaceId) : undefined;
  if (!spaceId || !space) return null;

  // Saved Messages is local-only, so it is never part of a space
  const candidates = rooms.filter((r) => !r.archived && r.roomKind !== 'saved');
  const inSpaceCount = candidates.filter((r) => r.spaceIds?.includes(spaceId)).length;

  const toggle = async (roomId: RoomId, inSpace: boolean) => {
    setPendingRoomId(roomId);
    try {
      await (inSpace ? removeRoomFromSpace(spaceId, roomId) : addRoomToSpace(spaceId, roomId));
    } finally {
      setPendingRoomId(null);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => pendingRoomId === null && setTarget(null)}
      role="dialog"
      aria-modal="true"
      aria-label={`Chats in ${space.name}`}
    >
      <div className="modal-card space-edit-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="space-edit-heading">
            <Avatar
              name={space.name}
              colorIndex={space.avatarColor}
              size={30}
              kind="space"
              avatarMxcUrl={space.avatarMxcUrl}
            />
            <div>
              <div className="space-edit-title">{space.name}</div>
              <div className="space-edit-sub">
                {inSpaceCount} of {candidates.length} chats in this space
              </div>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            disabled={pendingRoomId !== null}
            onClick={() => setTarget(null)}
            aria-label="Close"
          >
            <X size={19} />
          </button>
        </div>

        <div className="modal-body space-edit-body">
          {candidates.length === 0 ? (
            <div className="space-preview-status">No joined chats to add yet</div>
          ) : (
            <div className="space-picker-list">
              {candidates.map((room) => {
                const inSpace = room.spaceIds?.includes(spaceId) === true;
                const busy = pendingRoomId === room.roomId;
                return (
                  <button
                    key={room.roomId}
                    type="button"
                    className="space-picker-row"
                    aria-pressed={inSpace}
                    disabled={pendingRoomId !== null}
                    onClick={() => void toggle(room.roomId, inSpace)}
                  >
                    <Avatar
                      name={room.name}
                      colorIndex={room.avatarColor}
                      size={36}
                      kind={room.roomKind}
                      avatarMxcUrl={room.avatarMxcUrl}
                    />
                    <span className="space-picker-name">{room.name}</span>
                    {busy ? (
                      <Loader2 size={16} className="spin" />
                    ) : (
                      <span className={`space-picker-check ${inSpace ? 'on' : ''}`}>
                        {inSpace && <Check size={13} strokeWidth={3} />}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="pill-action-btn primary" onClick={() => setTarget(null)}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
