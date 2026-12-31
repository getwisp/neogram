import { useEffect, useState, type FormEvent } from 'react';
import {
  CircleDot,
  EyeOff,
  FileText,
  Film,
  Info,
  Loader2,
  Lock,
  Music,
  SendHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { isKeptAsNotSent, sendErrorReason } from '../services/sendFailure';
import { useChatStore } from '../store/useChatStore';
import { formatBytes, formatDuration } from '../utils/format';

export function AttachmentConfirmModal() {
  const pending = useChatStore((s) => s.pendingAttachments);
  const rooms = useChatStore((s) => s.rooms);
  const activeRoomId = useChatStore((s) => s.activeRoomId);
  const sendAttachment = useChatStore((s) => s.sendAttachment);
  const removePendingAttachment = useChatStore((s) => s.removePendingAttachment);
  const clearPendingAttachments = useChatStore((s) => s.clearPendingAttachments);
  const setIncomingShare = useChatStore((s) => s.setIncomingShare);
  const setRoomDraft = useChatStore((s) => s.setRoomDraft);
  const showToast = useChatStore((s) => s.showToast);

  const activeRoom = rooms.find((r) => r.roomId === activeRoomId) ?? null;

  const [caption, setCaption] = useState('');
  const [asSpoiler, setAsSpoiler] = useState(false);
  const [videoMode, setVideoMode] = useState<'video' | 'gif' | 'video_note'>('video');
  const [sending, setSending] = useState(false);

  // Pre-fill caption from current room draft when opening; reset options on close
  useEffect(() => {
    if (pending.length > 0 && activeRoom?.draft) {
      setCaption(activeRoom.draft);
    } else if (pending.length === 0) {
      setCaption('');
      setAsSpoiler(false);
      setVideoMode('video');
    }
  }, [pending.length > 0]);

  if (pending.length === 0 || !activeRoom) return null;

  const single = pending.length === 1 ? pending[0] : null;
  const hasSpoilerable = pending.some((p) => p.kind === 'image' || p.kind === 'video');
  const isSingleVideo = single?.kind === 'video';

  const handleConfirmSend = async (e?: FormEvent) => {
    e?.preventDefault();
    if (sending) return;
    setSending(true);
    const trimmedCaption = caption.trim();
    const itemsToSend = [...pending];
    const imageCount = itemsToSend.filter((it) => it.kind === 'image' && !asSpoiler && !it.spoiler).length;
    const sharedAlbumGroupId =
      imageCount >= 2
        ? `neogram_album_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
        : undefined;
    let sentCount = 0;
    try {
      for (let i = 0; i < itemsToSend.length; i++) {
        const item = itemsToSend[i];
        const isVideo = item.kind === 'video';
        const isImage = item.kind === 'image';
        const sendAsGif =
          (isVideo && isSingleVideo && videoMode === 'gif') ||
          Boolean(item.isGif) ||
          (isImage && item.mimeType.toLowerCase() === 'image/gif');
        const sendAsVideoNote =
          (isVideo && isSingleVideo && videoMode === 'video_note') || Boolean(item.isVideoNote);
        const sendAsSpoiler = (isImage || isVideo) && (asSpoiler || Boolean(item.spoiler));

        await sendAttachment({
          file: item.file,
          filename: item.filename,
          mimeType: item.mimeType,
          kind: item.kind,
          caption: i === 0 && trimmedCaption && !sendAsVideoNote ? trimmedCaption : undefined,
          width: item.width,
          height: item.height,
          durationSec: item.durationSec,
          isVoice: item.kind === 'audio' ? Boolean(item.isVoice) : undefined,
          isGif: sendAsGif || undefined,
          isVideoNote: sendAsVideoNote || undefined,
          spoiler: sendAsSpoiler || undefined,
          mediaGroupId: isImage && !sendAsSpoiler ? sharedAlbumGroupId : undefined,
          thumbnailBlob: item.thumbnailBlob,
          thumbnailMimeType: item.thumbnailMimeType,
          thumbnailWidth: item.thumbnailWidth,
          thumbnailHeight: item.thumbnailHeight,
        });
        sentCount++;
      }
      if (trimmedCaption) {
        setRoomDraft(activeRoom.roomId, '');
      }
      clearPendingAttachments();
      showToast(
        activeRoom.encrypted
          ? `Sent ${itemsToSend.length} encrypted attachment${itemsToSend.length > 1 ? 's' : ''}`
          : `Sent ${itemsToSend.length} attachment${itemsToSend.length > 1 ? 's' : ''}`
      );
    } catch (err) {
      // What reached the chat leaves this dialog, a failed one with its red mark included; the rest
      // stays here to send again. The caption went with the first one
      const reached = isKeptAsNotSent(err) ? sentCount + 1 : sentCount;
      for (const item of itemsToSend.slice(0, reached)) removePendingAttachment(item.id);
      if (reached > 0) setCaption('');
      showToast(
        isKeptAsNotSent(err)
          ? `Not sent: ${sendErrorReason(err)}. Tap the red mark to try again`
          : `Not sent: ${sendErrorReason(err)}`
      );
    } finally {
      setSending(false);
    }
  };

  /**
   * A share from another app goes to the chat the last one went to without asking (ShareTargetModal),
   * so this is where the other chat is picked: the files go back to the share picker as they came in,
   * with the typed caption along, and the chat they were meant for stays as it was.
   */
  const changeChat = () => {
    const draft = activeRoom.draft ?? '';
    const typed = caption.trim();
    // A caption that is the chat's own draft is not carried over: it stays that chat's draft
    const carriesCaption = typed.length > 0 && typed !== draft.trim();
    setRoomDraft(activeRoom.roomId, '');
    setIncomingShare({ files: pending.map((item) => item.file), text: carriesCaption ? typed : '' });
    clearPendingAttachments();
    setCaption('');
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!sending) clearPendingAttachments();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Confirm sending media"
    >
      <form
        className="attach-confirm-modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleConfirmSend(e)}
      >
        <div className="modal-header">
          <span>
            {single
              ? single.kind === 'image'
                ? single.mimeType.toLowerCase() === 'image/gif'
                  ? 'Send GIF'
                  : 'Send Photo'
                : single.kind === 'video'
                ? videoMode === 'video_note'
                  ? 'Send Video Note'
                  : videoMode === 'gif'
                  ? 'Send Video as GIF'
                  : 'Send Video'
                : single.kind === 'audio'
                ? 'Send Audio Track'
                : 'Send File'
              : `Send ${pending.length} Items`}
          </span>
          <button
            type="button"
            className="icon-btn"
            disabled={sending}
            onClick={clearPendingAttachments}
            aria-label="Cancel attachment"
          >
            <X size={19} />
          </button>
        </div>

        <div className="attach-confirm-body">
          {single ? (
            single.kind === 'image' && single.previewUrl ? (
              <div className="attach-preview-stage">
                <img
                  src={single.previewUrl}
                  alt={single.filename}
                  className={asSpoiler ? 'spoiler-preview-blur' : undefined}
                />
                <div className="attach-preview-meta">
                  <span>{single.filename}</span>
                  <span>
                    {single.width && single.height ? `${single.width}×${single.height} · ` : ''}
                    {formatBytes(single.file.size)}
                  </span>
                </div>
              </div>
            ) : single.kind === 'video' && single.previewUrl ? (
              <div
                className={`attach-preview-stage ${
                  videoMode === 'video_note' ? 'circular-stage' : ''
                }`}
              >
                <video
                  src={single.previewUrl}
                  poster={single.thumbnailPreviewUrl}
                  controls={videoMode === 'video'}
                  autoPlay={videoMode !== 'video'}
                  loop={videoMode !== 'video'}
                  playsInline
                  muted
                  className={asSpoiler ? 'spoiler-preview-blur' : undefined}
                />
                <div className="attach-preview-meta">
                  <span>{single.filename}</span>
                  <span>
                    {single.durationSec ? `${formatDuration(single.durationSec)} · ` : ''}
                    {single.width && single.height ? `${single.width}×${single.height} · ` : ''}
                    {formatBytes(single.file.size)}
                  </span>
                </div>
              </div>
            ) : single.kind === 'audio' ? (
              <div className="attach-audio-preview">
                <div className="device-row" style={{ marginBottom: single.previewUrl ? 8 : 0 }}>
                  <div className="file-icon-circle">
                    <Music size={20} />
                  </div>
                  <div className="file-info">
                    <div className="file-name">{single.filename}</div>
                    <div className="file-size">
                      {single.durationSec ? `${formatDuration(single.durationSec)} · ` : ''}
                      {formatBytes(single.file.size)}
                    </div>
                  </div>
                </div>
                {single.previewUrl && (
                  <audio src={single.previewUrl} controls style={{ width: '100%', height: 36 }} />
                )}
              </div>
            ) : (
              <div className="device-row">
                <div className="file-icon-circle">
                  <FileText size={20} />
                </div>
                <div className="file-info">
                  <div className="file-name">{single.filename}</div>
                  <div className="file-size">{formatBytes(single.file.size)}</div>
                </div>
              </div>
            )
          ) : (
            <div className="attach-multi-list">
              {pending.map((item) => (
                <div key={item.id} className="device-row" style={{ padding: '8px 10px' }}>
                  {item.kind === 'image' && item.previewUrl ? (
                    <img
                      src={item.previewUrl}
                      alt={item.filename}
                      className={asSpoiler ? 'spoiler-preview-blur' : undefined}
                      style={{
                        width: 46,
                        height: 46,
                        borderRadius: 8,
                        objectFit: 'cover',
                        flexShrink: 0,
                      }}
                    />
                  ) : item.kind === 'video' && item.thumbnailPreviewUrl ? (
                    <img
                      src={item.thumbnailPreviewUrl}
                      alt={item.filename}
                      className={asSpoiler ? 'spoiler-preview-blur' : undefined}
                      style={{
                        width: 46,
                        height: 46,
                        borderRadius: 8,
                        objectFit: 'cover',
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <div className="file-icon-circle" style={{ width: 42, height: 42 }}>
                      {item.kind === 'video' ? (
                        <Film size={18} />
                      ) : item.kind === 'audio' ? (
                        <Music size={18} />
                      ) : (
                        <FileText size={18} />
                      )}
                    </div>
                  )}
                  <div className="file-info">
                    <div className="file-name">{item.filename}</div>
                    <div className="file-size">{formatBytes(item.file.size)}</div>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 32, height: 32 }}
                    disabled={sending}
                    onClick={() => removePendingAttachment(item.id)}
                    aria-label={`Remove ${item.filename}`}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Telegram-style send options (Spoiler, GIF, Round Video Note) */}
          {(hasSpoilerable || isSingleVideo) && (
            <div className="attach-options-row">
              {hasSpoilerable && (
                <button
                  type="button"
                  className={`attach-option-chip ${asSpoiler ? 'active' : ''}`}
                  onClick={() => setAsSpoiler((v) => !v)}
                >
                  <EyeOff size={14} />
                  <span>Hide with Spoiler</span>
                </button>
              )}

              {isSingleVideo && (
                <>
                  <button
                    type="button"
                    className={`attach-option-chip ${videoMode === 'gif' ? 'active' : ''}`}
                    onClick={() => setVideoMode((m) => (m === 'gif' ? 'video' : 'gif'))}
                  >
                    <Sparkles size={14} />
                    <span>Send as GIF</span>
                  </button>
                  <button
                    type="button"
                    className={`attach-option-chip ${videoMode === 'video_note' ? 'active' : ''}`}
                    onClick={() =>
                      setVideoMode((m) => (m === 'video_note' ? 'video' : 'video_note'))
                    }
                  >
                    <CircleDot size={14} />
                    <span>Round Video Note</span>
                  </button>
                </>
              )}
            </div>
          )}

          {/* Spoilers on media are not in the Matrix spec yet (see services/mediaSpoiler.ts) */}
          {hasSpoilerable && asSpoiler && (
            <p className="attach-option-note" role="note">
              <Info size={14} aria-hidden="true" />
              <span>
                Not every Matrix app supports spoilers yet. In some, the people in this chat see the
                photo or video right away.
              </span>
            </p>
          )}

          {!(isSingleVideo && videoMode === 'video_note') && (
            <div className="modal-field" style={{ marginTop: 4 }}>
              <label htmlFor="attachment-caption-input">Caption (optional)</label>
              <input
                id="attachment-caption-input"
                name="attachment-caption-input"
                className="modal-input"
                placeholder="Add a caption…"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                autoFocus
              />
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span
            style={{
              fontSize: 12,
              color: 'var(--text-secondary)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            {activeRoom.encrypted && <Lock size={13} color="var(--success)" />}
            To <strong>{activeRoom.name}</strong>
            <button
              type="button"
              className="attach-option-chip"
              disabled={sending}
              onClick={changeChat}
            >
              Change
            </button>
          </span>

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="pill-action-btn"
              disabled={sending}
              onClick={clearPendingAttachments}
            >
              Cancel
            </button>
            <button type="submit" className="pill-action-btn primary" disabled={sending}>
              {sending ? <Loader2 size={15} className="spin" /> : <SendHorizontal size={15} />}
              Send
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
