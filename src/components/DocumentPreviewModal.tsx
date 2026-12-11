import { useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, FileText, Loader2, X } from 'lucide-react';
import { triggerBlobDownload } from '../hooks/useMatrixMedia';
import { useChatStore } from '../store/useChatStore';
import { getDocumentPreviewKind } from '../utils/documentPreview';
import { formatBytes } from '../utils/format';

const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;

export function DocumentPreviewModal() {
  const file = useChatStore((s) => s.previewingFile);
  const setPreviewingFile = useChatStore((s) => s.setPreviewingFile);
  const showToast = useChatStore((s) => s.showToast);

  const [textContent, setTextContent] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [loadingText, setLoadingText] = useState(false);
  const [copied, setCopied] = useState(false);

  const kind = file ? getDocumentPreviewKind(file.name, file.mimeType) : null;

  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewingFile(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [file, setPreviewingFile]);

  useEffect(() => {
    if (!file || kind !== 'text') {
      setTextContent(null);
      setTruncated(false);
      setLoadingText(false);
      return;
    }
    let cancelled = false;
    setLoadingText(true);
    setTextContent(null);
    setTruncated(false);

    void fetch(file.url)
      .then((r) => r.text())
      .then((raw) => {
        if (cancelled) return;
        let display = raw;
        if (raw.length > MAX_TEXT_PREVIEW_BYTES) {
          display = raw.slice(0, MAX_TEXT_PREVIEW_BYTES);
          setTruncated(true);
        } else if (
          file.name.toLowerCase().endsWith('.json') ||
          file.mimeType.toLowerCase().includes('json')
        ) {
          try {
            display = JSON.stringify(JSON.parse(raw), null, 2);
          } catch {
            // keep raw
          }
        }
        setTextContent(display);
      })
      .catch(() => {
        if (!cancelled) setTextContent('Unable to read file contents.');
      })
      .finally(() => {
        if (!cancelled) setLoadingText(false);
      });

    return () => {
      cancelled = true;
    };
  }, [file, kind]);

  if (!file || !kind) return null;

  const lines = textContent !== null ? textContent.split('\n') : [];

  return (
    <div
      className="modal-backdrop doc-preview-backdrop"
      onClick={() => setPreviewingFile(null)}
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${file.name}`}
    >
      <div className="doc-preview-modal" onClick={(e) => e.stopPropagation()}>
        <div className="doc-preview-header">
          <div className="doc-preview-title-wrap">
            <FileText size={18} color="var(--accent)" />
            <div style={{ minWidth: 0 }}>
              <div className="doc-preview-name">{file.name}</div>
              <div className="doc-preview-meta">
                {file.mimeType}
                {file.sizeBytes ? ` · ${formatBytes(file.sizeBytes)}` : ''}
                {file.encrypted ? ' · E2EE' : ''}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {kind === 'text' && textContent !== null && (
              <button
                type="button"
                className="pill-action-btn"
                style={{ padding: '6px 11px', fontSize: 12.5 }}
                onClick={() => {
                  void navigator.clipboard?.writeText(textContent);
                  setCopied(true);
                  showToast('File contents copied');
                  window.setTimeout(() => setCopied(false), 1600);
                }}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            )}
            {kind === 'pdf' && (
              <a
                href={file.url}
                target="_blank"
                rel="noopener noreferrer"
                className="pill-action-btn"
                style={{ padding: '6px 11px', fontSize: 12.5, textDecoration: 'none' }}
              >
                <ExternalLink size={14} /> Open
              </a>
            )}
            <button
              type="button"
              className="pill-action-btn primary"
              style={{ padding: '6px 11px', fontSize: 12.5 }}
              onClick={() => {
                triggerBlobDownload(file.url, file.name);
                showToast(`Downloading ${file.name}`);
              }}
            >
              <Download size={14} /> Download
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setPreviewingFile(null)}
              aria-label="Close document preview"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className={`doc-preview-stage kind-${kind}`}>
          {kind === 'pdf' ? (
            <iframe
              src={file.url}
              title={file.name}
              className="doc-preview-pdf-frame"
            />
          ) : kind === 'svg' ? (
            <div className="doc-preview-svg-stage">
              <img src={file.url} alt={file.name} />
            </div>
          ) : loadingText ? (
            <div className="doc-preview-loading">
              <Loader2 size={22} className="spin" />
              <span>Loading document…</span>
            </div>
          ) : (
            <div className="doc-preview-code-scroll">
              {truncated && (
                <div className="doc-preview-truncated">
                  Showing first 512 KB — click Download for the full file.
                </div>
              )}
              <pre className="doc-preview-pre">
                {lines.map((line, i) => (
                  <div key={i} className="doc-preview-line">
                    <span className="doc-preview-ln">{i + 1}</span>
                    <span className="doc-preview-txt">{line || ' '}</span>
                  </div>
                ))}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
