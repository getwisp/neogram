import { useEffect, useMemo, useState } from 'react';
import { Bookmark, Check, Forward, Loader2, Lock, Search, Send, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { RoomId } from '../types/matrix';
import { getLastEventPreview } from '../utils/format';
import { Avatar } from './Avatar';

export function ForwardModal() {
  const pendingForward = useChatStore((s) => s.pendingForward);
  const rooms = useChatStore((s) => s.rooms);
  const timelines = useChatStore((s) => s.timelines);
  const users = useChatStore((s) => s.users);
  const closeForwardModal = useChatStore((s) => s.closeForwardModal);
  const forwardMessagesToRooms = useChatStore((s) => s.forwardMessagesToRooms);

  const [query, setQuery] = useState('');
  const [selectedRoomIds, setSelectedRoomIds] = useState<RoomId[]>([]);
  const [hideSender, setHideSender] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    setQuery('');
    setSelectedRoomIds([]);
    setHideSender(false);
    setSending(false);
  }, [pendingForward]);

  useEffect(() => {
    if (!pendingForward) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sending) {
        e.preventDefault();
        closeForwardModal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingForward, sending, closeForwardModal]);

  const targetRooms = useMemo(() => {
    const q = query.trim().toLowerCase();
    const writable = rooms.filter((r) => !r.readOnly && !r.archived);
    const filtered = q
      ? writable.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            (r.canonicalAlias?.toLowerCase().includes(q) ?? false) ||
            (r.roomKind === 'saved' && 'saved messages'.includes(q))
        )
      : writable;

    // Pin Saved Messages to the top just like Telegram's Forward modal
    return [...filtered].sort((a, b) => {
      if (a.roomKind === 'saved' && b.roomKind !== 'saved') return -1;
      if (b.roomKind === 'saved' && a.roomKind !== 'saved') return 1;
      const aTs = timelines[a.roomId]?.[timelines[a.roomId].length - 1]?.originServerTs ?? 0;
      const bTs = timelines[b.roomId]?.[timelines[b.roomId].length - 1]?.originServerTs ?? 0;
      return bTs - aTs;
    });
  }, [rooms, timelines, query]);

  if (!pendingForward) return null;

  const count = pendingForward.eventIds.length;
  const sourceEvents = (timelines[pendingForward.sourceRoomId] ?? []).filter((e) =>
    pendingForward.eventIds.includes(e.eventId)
  );
  const firstEvent = sourceEvents[0];
  const firstAuthor = firstEvent
    ? users[firstEvent.senderId]?.displayName ??
      firstEvent.senderId.split(':')[0].replace(/^@/, '')
    : undefined;

  const toggleRoom = (roomId: RoomId) => {
    if (sending) return;
    setSelectedRoomIds((prev) =>
      prev.includes(roomId) ? prev.filter((id) => id !== roomId) : [...prev, roomId]
    );
  };

  const handleConfirmSend = async () => {
    if (sending || selectedRoomIds.length === 0) return;
    setSending(true);
    try {
      await forwardMessagesToRooms(selectedRoomIds, { hideSender });
    } finally {
      setSending(false);
    }
  };

  const selectedRoomObjects = selectedRoomIds
    .map((id) => rooms.find((r) => r.roomId === id))
    .filter((r): r is NonNullable<typeof r> => Boolean(r));

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="forward-modal-title"
      onClick={() => !sending && closeForwardModal()}
    >
      <div
        className="modal-card forward-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Forward size={18} color="var(--accent)" />
            <span id="forward-modal-title">
              {count === 1 ? 'Forward message' : `Forward ${count} messages`}
            </span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => !sending && closeForwardModal()}
            aria-label="Close forward modal"
            disabled={sending}
          >
            <X size={18} />
          </button>
        </div>

        <div className="forward-modal-search">
          <div className="search-pill" style={{ height: 34, padding: '0 10px' }}>
            <Search size={14} className="search-pill-icon" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Select chats to forward to…"
              aria-label="Search chats to forward to"
              autoFocus
              disabled={sending}
            />
            {query && (
              <button
                type="button"
                className="search-clear-btn"
                onClick={() => setQuery('')}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Selected recipient chips */}
        {selectedRoomObjects.length > 0 && (
          <div className="forward-selected-chips">
            {selectedRoomObjects.map((r) => (
              <button
                key={r.roomId}
                type="button"
                className="forward-selected-chip"
                onClick={() => toggleRoom(r.roomId)}
                disabled={sending}
                title="Click to remove"
              >
                <span>{r.roomKind === 'saved' ? 'Saved Messages' : r.name}</span>
                <X size={12} />
              </button>
            ))}
          </div>
        )}

        {firstEvent && (
          <div className="forward-modal-preview">
            <span className="forward-preview-label">
              {count === 1
                ? hideSender
                  ? 'Anonymous forward (sender hidden)'
                  : `From ${firstAuthor}`
                : hideSender
                ? `${count} messages (sender names hidden)`
                : `${count} messages selected`}
            </span>
            <span className="forward-preview-snippet">
              {count === 1
                ? getLastEventPreview(firstEvent)
                : sourceEvents.map((e) => getLastEventPreview(e)).join(' · ')}
            </span>
          </div>
        )}

        <div className="forward-room-list" role="listbox" aria-multiselectable="true">
          {targetRooms.length === 0 ? (
            <div className="picker-empty" style={{ padding: '26px 12px' }}>
              No chats matching &ldquo;{query}&rdquo;
            </div>
          ) : (
            targetRooms.map((r) => {
              const isSelected = selectedRoomIds.includes(r.roomId);
              return (
                <button
                  key={r.roomId}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`forward-room-row ${isSelected ? 'selected' : ''}`}
                  disabled={sending}
                  onClick={() => toggleRoom(r.roomId)}
                >
                  {r.roomKind === 'saved' ? (
                    <span className="forward-saved-avatar" aria-hidden="true">
                      <Bookmark size={18} fill="currentColor" />
                    </span>
                  ) : (
                    <Avatar
                      name={r.name}
                      colorIndex={r.avatarColor}
                      size={38}
                      avatarMxcUrl={r.avatarMxcUrl}
                    />
                  )}
                  <span className="forward-room-meta">
                    <span className="forward-room-name">
                      {r.roomKind === 'saved' ? 'Saved Messages' : r.name}
                    </span>
                    <span className="forward-room-sub">
                      {r.roomKind === 'saved'
                        ? 'Your personal cloud storage'
                        : r.roomKind === 'dm'
                        ? 'Direct message'
                        : `${r.memberIds.length} members`}
                      {r.encrypted && (
                        <>
                          {' · '}
                          <Lock size={10} style={{ verticalAlign: -1 }} /> E2EE
                        </>
                      )}
                    </span>
                  </span>
                  <span
                    className={`forward-room-check ${isSelected ? 'checked' : ''}`}
                    aria-hidden="true"
                  >
                    {isSelected && <Check size={12} strokeWidth={3} />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="modal-footer forward-modal-footer">
          <label className="forward-hide-sender-toggle">
            <input
              type="checkbox"
              checked={hideSender}
              onChange={(e) => setHideSender(e.target.checked)}
              disabled={sending}
            />
            <span>Hide sender name</span>
          </label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="pill-action-btn"
              onClick={() => closeForwardModal()}
              disabled={sending}
            >
              Cancel
            </button>
            <button
              type="button"
              className="pill-action-btn primary"
              onClick={() => void handleConfirmSend()}
              disabled={sending || selectedRoomIds.length === 0}
            >
              {sending ? (
                <>
                  <Loader2 size={14} className="spin" /> Sending…
                </>
              ) : (
                <>
                  <Send size={14} />{' '}
                  {selectedRoomIds.length > 1
                    ? `Send (${selectedRoomIds.length})`
                    : 'Send'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
