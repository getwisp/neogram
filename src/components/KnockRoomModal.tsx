import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { Avatar } from './Avatar';

/** Asks to join a knock-only room: an optional reason travels with the knock for members to read. */
export function KnockRoomModal() {
  const target = useChatStore((s) => s.knockTarget);
  const setKnockTarget = useChatStore((s) => s.setKnockTarget);
  const knockRoom = useChatStore((s) => s.knockRoom);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const targetRoomId = target?.roomId;
  useEffect(() => {
    setReason('');
  }, [targetRoomId]);

  useEffect(() => {
    if (!targetRoomId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        setKnockTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [targetRoomId, busy, setKnockTarget]);

  if (!target) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      // The store closes the dialog when the request is on its way
      await knockRoom(target.roomId, {
        reason: reason.trim() || undefined,
        viaServers: target.viaServers,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => !busy && setKnockTarget(null)}
      role="dialog"
      aria-modal="true"
      aria-label="Ask to join"
    >
      <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="modal-header">
          <span>Ask to Join</span>
          <button
            type="button"
            className="icon-btn"
            disabled={busy}
            onClick={() => setKnockTarget(null)}
            aria-label="Close"
          >
            <X size={19} />
          </button>
        </div>

        <div className="modal-body">
          <div className="knock-target">
            <Avatar
              name={target.name}
              colorIndex={target.avatarColor}
              size={46}
              avatarMxcUrl={target.avatarMxcUrl}
            />
            <div className="knock-target-body">
              <div className="knock-target-name">{target.name}</div>
              <div className="knock-target-sub">
                This room admits people by request. A member has to approve yours before you can
                join.
              </div>
            </div>
          </div>

          <div className="modal-field">
            <label htmlFor="knock-reason">Reason (optional)</label>
            <input
              id="knock-reason"
              className="modal-input"
              placeholder="e.g. I design Matrix clients and would like to follow the review"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              autoFocus
            />
          </div>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="pill-action-btn"
            disabled={busy}
            onClick={() => setKnockTarget(null)}
          >
            Cancel
          </button>
          <button type="submit" className="pill-action-btn primary" disabled={busy}>
            {busy && <Loader2 size={14} className="spin" />}
            Send Request
          </button>
        </div>
      </form>
    </div>
  );
}
