import { useEffect, useState } from 'react';
import { Hash, Loader2, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoomPreview } from '../types/matrix';
import { Avatar } from './Avatar';

function hashColor(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % 7;
}

/** Asks before joining a room the user only has a link to. */
export function JoinRoomModal() {
  const target = useChatStore((s) => s.roomLinkTarget);
  const setRoomLinkTarget = useChatStore((s) => s.setRoomLinkTarget);
  const joinRoom = useChatStore((s) => s.joinRoom);
  const fetchRoomPreview = useChatStore((s) => s.fetchRoomPreview);
  const [preview, setPreview] = useState<MatrixRoomPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetId = target?.roomIdOrAlias;

  useEffect(() => {
    setError(null);
  }, [targetId]);

  // Live directory summary (name, avatar, topic, member count); unknown rooms fall back to the ID
  useEffect(() => {
    if (!targetId) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void fetchRoomPreview(targetId)
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [targetId, fetchRoomPreview]);

  useEffect(() => {
    if (!targetId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        setRoomLinkTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [targetId, busy, setRoomLinkTarget]);

  if (!target) return null;

  const handleJoin = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // The store opens the room and jumps to the linked message
      await joinRoom(target.roomIdOrAlias, target.viaServers, target.eventId);
      setRoomLinkTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join room');
    } finally {
      setBusy(false);
    }
  };

  const displayName = preview?.name || target.roomIdOrAlias;

  return (
    <div
      className="modal-backdrop"
      onClick={() => !busy && setRoomLinkTarget(null)}
      role="dialog"
      aria-modal="true"
      aria-label="Join room"
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>Join Room</span>
          <button
            type="button"
            className="icon-btn"
            disabled={busy}
            onClick={() => setRoomLinkTarget(null)}
            aria-label="Close"
          >
            <X size={19} />
          </button>
        </div>

        <div className="modal-body">
          {/* Same room header as the knock dialog */}
          <div className="knock-target">
            {preview?.avatarMxcUrl ? (
              <Avatar
                name={displayName}
                colorIndex={hashColor(target.roomIdOrAlias)}
                size={46}
                avatarMxcUrl={preview.avatarMxcUrl}
              />
            ) : (
              <div
                className="smart-embed-icon matrix"
                style={{ width: 46, height: 46, borderRadius: 12 }}
              >
                <Hash size={22} />
              </div>
            )}
            <div className="knock-target-body">
              <div className="knock-target-name">{displayName}</div>
              <div className="knock-target-sub">
                {loading
                  ? 'Looking up this room…'
                  : preview?.topic || target.roomIdOrAlias}
              </div>
            </div>
          </div>

          {preview?.numJoinedMembers !== undefined && (
            <div className="knock-target-sub">
              {preview.numJoinedMembers.toLocaleString()} members
            </div>
          )}

          {error && (
            <div role="alert" style={{ fontSize: 12.5, color: 'var(--danger)' }}>
              {error}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="pill-action-btn"
            disabled={busy}
            onClick={() => setRoomLinkTarget(null)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="pill-action-btn primary"
            disabled={busy}
            onClick={() => void handleJoin()}
          >
            {busy && <Loader2 size={14} className="spin" />}
            Join
          </button>
        </div>
      </div>
    </div>
  );
}
