import { Check, CheckCheck, Palette, RotateCcw, Sparkles, Sticker as StickerIcon, X } from 'lucide-react';
import { FONT_CATALOG, getThemeMeta, THEME_CATALOG, type ThemeMeta } from '../config/appearance';
import { useChatStore } from '../store/useChatStore';
import type { StickerSuggestMode } from '../utils/emojiStickers';

function ThemeCard({
  meta,
  active,
  onSelect,
}: {
  meta: ThemeMeta;
  active: boolean;
  onSelect: () => void;
}) {
  const [canvas, panel, accent, outBubble] = meta.swatches;

  return (
    <button
      type="button"
      className={`theme-card ${active ? 'active' : ''}`}
      onClick={onSelect}
      aria-pressed={active}
    >
      <div className="theme-card-preview" style={{ background: canvas }}>
        <span
          className="theme-card-bar"
          style={{ width: '62%', background: panel, alignSelf: 'flex-start' }}
        />
        <span
          className="theme-card-bar"
          style={{ width: '58%', background: outBubble, alignSelf: 'flex-end' }}
        />
      </div>
      <div className="theme-card-name">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: '50%',
              background: accent,
              flexShrink: 0,
            }}
          />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {meta.name.replace(/^Telegram /, '')}
          </span>
        </span>
        {active && <Check size={14} color="var(--accent)" strokeWidth={2.8} />}
      </div>
    </button>
  );
}

export function AppearanceModal() {
  const open = useChatStore((s) => s.appearanceOpen);
  const setOpen = useChatStore((s) => s.setAppearanceOpen);
  const theme = useChatStore((s) => s.theme);
  const fontFamily = useChatStore((s) => s.fontFamily);
  const messageFontSize = useChatStore((s) => s.messageFontSize);
  const bubbleRadius = useChatStore((s) => s.bubbleRadius);
  const showWallpaper = useChatStore((s) => s.showWallpaper);
  const stickerSuggestMode = useChatStore((s) => s.stickerSuggestMode);

  const setTheme = useChatStore((s) => s.setTheme);
  const setFontFamily = useChatStore((s) => s.setFontFamily);
  const setMessageFontSize = useChatStore((s) => s.setMessageFontSize);
  const setBubbleRadius = useChatStore((s) => s.setBubbleRadius);
  const setShowWallpaper = useChatStore((s) => s.setShowWallpaper);
  const setStickerSuggestMode = useChatStore((s) => s.setStickerSuggestMode);
  const resetAppearance = useChatStore((s) => s.resetAppearance);

  if (!open) return null;

  const telegramThemes = THEME_CATALOG.filter((t) => t.category === 'telegram');
  const editorThemes = THEME_CATALOG.filter((t) => t.category === 'editor');
  const activeMeta = getThemeMeta(theme);

  return (
    <div
      className="modal-backdrop"
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Appearance and theme customization"
    >
      <div className="appearance-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Palette size={19} color="var(--accent)" />
            Appearance & Themes
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="icon-btn"
              onClick={resetAppearance}
              title="Reset to defaults"
              aria-label="Reset appearance to defaults"
            >
              <RotateCcw size={17} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setOpen(false)}
              aria-label="Close appearance settings"
            >
              <X size={19} />
            </button>
          </div>
        </div>

        <div className="appearance-scroll">
          {/* Live Telegram-style mini preview */}
          <div className="appearance-preview" aria-label="Live chat preview">
            <div className="msg-row incoming pos-single" style={{ marginTop: 0, padding: 0 }}>
              <div className="bubble-wrap" style={{ maxWidth: '78%' }}>
                <div className="bubble">
                  <div className="bubble-sender" style={{ color: 'var(--accent)' }}>
                    Elena Vance
                  </div>
                  <div className="bubble-body">
                    How does <strong>{activeMeta.name}</strong> feel with this font?
                    <span className="bubble-meta-spacer" />
                  </div>
                  <span className="bubble-meta">16:40</span>
                </div>
              </div>
            </div>

            <div className="msg-row outgoing pos-single" style={{ marginTop: 2, padding: 0 }}>
              <div className="bubble-wrap" style={{ maxWidth: '82%' }}>
                <div className="bubble">
                  <div className="bubble-reply" style={{ pointerEvents: 'none' }}>
                    <span className="bubble-reply-author">Elena Vance</span>
                    <span className="bubble-reply-text">
                      How does {activeMeta.name} feel with this font?
                    </span>
                  </div>
                  <div className="bubble-body">
                    Clean and readable — <code>:colorscheme {theme}</code> approved ✨
                    <span className="bubble-meta-spacer" />
                  </div>
                  <span className="bubble-meta">
                    16:41 <CheckCheck size={14} strokeWidth={2.4} />
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Telegram Classics */}
          <div>
            <div className="appearance-section-label">
              <span>Telegram Classics</span>
              <span>{telegramThemes.length} themes</span>
            </div>
            <div className="theme-grid">
              {telegramThemes.map((t) => (
                <ThemeCard
                  key={t.id}
                  meta={t}
                  active={theme === t.id}
                  onSelect={() => setTheme(t.id)}
                />
              ))}
            </div>
          </div>

          {/* Neovim / Editor Classics */}
          <div>
            <div className="appearance-section-label">
              <span>Neovim & Editor Classics</span>
              <span>{editorThemes.length} themes</span>
            </div>
            <div className="theme-grid">
              {editorThemes.map((t) => (
                <ThemeCard
                  key={t.id}
                  meta={t}
                  active={theme === t.id}
                  onSelect={() => setTheme(t.id)}
                />
              ))}
            </div>
          </div>

          {/* Font Family Picker */}
          <div>
            <div className="appearance-section-label">
              <span>Typography</span>
              <span>{FONT_CATALOG.length} fonts</span>
            </div>
            <div className="font-grid">
              {FONT_CATALOG.map((f) => {
                const isActive = fontFamily === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    className={`font-card ${isActive ? 'active' : ''}`}
                    style={{ fontFamily: f.cssFamily }}
                    onClick={() => setFontFamily(f.id)}
                    aria-pressed={isActive}
                  >
                    <div className="font-card-title">
                      <span>{f.name}</span>
                      {isActive && <Check size={15} color="var(--accent)" strokeWidth={2.8} />}
                    </div>
                    <div className="font-card-meta">{f.category}</div>
                    <div className="font-card-sample">{f.sample}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sizing, Corners & Wallpaper */}
          <div>
            <div className="appearance-section-label">
              <span>Chat Canvas & Geometry</span>
            </div>
            <div className="appearance-controls-grid">
              <div className="slider-box">
                <label className="slider-header" htmlFor="appearance-font-size">
                  <span>Message Text Size</span>
                  <span className="slider-value">{messageFontSize}px</span>
                </label>
                <input
                  id="appearance-font-size"
                  name="appearance-font-size"
                  type="range"
                  className="appearance-range"
                  min={13}
                  max={18}
                  step={1}
                  value={messageFontSize}
                  onChange={(e) => setMessageFontSize(Number(e.target.value))}
                />
              </div>

              <div className="slider-box">
                <label className="slider-header" htmlFor="appearance-bubble-radius">
                  <span>Bubble Corners</span>
                  <span className="slider-value">{bubbleRadius}px</span>
                </label>
                <input
                  id="appearance-bubble-radius"
                  name="appearance-bubble-radius"
                  type="range"
                  className="appearance-range"
                  min={6}
                  max={22}
                  step={2}
                  value={bubbleRadius}
                  onChange={(e) => setBubbleRadius(Number(e.target.value))}
                />
              </div>
            </div>

            <div
              className="slider-box"
              style={{
                marginTop: 10,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                cursor: 'pointer',
              }}
              onClick={() => setShowWallpaper(!showWallpaper)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Sparkles size={17} color="var(--accent)" />
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>Chat Wallpaper Pattern</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Subtle themed Telegram doodle motif behind messages
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showWallpaper}
                aria-label="Toggle chat wallpaper pattern"
                className={`toggle-switch ${showWallpaper ? 'on' : ''}`}
              />
            </div>

            <div className="slider-box" style={{ marginTop: 10, gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <StickerIcon size={17} color="var(--accent)" />
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 600 }}>Suggest Stickers by Emoji</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Show matching stickers above the input when typing a single emoji
                  </div>
                </div>
              </div>
              <div
                className="suggest-mode-pills"
                role="radiogroup"
                aria-label="Suggest stickers by emoji"
              >
                {(
                  [
                    { id: 'all', label: 'All Packs' },
                    { id: 'installed', label: 'My Packs Only' },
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
          </div>
        </div>
      </div>
    </div>
  );
}
