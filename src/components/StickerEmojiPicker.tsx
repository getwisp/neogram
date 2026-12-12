import { useMemo, useState } from 'react';
import { Check, Clock, Download, Film, Plus, Search, Smile, Sticker as StickerIcon, X } from 'lucide-react';
import { DEMO_ONLY } from '../config/hosting';
import { useChatStore } from '../store/useChatStore';
import type { MatrixImagePack, MatrixImagePackItem, RoomId } from '../types/matrix';
import { packKey } from '../services/stickerPacks';
import {
  findStickersForEmoji,
  resolveEmojiTrigger,
  USER_ACCOUNT_PACK_ROOM_ID,
  type StickerSuggestMode,
} from '../utils/emojiStickers';
import {
  applySkinTone,
  EMOJI_CATEGORIES,
  getEmojisByCategory,
  searchEmojis,
  SKIN_TONE_OPTIONS,
  useEmojiCatalogReady,
  type EmojiEntry,
} from '../utils/emojiCatalog';
import { GifTabPanel } from './GifTabPanel';
import { MatrixStickerImage } from './MatrixStickerImage';

interface StickerEmojiPickerProps {
  activeRoomId: RoomId;
  initialTab?: 'emoji' | 'gifs' | 'stickers';
  composerText?: string;
  onPickEmoji: (emoji: string) => void;
  onSentSticker: (clearComposer?: boolean) => void;
}

export function StickerEmojiPicker({
  activeRoomId,
  initialTab = 'emoji',
  composerText = '',
  onPickEmoji,
  onSentSticker,
}: StickerEmojiPickerProps) {
  const imagePacks = useChatStore((s) => s.imagePacks);
  const enabledPackRooms = useChatStore((s) => s.enabledPackRooms);
  const recentStickers = useChatStore((s) => s.recentStickers);
  const recentEmojis = useChatStore((s) => s.recentEmojis);
  const emojiSkinTone = useChatStore((s) => s.emojiSkinTone);
  const stickerSuggestMode = useChatStore((s) => s.stickerSuggestMode);
  const sendSticker = useChatStore((s) => s.sendSticker);
  const toggleImagePackEnabled = useChatStore((s) => s.toggleImagePackEnabled);
  const setInspectingPack = useChatStore((s) => s.setInspectingPack);
  const openTelegramImport = useChatStore((s) => s.openTelegramImport);
  const setStickerSuggestMode = useChatStore((s) => s.setStickerSuggestMode);
  const setEmojiSkinTone = useChatStore((s) => s.setEmojiSkinTone);

  const [tab, setTab] = useState<'emoji' | 'gifs' | 'stickers'>(initialTab);
  const [search, setSearch] = useState('');
  const [emojiSearch, setEmojiSearch] = useState('');
  const [selectedEmojiCategory, setSelectedEmojiCategory] = useState<number>(0);
  const [skinMenuOpen, setSkinMenuOpen] = useState(false);
  const [hoveredEmoji, setHoveredEmoji] = useState<{ glyph: string; shortcode: string; label: string } | null>(null);
  const [selectedSection, setSelectedSection] = useState<string>('all'); // 'all' | 'recent' | 'directory' | packKey
  const emojiCatalogReady = useEmojiCatalogReady(true);

  const isPackGloballyEnabled = (pack: MatrixImagePack) =>
    pack.roomId === USER_ACCOUNT_PACK_ROOM_ID ||
    Boolean(enabledPackRooms.rooms[pack.roomId]?.[pack.stateKey]);

  // MSC2545 pack priority order: (1) account data `m.image_pack.rooms`, (2) current room's `m.room.image_pack`
  const availablePacks = useMemo(() => {
    const globalPacks = imagePacks.filter((p) => isPackGloballyEnabled(p));
    const roomLocalPacks = imagePacks.filter(
      (p) => p.roomId === activeRoomId && !isPackGloballyEnabled(p)
    );
    return [...globalPacks, ...roomLocalPacks];
  }, [imagePacks, enabledPackRooms, activeRoomId]);

  const query = search.trim().toLowerCase();

  const searchMatches = useMemo(() => {
    if (!query) return [];
    const results: { pack: MatrixImagePack; item: MatrixImagePackItem }[] = [];
    const seen = new Set<string>();

    // Support emoji search (including skin-tone / variation-selector normalization & related emojis)
    const emojiQuery = resolveEmojiTrigger(search);
    if (emojiQuery) {
      const emojiHits = findStickersForEmoji({
        normalizedEmoji: emojiQuery.normalizedEmoji,
        imagePacks,
        enabledPackRooms,
        activeRoomId,
        recentStickers,
        mode: 'all',
        limit: 40,
      });
      for (const hit of emojiHits) {
        const k = `${hit.pack.roomId}:${hit.pack.stateKey}:${hit.item.shortcode}`;
        if (!seen.has(k)) {
          seen.add(k);
          results.push({ pack: hit.pack, item: hit.item });
        }
      }
    }

    for (const pack of imagePacks) {
      for (const item of Object.values(pack.images)) {
        const k = `${pack.roomId}:${pack.stateKey}:${item.shortcode}`;
        if (seen.has(k)) continue;
        const hay = [
          item.shortcode,
          item.body ?? '',
          pack.pack.display_name,
          ...(item.keywords ?? []),
        ]
          .join(' ')
          .toLowerCase();
        if (hay.includes(query)) {
          seen.add(k);
          results.push({ pack, item });
        }
      }
    }
    return results;
  }, [query, search, imagePacks, enabledPackRooms, activeRoomId, recentStickers, emojiCatalogReady]);

  const emojiQueryTrimmed = emojiSearch.trim();
  const emojiSearchResults = useMemo(() => {
    if (!emojiQueryTrimmed || !emojiCatalogReady) return [];
    return searchEmojis(emojiQueryTrimmed, { recentEmojis, limit: 80 });
  }, [emojiQueryTrimmed, recentEmojis, emojiCatalogReady]);

  const customInlineEmotes = useMemo(() => {
    const out: { key: string; shortcode: string; packName: string; item: MatrixImagePackItem }[] = [];
    const seen = new Set<string>();
    const q = emojiQueryTrimmed.toLowerCase();
    for (const pack of availablePacks) {
      for (const item of Object.values(pack.images)) {
        const clean = item.shortcode.replace(/^:|:$/g, '').trim();
        if (!clean || clean.length < 2 || !/^[a-zA-Z0-9_+-]+$/.test(clean)) continue;
        const lower = clean.toLowerCase();
        if (seen.has(lower)) continue;
        if (q) {
          const hay = [clean, item.body ?? '', pack.pack.display_name, ...(item.keywords ?? [])]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) continue;
        }
        seen.add(lower);
        out.push({
          key: `${packKey(pack.roomId, pack.stateKey)}:${clean}`,
          shortcode: clean,
          packName: pack.pack.display_name,
          item,
        });
        if (out.length >= 24) return out;
      }
    }
    return out;
  }, [availablePacks, emojiQueryTrimmed]);

  const activeCategoryMeta =
    EMOJI_CATEGORIES.find((c) => c.id === selectedEmojiCategory) ?? EMOJI_CATEGORIES[0];
  const activeCategoryEmojis = useMemo(
    () =>
      !emojiCatalogReady || selectedEmojiCategory === -1
        ? []
        : getEmojisByCategory(selectedEmojiCategory),
    [selectedEmojiCategory, emojiCatalogReady]
  );

  const composerEmojiTrigger = useMemo(
    () => resolveEmojiTrigger(composerText),
    [composerText, emojiCatalogReady]
  );
  const inlineEmojiSuggestions = useMemo(() => {
    if (!composerEmojiTrigger || stickerSuggestMode === 'none') return [];
    return findStickersForEmoji({
      normalizedEmoji: composerEmojiTrigger.normalizedEmoji,
      imagePacks,
      enabledPackRooms,
      activeRoomId,
      recentStickers,
      mode: stickerSuggestMode,
      limit: 12,
    });
  }, [
    composerEmojiTrigger,
    stickerSuggestMode,
    imagePacks,
    enabledPackRooms,
    activeRoomId,
    recentStickers,
  ]);

  const handleSendPackItem = async (
    pack: MatrixImagePack,
    item: MatrixImagePackItem,
    clearComposer = false
  ) => {
    await sendSticker({
      body: item.body ?? item.shortcode,
      url: item.url,
      mxcUrl: item.mxcUrl,
      info: item.info,
      packRoomId: pack.roomId,
      packStateKey: pack.stateKey,
      shortcode: item.shortcode,
    });
    onSentSticker(clearComposer);
  };

  const activeToneOption =
    SKIN_TONE_OPTIONS.find((t) => t.tone === emojiSkinTone) ?? SKIN_TONE_OPTIONS[0];

  const renderEmojiButton = (entry: EmojiEntry, matchedShortcode?: string) => {
    const glyph = applySkinTone(entry, emojiSkinTone);
    const sc = matchedShortcode ?? entry.shortcode;
    return (
      <button
        key={entry.hexcode}
        type="button"
        className="emoji-btn"
        title={`:${sc}: — ${entry.label}`}
        onMouseEnter={() => setHoveredEmoji({ glyph, shortcode: sc, label: entry.label })}
        onFocus={() => setHoveredEmoji({ glyph, shortcode: sc, label: entry.label })}
        onClick={() => onPickEmoji(glyph)}
      >
        {glyph}
      </button>
    );
  };

  return (
    <div
      className="popover-card sticker-picker-popover"
      role="dialog"
      aria-label="Emoji and Sticker Picker"
    >
      {/* Top Telegram-style segmented tab bar */}
      <div className="picker-top-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'emoji'}
          className={`picker-top-tab ${tab === 'emoji' ? 'active' : ''}`}
          onClick={() => setTab('emoji')}
        >
          <Smile size={16} /> Emoji
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'gifs'}
          className={`picker-top-tab ${tab === 'gifs' ? 'active' : ''}`}
          onClick={() => setTab('gifs')}
        >
          <Film size={16} /> GIFs
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'stickers'}
          className={`picker-top-tab ${tab === 'stickers' ? 'active' : ''}`}
          onClick={() => setTab('stickers')}
        >
          <StickerIcon size={16} /> Stickers
        </button>
      </div>

      {tab === 'gifs' ? (
        <GifTabPanel onSentGif={() => onSentSticker(false)} />
      ) : tab === 'emoji' ? (
        <>
          {/* Emoji search bar + skin tone picker */}
          <div className="emoji-search-row">
            <div className="search-pill" style={{ height: 32, padding: '0 10px', flex: 1 }}>
              <Search size={14} className="search-pill-icon" />
              <input
                id="emoji-search-input"
                name="emoji-search-input"
                type="text"
                value={emojiSearch}
                onChange={(e) => setEmojiSearch(e.target.value)}
                placeholder="Search emojis (e.g. horse, joy, fire)…"
                aria-label="Search emojis"
              />
              {emojiSearch && (
                <button
                  type="button"
                  className="search-clear-btn"
                  onClick={() => setEmojiSearch('')}
                  aria-label="Clear emoji search"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="skin-tone-anchor">
              <button
                type="button"
                className={`skin-tone-trigger ${skinMenuOpen ? 'active' : ''}`}
                onClick={() => setSkinMenuOpen((v) => !v)}
                title={`Skin tone: ${activeToneOption.label}`}
                aria-label={`Select emoji skin tone (${activeToneOption.label})`}
              >
                {activeToneOption.sample}
              </button>
              {skinMenuOpen && (
                <div className="skin-tone-popover" role="menu" aria-label="Emoji skin tone">
                  {SKIN_TONE_OPTIONS.map((opt) => (
                    <button
                      key={opt.tone}
                      type="button"
                      className={`skin-tone-opt ${opt.tone === emojiSkinTone ? 'active' : ''}`}
                      onClick={() => {
                        setEmojiSkinTone(opt.tone);
                        setSkinMenuOpen(false);
                      }}
                      title={opt.label}
                      aria-label={opt.label}
                    >
                      {opt.sample}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Emoji Category Rail */}
          {!emojiQueryTrimmed && (
            <div className="sticker-pack-rail emoji-cat-rail" role="tablist" aria-label="Emoji categories">
              {recentEmojis.length > 0 && (
                <button
                  type="button"
                  className={`sticker-rail-btn ${selectedEmojiCategory === -1 ? 'active' : ''}`}
                  onClick={() => setSelectedEmojiCategory(-1)}
                  title="Recently Used"
                  aria-label="Recently used emojis"
                >
                  <Clock size={16} />
                </button>
              )}
              {EMOJI_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`sticker-rail-btn emoji-cat-btn ${
                    selectedEmojiCategory === cat.id ? 'active' : ''
                  }`}
                  onClick={() => setSelectedEmojiCategory(cat.id)}
                  title={cat.label}
                  aria-label={cat.label}
                >
                  <span>{cat.icon}</span>
                </button>
              ))}
            </div>
          )}

          {/* Emoji scrollable body */}
          <div className="picker-body" style={{ padding: '8px 10px' }}>
            {inlineEmojiSuggestions.length > 0 && composerEmojiTrigger && (
              <div className="picker-emoji-suggest">
                <div className="picker-emoji-suggest-label">
                  <span>Stickers for {composerEmojiTrigger.displayEmoji}</span>
                  <span>{inlineEmojiSuggestions.length}</span>
                </div>
                <div className="picker-emoji-suggest-row">
                  {inlineEmojiSuggestions.map(({ pack, item }) => (
                    <button
                      key={`em-sug-${packKey(pack.roomId, pack.stateKey)}-${item.shortcode}`}
                      type="button"
                      className="picker-emoji-suggest-item"
                      title={`${item.body ?? item.shortcode} · ${pack.pack.display_name}`}
                      onClick={() => void handleSendPackItem(pack, item, true)}
                    >
                      <MatrixStickerImage
                        url={item.url}
                        mxcUrl={item.mxcUrl}
                        mimeType={item.info.mimetype}
                        alt={item.body ?? item.shortcode}
                        size={128}
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {emojiQueryTrimmed ? (
              !emojiCatalogReady && customInlineEmotes.length === 0 ? (
                <div className="picker-empty">Loading emojis…</div>
              ) : emojiSearchResults.length === 0 && customInlineEmotes.length === 0 ? (
                <div className="picker-empty">No emojis matching &ldquo;{emojiSearch}&rdquo;</div>
              ) : (
                <>
                  {customInlineEmotes.length > 0 && (
                    <div className="sticker-section">
                      <div className="sticker-section-header">
                        <span>Custom Emoji ({customInlineEmotes.length})</span>
                      </div>
                      <div className="emoji-grid">
                        {customInlineEmotes.map((ce) => (
                          <button
                            key={ce.key}
                            type="button"
                            className="emoji-btn custom-emote-btn"
                            title={`:${ce.shortcode}: — ${ce.packName}`}
                            onMouseEnter={() =>
                              setHoveredEmoji({
                                glyph: '✨',
                                shortcode: ce.shortcode,
                                label: ce.packName,
                              })
                            }
                            onClick={() => onPickEmoji(`:${ce.shortcode}: `)}
                          >
                            <MatrixStickerImage
                              url={ce.item.url}
                              mxcUrl={ce.item.mxcUrl}
                              mimeType={ce.item.info.mimetype}
                              alt={`:${ce.shortcode}:`}
                              size={48}
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {emojiSearchResults.length > 0 && (
                    <div className="sticker-section">
                      <div className="sticker-section-header">
                        <span>Matches ({emojiSearchResults.length})</span>
                      </div>
                      <div className="emoji-grid">
                        {emojiSearchResults.map((res) =>
                          renderEmojiButton(res.entry, res.matchedShortcode)
                        )}
                      </div>
                    </div>
                  )}
                </>
              )
            ) : selectedEmojiCategory === -1 ? (
              <div className="sticker-section">
                <div className="sticker-section-header">
                  <span>Recently Used</span>
                </div>
                <div className="emoji-grid">
                  {recentEmojis.map((emoji) => (
                    <button
                      key={`rec-em-${emoji}`}
                      type="button"
                      className="emoji-btn"
                      onMouseEnter={() =>
                        setHoveredEmoji({ glyph: emoji, shortcode: 'recent', label: 'recently used' })
                      }
                      onClick={() => onPickEmoji(emoji)}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {selectedEmojiCategory === 0 && recentEmojis.length > 0 && (
                  <div className="sticker-section">
                    <div className="sticker-section-header">
                      <span>Recently Used</span>
                    </div>
                    <div className="emoji-grid">
                      {recentEmojis.slice(0, 16).map((emoji) => (
                        <button
                          key={`top-rec-${emoji}`}
                          type="button"
                          className="emoji-btn"
                          onMouseEnter={() =>
                            setHoveredEmoji({
                              glyph: emoji,
                              shortcode: 'recent',
                              label: 'recently used',
                            })
                          }
                          onClick={() => onPickEmoji(emoji)}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {selectedEmojiCategory === 0 && customInlineEmotes.length > 0 && (
                  <div className="sticker-section">
                    <div className="sticker-section-header">
                      <span>Custom Emoji</span>
                      <span style={{ opacity: 0.65, fontSize: 11 }}>{customInlineEmotes.length}</span>
                    </div>
                    <div className="emoji-grid">
                      {customInlineEmotes.slice(0, 16).map((ce) => (
                        <button
                          key={`top-ce-${ce.key}`}
                          type="button"
                          className="emoji-btn custom-emote-btn"
                          title={`:${ce.shortcode}: — ${ce.packName}`}
                          onMouseEnter={() =>
                            setHoveredEmoji({
                              glyph: '✨',
                              shortcode: ce.shortcode,
                              label: ce.packName,
                            })
                          }
                          onClick={() => onPickEmoji(`:${ce.shortcode}: `)}
                        >
                          <MatrixStickerImage
                            url={ce.item.url}
                            mxcUrl={ce.item.mxcUrl}
                            mimeType={ce.item.info.mimetype}
                            alt={`:${ce.shortcode}:`}
                            size={48}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="sticker-section">
                  <div className="sticker-section-header">
                    <span>{activeCategoryMeta.label}</span>
                    {emojiCatalogReady && (
                      <span style={{ opacity: 0.65, fontSize: 11 }}>{activeCategoryEmojis.length}</span>
                    )}
                  </div>
                  {!emojiCatalogReady ? (
                    <div className="picker-empty">Loading emojis…</div>
                  ) : (
                    <div className="emoji-grid">
                      {activeCategoryEmojis.map((entry) => renderEmojiButton(entry))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Bottom hover preview bar showing `:shortcode:` and CLDR name */}
          <div className="emoji-picker-footer">
            {hoveredEmoji ? (
              <>
                <span className="emoji-footer-glyph">{hoveredEmoji.glyph}</span>
                <span className="emoji-footer-code">:{hoveredEmoji.shortcode}:</span>
                <span className="emoji-footer-label">{hoveredEmoji.label}</span>
              </>
            ) : (
              <span className="emoji-footer-tip">
                Tip: Type <code>:horse</code> in the message box for instant autocomplete
              </span>
            )}
          </div>
        </>
      ) : (
        <>
          {/* Sticker search bar */}
          <div style={{ padding: '8px 10px 6px' }}>
            <div className="search-pill" style={{ height: 32, padding: '0 10px' }}>
              <Search size={14} className="search-pill-icon" />
              <input
                id="sticker-search-input"
                name="sticker-search-input"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search stickers (e.g. ship, vim, cat)…"
                aria-label="Search stickers"
              />
              {search && (
                <button
                  type="button"
                  className="search-clear-btn"
                  onClick={() => setSearch('')}
                  aria-label="Clear sticker search"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          {/* Pack icon strip */}
          {!query && (
            <div className="sticker-pack-rail" role="tablist" aria-label="Sticker packs">
              <button
                type="button"
                className={`sticker-rail-btn ${selectedSection === 'all' ? 'active' : ''}`}
                onClick={() => setSelectedSection('all')}
                title="All enabled packs"
                aria-label="All enabled packs"
              >
                <StickerIcon size={17} />
              </button>

              {recentStickers.length > 0 && (
                <button
                  type="button"
                  className={`sticker-rail-btn ${selectedSection === 'recent' ? 'active' : ''}`}
                  onClick={() => setSelectedSection('recent')}
                  title="Recently used"
                  aria-label="Recently used stickers"
                >
                  <Clock size={17} />
                </button>
              )}

              {availablePacks.map((pack) => {
                const key = packKey(pack.roomId, pack.stateKey);
                const firstItem = Object.values(pack.images)[0];
                const avatarUrl = pack.pack.avatar_url ?? firstItem?.url;
                const avatarMxc = pack.pack.avatarMxcUrl ?? firstItem?.mxcUrl;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`sticker-rail-btn ${selectedSection === key ? 'active' : ''}`}
                    onClick={() => setSelectedSection(key)}
                    title={pack.pack.display_name}
                    aria-label={pack.pack.display_name}
                  >
                    {avatarUrl || avatarMxc ? (
                      <MatrixStickerImage
                        url={avatarUrl}
                        mxcUrl={avatarMxc}
                        alt={pack.pack.display_name}
                        size={96}
                      />
                    ) : (
                      <span>🎨</span>
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                className="sticker-rail-btn"
                onClick={() => {
                  onSentSticker();
                  openTelegramImport('');
                }}
                title={DEMO_ONLY ? 'Import Sticker Pack' : 'Import Telegram Sticker Pack'}
                aria-label={DEMO_ONLY ? 'Import Sticker Pack' : 'Import Telegram Sticker Pack'}
                style={{ marginLeft: 'auto' }}
              >
                <Download size={16} />
              </button>

              <button
                type="button"
                className={`sticker-rail-btn ${selectedSection === 'directory' ? 'active' : ''}`}
                onClick={() => setSelectedSection('directory')}
                title="Manage & Add Matrix Image Packs (MSC2545)"
                aria-label="Browse sticker pack directory"
              >
                <Plus size={17} />
              </button>
            </div>
          )}

          {/* Picker scrollable body */}
          <div className="picker-body">
            {query ? (
              searchMatches.length === 0 ? (
                <div className="picker-empty">No stickers matching &ldquo;{search}&rdquo;</div>
              ) : (
                <div className="sticker-grid">
                  {searchMatches.map(({ pack, item }) => (
                    <button
                      key={`${packKey(pack.roomId, pack.stateKey)}-${item.shortcode}`}
                      type="button"
                      className="sticker-cell"
                      onClick={() => void handleSendPackItem(pack, item)}
                      title={`${item.body ?? item.shortcode} (:${item.shortcode}:)`}
                    >
                      <MatrixStickerImage
                        url={item.url}
                        mxcUrl={item.mxcUrl}
                        mimeType={item.info.mimetype}
                        alt={item.body ?? item.shortcode}
                      />
                    </button>
                  ))}
                </div>
              )
            ) : selectedSection === 'directory' ? (
              <div className="pack-directory-list">
                <button
                  type="button"
                  className="tg-import-cta-btn"
                  onClick={() => {
                    onSentSticker();
                    openTelegramImport('');
                  }}
                >
                  <Download size={16} />
                  <div style={{ textAlign: 'left', minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                      {DEMO_ONLY ? 'Import Local Images' : 'Import from Telegram Link'}
                    </div>
                    <div style={{ fontSize: 11.5, opacity: 0.82 }}>
                      {DEMO_ONLY
                        ? 'Drop local .webp / .png files to make a pack'
                        : 'Paste t.me/addstickers/… or drop local .webp/.png files'}
                    </div>
                  </div>
                </button>
                <div className="suggest-mode-box">
                  <span className="suggest-mode-title">Suggest Stickers by Emoji</span>
                  <div className="suggest-mode-pills" role="radiogroup" aria-label="Suggest stickers by emoji">
                    {(
                      [
                        { id: 'all', label: 'All Packs' },
                        { id: 'installed', label: 'My Packs' },
                        { id: 'none', label: 'Off' },
                      ] as { id: StickerSuggestMode; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={stickerSuggestMode === opt.id}
                        className={`suggest-mode-pill ${stickerSuggestMode === opt.id ? 'active' : ''}`}
                        onClick={() => setStickerSuggestMode(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="pack-directory-note">
                  Matrix v1.19 Image Packs (<code>m.room.image_pack</code> →{' '}
                  <code>m.image_pack.rooms</code>)
                </div>
                {imagePacks.map((pack) => {
                  const key = packKey(pack.roomId, pack.stateKey);
                  const enabled = isPackGloballyEnabled(pack);
                  const count = Object.keys(pack.images).length;
                  const previews = Object.values(pack.images).slice(0, 3);
                  return (
                    <div key={key} className="pack-dir-row">
                      <button
                        type="button"
                        className="pack-dir-info"
                        onClick={() =>
                          setInspectingPack({ roomId: pack.roomId, stateKey: pack.stateKey })
                        }
                      >
                        <div className="pack-dir-thumbs">
                          {previews.map((img) => (
                            <MatrixStickerImage
                              key={img.shortcode}
                              url={img.url}
                              mxcUrl={img.mxcUrl}
                              mimeType={img.info.mimetype}
                              alt={img.body ?? img.shortcode}
                              size={96}
                            />
                          ))}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="pack-dir-title">{pack.pack.display_name}</div>
                          <div className="pack-dir-sub">
                            {count} stickers · {pack.eventType}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        className={`pill-action-btn ${enabled ? '' : 'primary'}`}
                        style={{ padding: '5px 11px', fontSize: 12 }}
                        onClick={() => void toggleImagePackEnabled(pack.roomId, pack.stateKey)}
                      >
                        {enabled ? (
                          <>
                            <Check size={13} /> Added
                          </>
                        ) : (
                          <>
                            <Plus size={13} /> Add
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : selectedSection === 'recent' ? (
              <div className="sticker-section">
                <div className="sticker-section-header">
                  <span>Recently Used</span>
                </div>
                <div className="sticker-grid">
                  {recentStickers.map((st, idx) => (
                    <button
                      key={`${st.shortcode ?? st.body}-${idx}`}
                      type="button"
                      className="sticker-cell"
                      onClick={() => {
                        void sendSticker(st);
                        onSentSticker();
                      }}
                      title={st.body}
                    >
                      <MatrixStickerImage
                        url={st.url}
                        mxcUrl={st.mxcUrl}
                        mimeType={st.info.mimetype}
                        alt={st.body}
                      />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {selectedSection === 'all' && recentStickers.length > 0 && (
                  <div className="sticker-section">
                    <div className="sticker-section-header">
                      <span>Recently Used</span>
                    </div>
                    <div className="sticker-grid">
                      {recentStickers.slice(0, 4).map((st, idx) => (
                        <button
                          key={`rec-${st.shortcode ?? st.body}-${idx}`}
                          type="button"
                          className="sticker-cell"
                          onClick={() => {
                            void sendSticker(st);
                            onSentSticker();
                          }}
                          title={st.body}
                        >
                          <MatrixStickerImage
                            url={st.url}
                            mxcUrl={st.mxcUrl}
                            mimeType={st.info.mimetype}
                            alt={st.body}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {availablePacks
                  .filter(
                    (p) =>
                      selectedSection === 'all' ||
                      packKey(p.roomId, p.stateKey) === selectedSection
                  )
                  .map((pack) => {
                    const key = packKey(pack.roomId, pack.stateKey);
                    const isRoomLocal = pack.roomId === activeRoomId && !isPackGloballyEnabled(pack);
                    return (
                      <div key={key} className="sticker-section">
                        <div className="sticker-section-header">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span>{pack.pack.display_name}</span>
                            {isRoomLocal && <span className="pack-room-badge">This Room</span>}
                          </span>
                          <button
                            type="button"
                            className="sticker-section-link"
                            onClick={() =>
                              setInspectingPack({ roomId: pack.roomId, stateKey: pack.stateKey })
                            }
                          >
                            Info
                          </button>
                        </div>
                        <div className="sticker-grid">
                          {Object.values(pack.images).map((item) => (
                            <button
                              key={item.shortcode}
                              type="button"
                              className="sticker-cell"
                              onClick={() => void handleSendPackItem(pack, item)}
                              title={`${item.body ?? item.shortcode} (:${item.shortcode}:)`}
                            >
                              <MatrixStickerImage
                                url={item.url}
                                mxcUrl={item.mxcUrl}
                                mimeType={item.info.mimetype}
                                alt={item.body ?? item.shortcode}
                              />
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
