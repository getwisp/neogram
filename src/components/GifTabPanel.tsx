import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Film,
  Loader2,
  Plus,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import { DEMO_ONLY } from '../config/hosting';
import { useChatStore } from '../store/useChatStore';
import { useMatrixMedia } from '../hooks/useMatrixMedia';
import {
  loadGifApiConfig,
  saveGifApiConfig,
  searchRemoteGifs,
  type GifApiConfig,
  type GifSearchProvider,
  type RemoteGifResult,
  type SavedGifItem,
} from '../services/gifService';
import { readImageDimensions, readVideoMetadata } from '../services/matrixMedia';

interface GifTabPanelProps {
  onSentGif: () => void;
}

function SavedGifTile({
  item,
  sending,
  onSend,
  onRemove,
  onSave,
  isSaved,
}: {
  item: SavedGifItem;
  sending: boolean;
  onSend: () => void;
  onRemove?: () => void;
  onSave?: () => void;
  isSaved: boolean;
}) {
  const source = useMemo(() => {
    if (item.url && !item.mxcUrl && !item.encryptedFile) {
      return { previewUrl: item.url, mimeType: item.mimeType };
    }
    if (item.mxcUrl || item.encryptedFile) {
      return {
        mxcUrl: item.mxcUrl,
        encryptedFile: item.encryptedFile,
        mimeType: item.mimeType,
        thumbnail: false,
      };
    }
    return null;
  }, [item]);

  const { url: resolvedUrl } = useMatrixMedia(source);
  const src = resolvedUrl ?? item.url;

  return (
    <div className="gif-tile">
      <button
        type="button"
        className="gif-tile-btn"
        onClick={onSend}
        disabled={sending}
        title={item.title || 'Send GIF'}
      >
        {!src ? (
          <span className="gif-tile-placeholder">GIF</span>
        ) : item.isVideo ? (
          <video
            src={src}
            autoPlay
            loop
            muted
            playsInline
            disablePictureInPicture
            aria-label={item.title}
          />
        ) : (
          <img src={src} alt={item.title} loading="lazy" />
        )}
      </button>
      {onRemove ? (
        <button
          type="button"
          className="gif-tile-action"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          title="Remove from Saved GIFs"
          aria-label="Remove from Saved GIFs"
        >
          <X size={12} />
        </button>
      ) : onSave ? (
        <button
          type="button"
          className={`gif-tile-action ${isSaved ? 'saved' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onSave();
          }}
          title={isSaved ? 'Saved in GIFs' : 'Save to GIFs'}
          aria-label="Save to GIFs"
        >
          <Bookmark size={11} fill={isSaved ? 'currentColor' : 'none'} />
        </button>
      ) : null}
    </div>
  );
}

export function GifTabPanel({ onSentGif }: GifTabPanelProps) {
  const timelines = useChatStore((s) => s.timelines);
  const savedGifs = useChatStore((s) => s.savedGifs);
  const saveGif = useChatStore((s) => s.saveGif);
  const removeSavedGif = useChatStore((s) => s.removeSavedGif);
  const sendGif = useChatStore((s) => s.sendGif);
  const sendAttachment = useChatStore((s) => s.sendAttachment);
  const showToast = useChatStore((s) => s.showToast);

  const [query, setQuery] = useState('');
  const [apiConfig, setApiConfig] = useState<GifApiConfig>(() =>
    DEMO_ONLY ? { provider: 'giphy', apiKey: '' } : loadGifApiConfig()
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [remoteResults, setRemoteResults] = useState<RemoteGifResult[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const savedKeys = useMemo(() => {
    const s = new Set<string>();
    for (const g of savedGifs) {
      s.add(g.id);
      if (g.mxcUrl) s.add(g.mxcUrl);
      if (g.url) s.add(g.url);
    }
    return s;
  }, [savedGifs]);

  // Harvest GIFs already present across loaded chat timelines so the tab feels alive immediately
  const chatGifs = useMemo(() => {
    const out: SavedGifItem[] = [];
    const seen = new Set<string>();
    for (const list of Object.values(timelines)) {
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const ev = list[i];
        const m = ev.content.media;
        if (!m) continue;
        const isGif = Boolean(m.isGif || m.mimeType.toLowerCase() === 'image/gif');
        if (!isGif) continue;
        const key = m.mxcUrl || m.encryptedFile?.url || m.previewUrl;
        if (!key || seen.has(key) || savedKeys.has(key)) continue;
        seen.add(key);
        out.push({
          id: `ev_${ev.eventId}`,
          title: ev.content.body || m.name || 'GIF',
          url: m.previewUrl,
          mxcUrl: m.mxcUrl,
          encryptedFile: m.encryptedFile,
          mimeType: m.mimeType,
          width: m.width,
          height: m.height,
          isVideo: m.kind === 'video' || m.mimeType.startsWith('video/'),
          savedAt: ev.originServerTs,
        });
        if (out.length >= 24) return out;
      }
    }
    return out;
  }, [timelines, savedKeys]);

  const cleanQ = query.trim().toLowerCase();

  const filteredSaved = useMemo(() => {
    if (!cleanQ) return savedGifs;
    return savedGifs.filter((g) => g.title.toLowerCase().includes(cleanQ));
  }, [savedGifs, cleanQ]);

  const filteredChatGifs = useMemo(() => {
    if (!cleanQ) return chatGifs;
    return chatGifs.filter((g) => g.title.toLowerCase().includes(cleanQ));
  }, [chatGifs, cleanQ]);

  // Live Giphy / Tenor trending & search when an API key is configured
  useEffect(() => {
    const key = apiConfig.apiKey.trim();
    if (!key) {
      setRemoteResults([]);
      setRemoteError(null);
      setLoadingRemote(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoadingRemote(true);
      setRemoteError(null);
      void searchRemoteGifs({
        query,
        config: apiConfig,
        limit: 24,
        signal: controller.signal,
      })
        .then((res) => {
          setRemoteResults(res);
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setRemoteError(err instanceof Error ? err.message : 'GIF search failed');
        })
        .finally(() => {
          setLoadingRemote(false);
        });
    }, query.trim() ? 320 : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, apiConfig]);

  const handleUploadLocalGif = async (file: File) => {
    const isVideo = file.type.startsWith('video/') || /\.(mp4|webm)$/i.test(file.name);
    const mimeType = file.type || (isVideo ? 'video/mp4' : 'image/gif');
    setSendingId('local');
    try {
      const dims = isVideo
        ? await readVideoMetadata(file)
        : await readImageDimensions(file);
      await sendAttachment({
        file,
        filename: file.name,
        mimeType,
        kind: isVideo ? 'video' : 'image',
        isGif: true,
        width: dims?.width,
        height: dims?.height,
      });
      onSentGif();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send GIF');
    } finally {
      setSendingId(null);
    }
  };

  const handleSendSaved = async (item: SavedGifItem) => {
    if (sendingId) return;
    setSendingId(item.id);
    try {
      await sendGif(item);
      onSentGif();
    } finally {
      setSendingId(null);
    }
  };

  const handleSendRemote = async (r: RemoteGifResult) => {
    if (sendingId) return;
    setSendingId(r.id);
    try {
      await sendGif({
        id: r.id,
        title: r.title,
        url: r.sendUrl,
        mimeType: r.sendMimeType,
        width: r.width,
        height: r.height,
        isVideo: r.sendIsVideo,
        savedAt: Date.now(),
      });
      onSentGif();
    } finally {
      setSendingId(null);
    }
  };

  const updateProvider = (provider: GifSearchProvider) => {
    const next = { ...apiConfig, provider };
    setApiConfig(next);
    saveGifApiConfig(next);
  };

  const updateApiKey = (apiKey: string) => {
    const next = { ...apiConfig, apiKey };
    setApiConfig(next);
    saveGifApiConfig(next);
  };

  const hasApiKey = apiConfig.apiKey.trim().length > 0;

  return (
    <div className="gif-tab-wrap">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/gif,video/mp4,video/webm,.gif,.mp4,.webm"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUploadLocalGif(file);
          e.target.value = '';
        }}
      />

      {/* Search + Upload GIF + Provider Settings */}
      <div className="emoji-search-row">
        <div className="search-pill" style={{ height: 32, padding: '0 10px', flex: 1 }}>
          <Search size={14} className="search-pill-icon" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={hasApiKey ? `Search ${apiConfig.provider === 'giphy' ? 'Giphy' : 'Tenor'} & saved GIFs…` : 'Filter saved & chat GIFs…'}
            aria-label="Search GIFs"
          />
          {query && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => setQuery('')}
              aria-label="Clear GIF search"
            >
              <X size={13} />
            </button>
          )}
        </div>
        <button
          type="button"
          className="skin-tone-trigger"
          onClick={() => fileInputRef.current?.click()}
          title="Send a local .gif / .mp4 / .webm as GIF"
          aria-label="Upload local GIF"
          disabled={Boolean(sendingId)}
        >
          <Plus size={15} />
        </button>
        {!DEMO_ONLY && (
          <button
            type="button"
            className={`skin-tone-trigger ${settingsOpen ? 'active' : ''}`}
            onClick={() => setSettingsOpen((v) => !v)}
            title="Configure Giphy or Tenor GIF search API key"
            aria-label="GIF search settings"
          >
            <Settings2 size={15} />
          </button>
        )}
      </div>

      {/* Optional Giphy / Tenor API Key Drawer */}
      {settingsOpen && (
        <div className="gif-settings-card">
          <div className="gif-settings-row">
            <span className="gif-settings-label">GIF Search Provider</span>
            <div className="gif-provider-pills">
              <button
                type="button"
                className={`gif-provider-pill ${apiConfig.provider === 'giphy' ? 'active' : ''}`}
                onClick={() => updateProvider('giphy')}
              >
                Giphy
              </button>
              <button
                type="button"
                className={`gif-provider-pill ${apiConfig.provider === 'tenor' ? 'active' : ''}`}
                onClick={() => updateProvider('tenor')}
              >
                Tenor
              </button>
            </div>
          </div>
          <input
            type="password"
            className="gif-key-input"
            value={apiConfig.apiKey}
            onChange={(e) => updateApiKey(e.target.value)}
            placeholder={
              apiConfig.provider === 'giphy'
                ? 'Paste free Giphy API key (developers.giphy.com)'
                : 'Paste free Tenor v2 API key (Google Cloud)'
            }
          />
          <div className="gif-settings-hint">
            Stored only on this device. GIFs are downloaded and uploaded straight to your Matrix homeserver (encrypted in E2EE rooms).
          </div>
        </div>
      )}

      {sendingId && (
        <div className="gif-sending-banner">
          <Loader2 size={13} className="spin" /> Sending GIF…
        </div>
      )}

      <div className="picker-scroll-body gif-scroll-body">
        {remoteError && (
          <div className="gif-error-row">
            <AlertCircle size={14} />
            <span>{remoteError}</span>
          </div>
        )}

        {/* Saved GIFs */}
        {filteredSaved.length > 0 && (
          <div className="sticker-section">
            <div className="sticker-section-head">
              <span>Saved GIFs</span>
              <span className="sticker-section-count">{filteredSaved.length}</span>
            </div>
            <div className="gif-grid">
              {filteredSaved.map((g) => (
                <SavedGifTile
                  key={g.id}
                  item={g}
                  sending={Boolean(sendingId)}
                  isSaved
                  onSend={() => void handleSendSaved(g)}
                  onRemove={() => removeSavedGif(g.id)}
                />
              ))}
            </div>
          </div>
        )}

        {/* Live Remote Search / Trending */}
        {hasApiKey && (
          <div className="sticker-section">
            <div className="sticker-section-head">
              <span>
                {query.trim()
                  ? `Results on ${apiConfig.provider === 'giphy' ? 'Giphy' : 'Tenor'}`
                  : `Trending on ${apiConfig.provider === 'giphy' ? 'Giphy' : 'Tenor'}`}
              </span>
              {loadingRemote && <Loader2 size={12} className="spin" />}
            </div>
            {remoteResults.length > 0 ? (
              <div className="gif-grid">
                {remoteResults.map((r) => {
                  const isSaved = savedKeys.has(r.id) || savedKeys.has(r.sendUrl);
                  return (
                    <div key={r.id} className="gif-tile">
                      <button
                        type="button"
                        className="gif-tile-btn"
                        disabled={Boolean(sendingId)}
                        onClick={() => void handleSendRemote(r)}
                        title={r.title}
                      >
                        {r.previewIsVideo ? (
                          <video
                            src={r.previewUrl}
                            autoPlay
                            loop
                            muted
                            playsInline
                            disablePictureInPicture
                            aria-label={r.title}
                          />
                        ) : (
                          <img src={r.previewUrl} alt={r.title} loading="lazy" />
                        )}
                      </button>
                      <button
                        type="button"
                        className={`gif-tile-action ${isSaved ? 'saved' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isSaved) {
                            removeSavedGif(r.id);
                          } else {
                            saveGif({
                              id: r.id,
                              title: r.title,
                              url: r.sendUrl,
                              mimeType: r.sendMimeType,
                              width: r.width,
                              height: r.height,
                              isVideo: r.sendIsVideo,
                              savedAt: Date.now(),
                            });
                          }
                        }}
                        title={isSaved ? 'Remove from Saved GIFs' : 'Save to GIFs'}
                        aria-label={isSaved ? 'Remove from Saved GIFs' : 'Save to GIFs'}
                      >
                        <Bookmark size={11} fill={isSaved ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : !loadingRemote && !remoteError ? (
              <div className="picker-empty" style={{ padding: '14px 8px' }}>
                No GIFs found for &ldquo;{query}&rdquo;
              </div>
            ) : null}
          </div>
        )}

        {/* GIFs discovered from your chats */}
        {filteredChatGifs.length > 0 && (
          <div className="sticker-section">
            <div className="sticker-section-head">
              <span>From Your Chats</span>
              <span className="sticker-section-count">{filteredChatGifs.length}</span>
            </div>
            <div className="gif-grid">
              {filteredChatGifs.map((g) => (
                <SavedGifTile
                  key={g.id}
                  item={g}
                  sending={Boolean(sendingId)}
                  isSaved={false}
                  onSend={() => void handleSendSaved(g)}
                  onSave={() => saveGif(g)}
                />
              ))}
            </div>
          </div>
        )}

        {/* Empty state when no saved/chat GIFs and no API key yet */}
        {filteredSaved.length === 0 && filteredChatGifs.length === 0 && !hasApiKey && (
          <div className="gif-empty-box">
            <Film size={26} color="var(--accent)" />
            <div className="gif-empty-title">Your GIF Collection</div>
            <div className="gif-empty-desc">
              Right-click any GIF in a chat → <strong>Save to GIFs</strong>
              {DEMO_ONLY ? (
                <> or tap <strong>+</strong> to send a local GIF/MP4.</>
              ) : (
                <>
                  , tap <strong>+</strong> to send a local GIF/MP4, or add a free Giphy / Tenor key
                  for trending &amp; live search.
                </>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              {!DEMO_ONLY && (
                <button
                  type="button"
                  className="pill-action-btn primary"
                  style={{ fontSize: 12, padding: '5px 11px' }}
                  onClick={() => setSettingsOpen(true)}
                >
                  <Settings2 size={13} /> Connect Giphy / Tenor
                </button>
              )}
              <button
                type="button"
                className="pill-action-btn"
                style={{ fontSize: 12, padding: '5px 11px' }}
                onClick={() => fileInputRef.current?.click()}
              >
                <Plus size={13} /> Upload GIF
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
