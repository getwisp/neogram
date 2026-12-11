import { Check, Layers, Plus, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { getPrimaryStickerEmoji } from '../utils/emojiStickers';
import { MatrixStickerImage } from './MatrixStickerImage';

export function StickerPackModal() {
  const inspecting = useChatStore((s) => s.inspectingPack);
  const setInspecting = useChatStore((s) => s.setInspectingPack);
  const imagePacks = useChatStore((s) => s.imagePacks);
  const enabledPackRooms = useChatStore((s) => s.enabledPackRooms);
  const sendSticker = useChatStore((s) => s.sendSticker);
  const toggleImagePackEnabled = useChatStore((s) => s.toggleImagePackEnabled);

  if (!inspecting) return null;

  const pack = imagePacks.find(
    (p) => p.roomId === inspecting.roomId && p.stateKey === inspecting.stateKey
  );
  if (!pack) return null;

  const isEnabled = Boolean(enabledPackRooms.rooms[pack.roomId]?.[pack.stateKey]);
  const items = Object.values(pack.images);

  return (
    <div
      className="modal-backdrop"
      onClick={() => setInspecting(null)}
      role="dialog"
      aria-modal="true"
      aria-label={`Sticker pack ${pack.pack.display_name}`}
    >
      <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Layers size={18} color="var(--accent)" />
              <span>{pack.pack.display_name}</span>
            </div>
            {pack.pack.attribution && (
              <div style={{ fontSize: 12, fontWeight: 400, color: 'var(--text-secondary)', marginTop: 2 }}>
                {pack.pack.attribution}
              </div>
            )}
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setInspecting(null)}
            aria-label="Close sticker pack sheet"
          >
            <X size={19} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          <div
            style={{
              fontSize: 12,
              padding: '8px 10px',
              borderRadius: 10,
              background: 'var(--bg-input)',
              border: '1px solid var(--border)',
              color: 'var(--text-secondary)',
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
            }}
          >
            <div>
              State event: <code>{pack.eventType}</code> · key <code>{pack.stateKey}</code>
            </div>
            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Room: <code>{pack.roomId}</code>
            </div>
          </div>

          <div className="sticker-grid" style={{ maxHeight: 280, overflowY: 'auto' }}>
            {items.map((item) => {
              const primaryEmoji = getPrimaryStickerEmoji(item);
              return (
                <button
                  key={item.shortcode}
                  type="button"
                  className="sticker-cell"
                  title={`Send :${item.shortcode}: (${item.body ?? item.shortcode})${
                    primaryEmoji ? ` · Suggests on ${primaryEmoji}` : ''
                  }`}
                  onClick={async () => {
                    await sendSticker({
                      body: item.body ?? item.shortcode,
                      url: item.url,
                      mxcUrl: item.mxcUrl,
                      info: item.info,
                      packRoomId: pack.roomId,
                      packStateKey: pack.stateKey,
                      shortcode: item.shortcode,
                    });
                    setInspecting(null);
                  }}
                >
                  <MatrixStickerImage
                    url={item.url}
                    mxcUrl={item.mxcUrl}
                    mimeType={item.info.mimetype}
                    alt={item.body ?? item.shortcode}
                  />
                  {primaryEmoji && (
                    <span className="sticker-cell-emoji" aria-hidden="true">
                      {primaryEmoji}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            {items.length} stickers · click any to send
          </span>
          <button
            type="button"
            className={`pill-action-btn ${isEnabled ? '' : 'primary'}`}
            onClick={() => void toggleImagePackEnabled(pack.roomId, pack.stateKey)}
          >
            {isEnabled ? (
              <>
                <Check size={15} /> In My Packs
              </>
            ) : (
              <>
                <Plus size={15} /> Add Pack
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
