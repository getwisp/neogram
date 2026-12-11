import { useEffect, useState, type FormEvent } from 'react';
import { Hash, Layers, Loader2, Lock, User, Users, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoomPreview } from '../types/matrix';
import { Avatar } from './Avatar';

export function NewChatModal() {
  const open = useChatStore((s) => s.newChatOpen);
  const setOpen = useChatStore((s) => s.setNewChatOpen);
  const createRoom = useChatStore((s) => s.createRoom);
  const joinRoom = useChatStore((s) => s.joinRoom);
  const fetchRoomPreview = useChatStore((s) => s.fetchRoomPreview);
  const newChatSpaceId = useChatStore((s) => s.newChatSpaceId);
  const newChatMode = useChatStore((s) => s.newChatMode);
  const spaces = useChatStore((s) => s.spaces);
  const createSpace = useChatStore((s) => s.createSpace);

  const [mode, setMode] = useState<'dm' | 'group' | 'join' | 'space'>('dm');
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [encrypted, setEncrypted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [roomPreview, setRoomPreview] = useState<MatrixRoomPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const targetSpaceId = newChatSpaceId;
  const targetSpace = targetSpaceId ? spaces.find((s) => s.roomId === targetSpaceId) : undefined;
  const targetSpaceName = targetSpace?.name;

  // Opened from inside a space folder: groups created here are linked to that space
  useEffect(() => {
    if (!open) return;
    if (targetSpaceId || newChatMode === 'group') {
      setMode('group');
    } else if (newChatMode === 'space') {
      setMode('space');
    }
  }, [open, targetSpaceId, newChatMode]);

  useEffect(() => {
    if (!open || mode !== 'join') {
      setRoomPreview(null);
      setPreviewLoading(false);
      return;
    }
    const q = handle.trim();
    if (!q || (!q.startsWith('#') && !q.startsWith('!')) || !q.includes(':')) {
      setRoomPreview(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    const timer = window.setTimeout(() => {
      void fetchRoomPreview(q)
        .then((res) => {
          if (!cancelled) setRoomPreview(res);
        })
        .finally(() => {
          if (!cancelled) setPreviewLoading(false);
        });
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, mode, handle, fetchRoomPreview]);

  if (!open) return null;

  const canSubmit =
    mode === 'join' ? handle.trim().length > 0 : name.trim().length > 0;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit || busy) return;
    setError(null);
    setBusy(true);
    try {
      if (mode === 'join') {
        await joinRoom(handle.trim());
      } else if (mode === 'space') {
        await createSpace({ name: name.trim(), topic: handle.trim() || undefined });
      } else {
        await createRoom({
          name: name.trim(),
          roomKind: mode,
          encrypted,
          handleOrAlias: handle.trim() || undefined,
        });
      }
      setName('');
      setHandle('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed. Check the Matrix ID or room alias.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => !busy && setOpen(false)}
      role="dialog"
      aria-modal="true"
    >
      <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="modal-header">
          <span>New Matrix Chat</span>
          <button
            type="button"
            className="icon-btn"
            disabled={busy}
            onClick={() => setOpen(false)}
            aria-label="Close"
          >
            <X size={19} />
          </button>
        </div>

        <div className="modal-body">
          {targetSpaceName && (
            <div className="space-target-hint">
              <Layers size={14} />
              <span>
                New groups are added to <strong>{targetSpaceName}</strong>
              </span>
            </div>
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${targetSpaceName ? 3 : 4}, 1fr)`,
              gap: 6,
            }}
          >
            <button
              type="button"
              className={`pill-action-btn ${mode === 'dm' ? 'primary' : ''}`}
              style={{ justifyContent: 'center', padding: '9px 4px', fontSize: 12.5, whiteSpace: 'nowrap' }}
              onClick={() => {
                setMode('dm');
                setError(null);
              }}
            >
              <User size={15} /> Direct
            </button>
            <button
              type="button"
              className={`pill-action-btn ${mode === 'group' ? 'primary' : ''}`}
              style={{ justifyContent: 'center', padding: '9px 4px', fontSize: 12.5, whiteSpace: 'nowrap' }}
              onClick={() => {
                setMode('group');
                setError(null);
              }}
            >
              <Users size={15} /> Group
            </button>
            <button
              type="button"
              className={`pill-action-btn ${mode === 'join' ? 'primary' : ''}`}
              style={{ justifyContent: 'center', padding: '9px 4px', fontSize: 12.5, whiteSpace: 'nowrap' }}
              onClick={() => {
                setMode('join');
                setError(null);
              }}
            >
              <Hash size={15} /> Join Room
            </button>
            {!targetSpaceName && (
              <button
                type="button"
                className={`pill-action-btn ${mode === 'space' ? 'primary' : ''}`}
                style={{ justifyContent: 'center', padding: '9px 4px', fontSize: 12.5, whiteSpace: 'nowrap' }}
                onClick={() => {
                  setMode('space');
                  setError(null);
                }}
              >
                <Layers size={15} /> Space
              </button>
            )}
          </div>

          {mode === 'join' ? (
            <div className="modal-field">
              <label htmlFor="join-room-alias">Room Alias or Matrix Room ID</label>
              <input
                id="join-room-alias"
                className="modal-input"
                placeholder="#matrix:matrix.org or !roomid:server"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                autoFocus
              />
              {previewLoading && (
                <div className="join-room-preview-status">
                  <Loader2 size={13} className="spin" /> Loading room preview…
                </div>
              )}
              {!previewLoading && roomPreview && (
                <div className="join-room-preview-card">
                  <Avatar
                    name={roomPreview.name}
                    colorIndex={roomPreview.roomId.length % 7}
                    size={42}
                    avatarMxcUrl={roomPreview.avatarMxcUrl}
                  />
                  <div className="smart-embed-info">
                    <div className="smart-embed-kicker">
                      Room Preview
                      {typeof roomPreview.numJoinedMembers === 'number' && (
                        <span className="smart-embed-members">
                          <Users size={10} /> {roomPreview.numJoinedMembers.toLocaleString()}
                        </span>
                      )}
                    </div>
                    <div className="smart-embed-title">{roomPreview.name}</div>
                    {roomPreview.topic && (
                      <div className="smart-embed-sub">{roomPreview.topic}</div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="modal-field">
                <label htmlFor="new-room-name">
                  {mode === 'dm' ? 'Contact Name' : mode === 'space' ? 'Space Name' : 'Group Name'}
                </label>
                <input
                  id="new-room-name"
                  className="modal-input"
                  placeholder={
                    mode === 'dm' ? 'e.g. Alex Rivera' : mode === 'space' ? 'e.g. Design Guild' : 'e.g. Matrix Rust Hackers'
                  }
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="modal-field">
                <label htmlFor="new-room-handle">
                  {mode === 'dm'
                    ? 'Matrix ID (optional)'
                    : mode === 'space'
                    ? 'Topic (optional)'
                    : 'Room Alias (optional)'}
                </label>
                <input
                  id="new-room-handle"
                  className="modal-input"
                  placeholder={
                    mode === 'dm'
                      ? '@alex:matrix.org'
                      : mode === 'space'
                      ? 'What is this space about?'
                      : '#rust-hackers:matrix.org'
                  }
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                />
              </div>

              {mode !== 'space' && (
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '6px 2px',
                    cursor: 'pointer',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
                    <Lock size={16} color="var(--success)" />
                    End-to-End Encryption (Megolm)
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={encrypted}
                    className={`toggle-switch ${encrypted ? 'on' : ''}`}
                    onClick={() => setEncrypted((v) => !v)}
                  />
                </label>
              )}
            </>
          )}

          {error && (
            <div
              style={{
                fontSize: 12.5,
                color: 'var(--danger)',
                background: 'color-mix(in srgb, var(--danger) 10%, transparent)',
                padding: '8px 10px',
                borderRadius: 10,
              }}
            >
              {error}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="pill-action-btn"
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            Cancel
          </button>
          <button type="submit" className="pill-action-btn primary" disabled={!canSubmit || busy}>
            {busy && <Loader2 size={14} className="spin" />}
            {mode === 'join' ? 'Join Room' : mode === 'space' ? 'Create Space' : 'Start Chat'}
          </button>
        </div>
      </form>
    </div>
  );
}
