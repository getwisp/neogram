import { useEffect, useState } from 'react';
import { Loader2, Trash2, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { getLastEventPreview } from '../utils/format';

export function DeleteConfirmModal() {
  const pendingDelete = useChatStore((s) => s.pendingDelete);
  const timelines = useChatStore((s) => s.timelines);
  const users = useChatStore((s) => s.users);
  const cancelPendingDelete = useChatStore((s) => s.cancelPendingDelete);
  const confirmPendingDelete = useChatStore((s) => s.confirmPendingDelete);

  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setBusy(false);
  }, [pendingDelete]);

  useEffect(() => {
    if (!pendingDelete) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        cancelPendingDelete();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingDelete, busy, cancelPendingDelete]);

  if (!pendingDelete) return null;

  const count = pendingDelete.eventIds.length;
  const roomEvents = timelines[pendingDelete.roomId] ?? [];
  const firstEvent =
    count === 1 ? roomEvents.find((e) => e.eventId === pendingDelete.eventIds[0]) : undefined;
  const firstAuthor = firstEvent
    ? users[firstEvent.senderId]?.displayName ??
      firstEvent.senderId.split(':')[0].replace(/^@/, '')
    : undefined;

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await confirmPendingDelete();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-confirm-title"
      onClick={() => !busy && cancelPendingDelete()}
    >
      <div
        className="modal-card delete-confirm-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <span className="delete-confirm-icon" aria-hidden="true">
              <Trash2 size={17} />
            </span>
            <span id="delete-confirm-title">
              {count === 1 ? 'Delete message' : `Delete ${count} messages`}
            </span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => !busy && cancelPendingDelete()}
            aria-label="Cancel"
            disabled={busy}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ paddingTop: 12, paddingBottom: 14 }}>
          <p className="delete-confirm-text">
            {count === 1
              ? 'Are you sure you want to delete this message? It will be removed for everyone in the chat and cannot be undone.'
              : `Are you sure you want to delete these ${count} messages? They will be removed for everyone in the chat and cannot be undone.`}
          </p>

          {firstEvent && (
            <div className="delete-confirm-preview">
              {firstAuthor && <div className="delete-confirm-author">{firstAuthor}</div>}
              <div className="delete-confirm-snippet">{getLastEventPreview(firstEvent)}</div>
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button
            type="button"
            className="pill-action-btn"
            onClick={() => cancelPendingDelete()}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            className="pill-action-btn danger-solid"
            onClick={() => void handleConfirm()}
            disabled={busy}
            autoFocus
          >
            {busy ? (
              <>
                <Loader2 size={14} className="spin" /> Deleting…
              </>
            ) : (
              <>
                <Trash2 size={14} /> {count === 1 ? 'Delete' : `Delete (${count})`}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
