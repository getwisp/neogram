import { lazy, Suspense, useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  Check,
  Cloud,
  Download,
  FolderUp,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import { DEMO_ONLY } from '../config/hosting';
import { useChatStore } from '../store/useChatStore';
import type { ImportStickerDraftItem } from '../types/matrix';
import {
  buildStickersFromFiles,
  extractPackShortName,
  fetchTelegramStickerSet,
  loadTelegramBotToken,
  saveTelegramBotToken,
} from '../services/telegramStickers';
import { isTgsStickerMime, isVideoStickerMime } from './MatrixStickerImage';

const LottieStickerPlayer = lazy(() =>
  import('./LottieStickerPlayer').then((m) => ({ default: m.LottieStickerPlayer }))
);

type ImportSourceTab = 'telegram' | 'files';

// Fetching from Telegram needs the /_tg-api proxy, which only exists in the dev server
const defaultTab: ImportSourceTab = DEMO_ONLY ? 'files' : 'telegram';

export function TelegramStickerImportModal() {
  const open = useChatStore((s) => s.telegramImportOpen);
  const initialInput = useChatStore((s) => s.telegramImportInitialInput);
  const closeModal = useChatStore((s) => s.closeTelegramImport);
  const adapterMode = useChatStore((s) => s.adapterMode);
  const saveImagePack = useChatStore((s) => s.saveImagePack);

  const [tab, setTab] = useState<ImportSourceTab>(defaultTab);
  const [linkInput, setLinkInput] = useState('');
  const [botToken, setBotToken] = useState(() => loadTelegramBotToken());
  const [showTokenEditor, setShowTokenEditor] = useState(() => !loadTelegramBotToken());
  const [packTitle, setPackTitle] = useState('');
  const [packShortName, setPackShortName] = useState('');
  const [items, setItems] = useState<ImportStickerDraftItem[]>([]);
  const [animatedCount, setAnimatedCount] = useState(0);
  const [animatedFallbackCount, setAnimatedFallbackCount] = useState(0);
  const [skippedCount, setSkippedCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [fileDragOver, setFileDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const itemsRef = useRef<ImportStickerDraftItem[]>([]);
  itemsRef.current = items;

  const revokePreviewUrls = (list: ImportStickerDraftItem[]) => {
    for (const it of list) {
      if (it.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(it.previewUrl);
      }
    }
  };

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      revokePreviewUrls(itemsRef.current);
      setItems([]);
      setPackTitle('');
      setPackShortName('');
      setAnimatedCount(0);
      setAnimatedFallbackCount(0);
      setSkippedCount(0);
      setError(null);
      setBusy(false);
      setSaving(false);
      setProgressText('');
      setProgressPct(0);
      return;
    }

    const saved = loadTelegramBotToken();
    setBotToken(saved);
    setShowTokenEditor(!saved);
    setTab(defaultTab);
    setError(null);
    if (initialInput) {
      setLinkInput(initialInput);
    }
  }, [open, initialInput]);

  if (!open) return null;

  const parsedShortName = extractPackShortName(linkInput);
  const selectedItems = items.filter((it) => it.selected);

  const handleFetchTelegramPack = async () => {
    setError(null);
    const shortName = extractPackShortName(linkInput);
    if (!shortName) {
      setError('Paste a valid Telegram pack link (e.g. https://t.me/addstickers/Animals) or pack name.');
      return;
    }
    const cleanToken = botToken.trim();
    if (!cleanToken) {
      setShowTokenEditor(true);
      setError('Enter a Telegram Bot Token from @BotFather once to fetch sticker packs directly.');
      return;
    }

    saveTelegramBotToken(cleanToken);
    setShowTokenEditor(false);
    revokePreviewUrls(items);
    setItems([]);
    setBusy(true);
    setProgressPct(5);
    setProgressText(`Connecting to Telegram for "${shortName}"…`);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await fetchTelegramStickerSet({
        shortName,
        botToken: cleanToken,
        signal: controller.signal,
        onProgress: (done, total, label) => {
          setProgressText(label);
          setProgressPct(Math.max(8, Math.round((done / Math.max(1, total)) * 100)));
        },
      });
      setPackTitle(result.title);
      setPackShortName(result.shortName);
      setItems(result.items);
      setAnimatedCount(result.animatedCount);
      setAnimatedFallbackCount(result.animatedFallbackCount);
      setSkippedCount(result.skippedCount);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Failed to fetch Telegram sticker pack.');
    } finally {
      setBusy(false);
      setProgressText('');
      setProgressPct(0);
      abortRef.current = null;
    }
  };

  const handleLocalFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    setError(null);
    setBusy(true);
    try {
      const inferredName =
        packTitle.trim() ||
        arr[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 32) ||
        'My Imported Stickers';
      const built = await buildStickersFromFiles(arr, inferredName);
      if (built.length === 0) {
        setError('No sticker files found. Select .webp, .png, .gif, .jpg, .svg, .webm, .mp4, or .tgs stickers.');
        return;
      }
      setPackTitle((prev) => prev || inferredName);
      setPackShortName((prev) => prev || inferredName.toLowerCase().replace(/[^a-z0-9_]+/g, '_'));
      setAnimatedCount((prev) => prev + built.filter((b) => b.wasAnimated).length);
      setItems((prev) => [...prev, ...built]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read selected files.');
    } finally {
      setBusy(false);
    }
  };

  const handleDropFiles = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setFileDragOver(false);
    if (e.dataTransfer?.files?.length) {
      void handleLocalFiles(e.dataTransfer.files);
    }
  };

  const toggleItem = (id: string) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, selected: !it.selected } : it)));
  };

  const setAllSelected = (selected: boolean) => {
    setItems((prev) => prev.map((it) => ({ ...it, selected })));
  };

  const updateItemEmoji = (id: string, rawEmoji: string) => {
    const clean = rawEmoji.trim();
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const baseKeywords = it.keywords.filter((k) => k !== it.emoji);
        const baseBody = it.emoji && it.body.startsWith(`${it.emoji} `)
          ? it.body.slice(it.emoji.length + 1)
          : it.body;
        return {
          ...it,
          emoji: clean || undefined,
          body: clean ? `${clean} ${baseBody}` : baseBody,
          keywords: clean ? [...baseKeywords, clean] : baseKeywords,
        };
      })
    );
  };

  const handleSavePack = async () => {
    if (selectedItems.length === 0 || saving) return;
    setError(null);
    setSaving(true);
    setProgressPct(5);
    setProgressText(
      adapterMode === 'live'
        ? 'Uploading stickers to your Matrix homeserver…'
        : 'Saving stickers locally…'
    );

    const cleanTitle = packTitle.trim() || packShortName || 'Imported Stickers';
    const rawSlug = (packShortName || cleanTitle)
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    const stateKey = `${tab === 'telegram' ? 'tg' : 'custom'}_${rawSlug || Date.now().toString(36)}`;

    try {
      await saveImagePack({
        stateKey,
        displayName: cleanTitle,
        attribution:
          tab === 'telegram' && packShortName
            ? `Imported from t.me/addstickers/${packShortName}`
            : 'Imported via Neogram',
        items: selectedItems.map((it) => ({
          shortcode: it.shortcode,
          body: it.body,
          blob: it.blob,
          mimeType: it.mimeType,
          width: it.width,
          height: it.height,
          isAnimated: Boolean(it.wasAnimated && !it.fellBackToStatic),
          thumbnailBlob: it.thumbnailBlob,
          thumbnailMimeType: it.thumbnailMimeType,
          thumbnailWidth: it.thumbnailWidth,
          thumbnailHeight: it.thumbnailHeight,
          keywords: it.keywords,
        })),
        onProgress: (done, total, stage) => {
          setProgressText(stage);
          setProgressPct(Math.max(8, Math.round((done / Math.max(1, total)) * 100)));
        },
      });
      closeModal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save sticker pack.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => !saving && closeModal()}
      role="dialog"
      aria-modal="true"
      aria-label={DEMO_ONLY ? 'Import Sticker Pack' : 'Import Telegram Sticker Pack'}
    >
      <div
        className="modal-card tg-import-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Sparkles size={19} color="var(--accent)" />
            <div>
              <div>Import Sticker Pack</div>
              <div style={{ fontSize: 12, fontWeight: 400, color: 'var(--text-secondary)' }}>
                {DEMO_ONLY
                  ? 'Make a Matrix sticker pack from your own images (MSC2545)'
                  : 'Bring your Telegram stickers to Matrix (MSC2545)'}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => !saving && closeModal()}
            aria-label="Close sticker importer"
            disabled={saving}
          >
            <X size={19} />
          </button>
        </div>

        {/* Source mode switch */}
        <div className="tg-import-tabs" role="tablist">
          {!DEMO_ONLY && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'telegram'}
              className={`tg-import-tab ${tab === 'telegram' ? 'active' : ''}`}
              onClick={() => {
                setTab('telegram');
                setError(null);
              }}
              disabled={busy || saving}
            >
              <Link2 size={14} /> Telegram Pack Link
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'files'}
            className={`tg-import-tab ${tab === 'files' ? 'active' : ''}`}
            onClick={() => {
              setTab('files');
              setError(null);
            }}
            disabled={busy || saving}
          >
            <FolderUp size={14} /> Local Images (.webp / .png)
          </button>
        </div>

        <div className="modal-body tg-import-body">
          {tab === 'telegram' ? (
            <>
              <div className="form-field">
                <label htmlFor="tg-pack-link-input">Telegram Sticker Link or Pack Name</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    id="tg-pack-link-input"
                    type="text"
                    value={linkInput}
                    onChange={(e) => setLinkInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !busy && !saving) {
                        e.preventDefault();
                        void handleFetchTelegramPack();
                      }
                    }}
                    placeholder="https://t.me/addstickers/Animals"
                    disabled={busy || saving}
                  />
                  <button
                    type="button"
                    className="pill-action-btn primary"
                    style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                    onClick={() => void handleFetchTelegramPack()}
                    disabled={busy || saving || !linkInput.trim()}
                  >
                    {busy ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
                    {busy ? 'Fetching…' : 'Fetch'}
                  </button>
                </div>
                {parsedShortName && (
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                    Detected pack: <code>{parsedShortName}</code>
                  </div>
                )}
              </div>

              {/* Bot token management */}
              {!showTokenEditor && botToken ? (
                <div className="tg-token-pill">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <KeyRound size={13} color="var(--success)" />
                    Telegram Bot Token saved locally (direct browser API — zero proxy)
                  </span>
                  <button
                    type="button"
                    className="sticker-section-link"
                    onClick={() => setShowTokenEditor(true)}
                    disabled={busy || saving}
                  >
                    Change
                  </button>
                </div>
              ) : (
                <div className="tg-token-box">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <label
                      htmlFor="tg-bot-token-input"
                      style={{
                        fontSize: 12.5,
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <KeyRound size={13} color="var(--accent)" />
                      One-time Telegram Bot Token
                    </label>
                    {botToken && (
                      <button
                        type="button"
                        className="sticker-section-link"
                        onClick={() => setShowTokenEditor(false)}
                      >
                        Hide
                      </button>
                    )}
                  </div>
                  <input
                    id="tg-bot-token-input"
                    type="password"
                    value={botToken}
                    onChange={(e) => {
                      setBotToken(e.target.value);
                      saveTelegramBotToken(e.target.value);
                    }}
                    placeholder="123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxx"
                    disabled={busy || saving}
                  />
                  <div className="tg-token-help">
                    Telegram requires a free Bot API token to read sticker sets. Message{' '}
                    <strong>@BotFather</strong> → send <code>/newbot</code> → paste the token here.
                    Stored only on your device; calls go straight to <code>api.telegram.org</code>.
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/webp,image/png,image/gif,image/svg+xml,image/jpeg,video/webm,video/mp4,.webm,.mp4,.tgs"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  if (e.target.files) void handleLocalFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <div
                className={`tg-dropzone ${fileDragOver ? 'dragover' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setFileDragOver(true);
                }}
                onDragLeave={() => setFileDragOver(false)}
                onDrop={handleDropFiles}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                }}
              >
                <FolderUp size={24} color="var(--accent)" />
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                  Drop sticker files here or click to browse
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Supports .webp, .webm, .tgs, .gif, .png, .svg, .jpg — no Telegram token required
                </div>
              </div>
            </>
          )}

          {/* Error banner */}
          {error && (
            <div className="auth-error-banner">
              <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{error}</span>
            </div>
          )}

          {/* Progress bar */}
          {(busy || saving) && progressText && (
            <div className="tg-progress-wrap">
              <div className="tg-progress-label">
                <span>{progressText}</span>
                <span>{progressPct}%</span>
              </div>
              <div className="tg-progress-track">
                <div className="tg-progress-fill" style={{ width: `${progressPct}%` }} />
              </div>
            </div>
          )}

          {/* Fetched / staged preview grid */}
          {items.length > 0 && (
            <div className="tg-preview-section">
              <div className="form-field">
                <label htmlFor="tg-pack-title-input">Pack Name</label>
                <input
                  id="tg-pack-title-input"
                  type="text"
                  value={packTitle}
                  onChange={(e) => setPackTitle(e.target.value)}
                  placeholder="My Sticker Pack"
                  disabled={saving}
                />
              </div>

              <div className="tg-preview-toolbar">
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  <strong>{selectedItems.length}</strong> / {items.length} selected
                  {animatedCount > 0 && <> · {animatedCount} animated</>}
                  {animatedFallbackCount > 0 && (
                    <> · {animatedFallbackCount} static fallback</>
                  )}
                  {skippedCount > 0 && <> · {skippedCount} skipped</>}
                </span>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button
                    type="button"
                    className="sticker-section-link"
                    onClick={() => setAllSelected(true)}
                    disabled={saving}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    className="sticker-section-link"
                    onClick={() => setAllSelected(false)}
                    disabled={saving}
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="tg-preview-grid">
                {items.map((it) => (
                  <div
                    key={it.id}
                    className={`tg-preview-cell ${it.selected ? 'selected' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => !saving && toggleItem(it.id)}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && !saving) {
                        e.preventDefault();
                        toggleItem(it.id);
                      }
                    }}
                    title={`${it.body}${it.fellBackToStatic ? ' (static fallback)' : it.wasAnimated ? ' (animated)' : ''}`}
                  >
                    {isVideoStickerMime(it.mimeType, it.previewUrl) ? (
                      <video
                        src={it.previewUrl}
                        autoPlay
                        loop
                        muted
                        playsInline
                        disablePictureInPicture
                        aria-label={it.body}
                      />
                    ) : isTgsStickerMime(it.mimeType, it.previewUrl) ? (
                      <Suspense fallback={<span aria-hidden="true">✨</span>}>
                        <LottieStickerPlayer src={it.previewUrl} alt={it.body} />
                      </Suspense>
                    ) : (
                      <img src={it.previewUrl} alt={it.body} />
                    )}
                    <button
                      type="button"
                      className={`tg-preview-emoji ${it.emoji ? '' : 'empty'}`}
                      disabled={saving}
                      title={
                        it.emoji
                          ? `Mapped to ${it.emoji} — click to edit trigger emoji`
                          : 'Assign a trigger emoji for suggestions'
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        const next = window.prompt(
                          `Trigger emoji(s) for "${it.body}" (leave empty to clear):`,
                          it.emoji ?? ''
                        );
                        if (next !== null) {
                          updateItemEmoji(it.id, next);
                        }
                      }}
                    >
                      {it.emoji || '+😀'}
                    </button>
                    <span className={`tg-preview-check ${it.selected ? 'on' : ''}`}>
                      {it.selected && <Check size={11} strokeWidth={3} />}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Storage destination note */}
          <div className="tg-sync-note">
            {adapterMode === 'live' ? (
              <>
                <Cloud size={15} color="var(--success)" style={{ flexShrink: 0 }} />
                <span>
                  Syncs via your private Matrix MSC2545 pack room (<code>m.room.image_pack</code> +{' '}
                  <code>m.image_pack.rooms</code>) — available on all your devices and in Cinny /
                  FluffyChat / Nheko.
                </span>
              </>
            ) : (
              <>
                <HardDrive size={15} color="var(--accent)" style={{ flexShrink: 0 }} />
                <span>
                  Demo Mode saves imported packs locally in IndexedDB so they persist across
                  reloads.
                  {!DEMO_ONLY && ' Sign into a Matrix homeserver to sync them across devices.'}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <button
            type="button"
            className="pill-action-btn"
            onClick={() => closeModal()}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className="pill-action-btn primary"
            onClick={() => void handleSavePack()}
            disabled={selectedItems.length === 0 || busy || saving}
          >
            {saving ? (
              <>
                <Loader2 size={15} className="spin" />
                {adapterMode === 'live' ? 'Syncing…' : 'Saving…'}
              </>
            ) : adapterMode === 'live' ? (
              <>
                <Cloud size={15} /> Import & Sync ({selectedItems.length})
              </>
            ) : (
              <>
                <HardDrive size={15} /> Save Pack ({selectedItems.length})
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
