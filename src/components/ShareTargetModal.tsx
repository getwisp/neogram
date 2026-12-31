import { useEffect, useMemo, useState } from 'react';
import { Bookmark, Lock, Search, Share2, X } from 'lucide-react';
import { useChatStore, type IncomingShare } from '../store/useChatStore';
import type { RoomId } from '../types/matrix';
import { rememberSharedChat } from '../services/shareTargetMemory';
import { Avatar } from './Avatar';

/** "2 photos and a video", "a file", … for the header of the share */
function describeFiles(files: File[]): string {
  const images = files.filter((f) => f.type.startsWith('image/')).length;
  const videos = files.filter((f) => f.type.startsWith('video/')).length;
  const others = files.length - images - videos;
  const part = (n: number, one: string, many: string) => (n === 0 ? null : n === 1 ? `a ${one}` : `${n} ${many}`);
  const parts = [part(images, 'photo', 'photos'), part(videos, 'video', 'videos'), part(others, 'file', 'files')].filter(
    (p): p is string => p !== null,
  );
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? '';
}

function describeShare(share: IncomingShare): string {
  const files = describeFiles(share.files);
  if (files && share.text) return `${files} with text`;
  return files || 'Text';
}

/**
 * Asks which chat content shared from another app goes to (src/services/shareTarget.ts). Picking a
 * chat opens it with the files and text in its composer, ready to add a caption and send.
 */
export function ShareTargetModal() {
  const share = useChatStore((s) => s.incomingShare);
  const rooms = useChatStore((s) => s.rooms);
  const timelines = useChatStore((s) => s.timelines);
  const setIncomingShare = useChatStore((s) => s.setIncomingShare);
  const shareIntoRoom = useChatStore((s) => s.shareIntoRoom);

  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIncomingShare(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setIncomingShare]);

  // The chat the last share went to, when the share came from the share sheet. It comes first, which
  // is the whole convenience: sharing the same way twice is one tap on the first row, but which chat
  // it goes to stays a choice rather than something the last share decides quietly
  const lastRoomId = share?.preferredRoomId ?? null;

  // The chats the user can write in: the last one shared to first, then Saved Messages, then the most
  // recently active
  const targetRooms = useMemo(() => {
    const q = query.trim().toLowerCase();
    const writable = rooms.filter((r) => !r.readOnly && !r.archived && !r.tombstone);
    const filtered = q
      ? writable.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            (r.canonicalAlias?.toLowerCase().includes(q) ?? false) ||
            (r.roomKind === 'saved' && 'saved messages'.includes(q)),
        )
      : writable;
    const lastTs = (roomId: RoomId) => timelines[roomId]?.[timelines[roomId].length - 1]?.originServerTs ?? 0;
    return [...filtered].sort((a, b) => {
      if (a.roomId === lastRoomId) return -1;
      if (b.roomId === lastRoomId) return 1;
      if (a.roomKind === 'saved' && b.roomKind !== 'saved') return -1;
      if (b.roomKind === 'saved' && a.roomKind !== 'saved') return 1;
      return lastTs(b.roomId) - lastTs(a.roomId);
    });
  }, [rooms, timelines, query, lastRoomId]);

  if (!share) return null;

  const previewText = share.text.length > 140 ? `${share.text.slice(0, 140)}…` : share.text;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-target-title"
      onClick={() => setIncomingShare(null)}
    >
      <div className="modal-card forward-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Share2 size={18} color="var(--accent)" />
            <span id="share-target-title">Share to…</span>
          </div>
          <button type="button" className="icon-btn" onClick={() => setIncomingShare(null)} aria-label="Cancel sharing">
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
              placeholder="Search chats…"
              aria-label="Search chats to share to"
            />
            {query && (
              <button type="button" className="search-clear-btn" onClick={() => setQuery('')} aria-label="Clear search">
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        <div className="forward-modal-preview">
          <span className="forward-preview-label">{describeShare(share)}</span>
          {(previewText || share.files.length > 0) && (
            <span className="forward-preview-snippet">
              {previewText || share.files.map((f) => f.name).join(' · ')}
            </span>
          )}
        </div>

        <div className="forward-room-list" role="listbox" aria-label="Chats">
          {targetRooms.length === 0 ? (
            <div className="picker-empty" style={{ padding: '26px 12px' }}>
              {query ? <>No chats matching &ldquo;{query}&rdquo;</> : 'No chats yet'}
            </div>
          ) : (
            targetRooms.map((r) => (
              <button
                key={r.roomId}
                type="button"
                role="option"
                aria-selected={false}
                className="forward-room-row"
                onClick={() => {
                  rememberSharedChat(r.roomId);
                  shareIntoRoom(r.roomId);
                }}
              >
                {r.roomKind === 'saved' ? (
                  <span className="forward-saved-avatar" aria-hidden="true">
                    <Bookmark size={18} fill="currentColor" />
                  </span>
                ) : (
                  <Avatar name={r.name} colorIndex={r.avatarColor} size={38} avatarMxcUrl={r.avatarMxcUrl} />
                )}
                <span className="forward-room-meta">
                  <span className="forward-room-name">{r.roomKind === 'saved' ? 'Saved Messages' : r.name}</span>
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
                    {r.roomId === lastRoomId && (
                      <span style={{ color: 'var(--accent)' }}> · Last used</span>
                    )}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
