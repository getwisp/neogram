import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, X, ZoomIn, ZoomOut } from 'lucide-react';
import { triggerBlobDownload } from '../hooks/useMatrixMedia';
import { useChatStore } from '../store/useChatStore';
import { formatTime } from '../utils/format';

export function Lightbox() {
  const lightbox = useChatStore((s) => s.lightbox);
  const setLightbox = useChatStore((s) => s.setLightbox);
  const showToast = useChatStore((s) => s.showToast);

  const [zoomed, setZoomed] = useState(false);

  const gallery = lightbox?.gallery && lightbox.gallery.length > 1 ? lightbox.gallery : null;
  const currentIdx = gallery ? Math.min(Math.max(0, lightbox?.index ?? 0), gallery.length - 1) : 0;
  const activeItem = gallery ? gallery[currentIdx] : lightbox;

  const goTo = (nextIdx: number) => {
    if (!lightbox || !gallery) return;
    const wrapped = (nextIdx + gallery.length) % gallery.length;
    const item = gallery[wrapped];
    setZoomed(false);
    setLightbox({
      ...item,
      gallery,
      index: wrapped,
    });
  };

  useEffect(() => {
    setZoomed(false);
  }, [lightbox?.url]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightbox(null);
      } else if (e.key === 'ArrowLeft' && gallery) {
        e.preventDefault();
        goTo(currentIdx - 1);
      } else if (e.key === 'ArrowRight' && gallery) {
        e.preventDefault();
        goTo(currentIdx + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, gallery, currentIdx, setLightbox]);

  if (!lightbox || !activeItem) return null;

  return (
    <div
      className="lightbox-shell"
      onClick={() => setLightbox(null)}
      role="dialog"
      aria-modal="true"
      aria-label="Image preview"
    >
      <div className="lightbox-top" onClick={(e) => e.stopPropagation()}>
        <div>
          <div style={{ fontWeight: 600, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>{activeItem.senderName}</span>
            {gallery && (
              <span className="lightbox-counter">
                {currentIdx + 1} / {gallery.length}
              </span>
            )}
          </div>
          <div style={{ fontSize: 12.5, opacity: 0.72 }}>
            {activeItem.filename} · {formatTime(activeItem.timestamp)}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="icon-btn"
            style={{ color: '#ffffff' }}
            onClick={() => setZoomed((z) => !z)}
            aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
            title={zoomed ? 'Reset zoom' : 'Zoom in (1.8×)'}
          >
            {zoomed ? <ZoomOut size={20} /> : <ZoomIn size={20} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ color: '#ffffff' }}
            onClick={() => {
              triggerBlobDownload(activeItem.url, activeItem.filename);
              showToast(`Saved ${activeItem.filename}`);
            }}
            aria-label="Download image"
          >
            <Download size={20} />
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ color: '#ffffff' }}
            onClick={() => setLightbox(null)}
            aria-label="Close image preview"
          >
            <X size={22} />
          </button>
        </div>
      </div>

      <div className="lightbox-stage">
        {gallery && (
          <button
            type="button"
            className="lightbox-nav-btn prev"
            onClick={(e) => {
              e.stopPropagation();
              goTo(currentIdx - 1);
            }}
            aria-label="Previous image"
            title="Previous (←)"
          >
            <ChevronLeft size={28} />
          </button>
        )}

        <img
          src={activeItem.url}
          alt={activeItem.caption || activeItem.filename}
          className={zoomed ? 'zoomed' : ''}
          onClick={(e) => {
            e.stopPropagation();
            setZoomed((z) => !z);
          }}
        />

        {gallery && (
          <button
            type="button"
            className="lightbox-nav-btn next"
            onClick={(e) => {
              e.stopPropagation();
              goTo(currentIdx + 1);
            }}
            aria-label="Next image"
            title="Next (→)"
          >
            <ChevronRight size={28} />
          </button>
        )}

        {activeItem.caption && (
          <div className="lightbox-caption" onClick={(e) => e.stopPropagation()}>
            {activeItem.caption}
          </div>
        )}
      </div>
    </div>
  );
}
