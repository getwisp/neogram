import type { FontChoice, ThemeMode } from '../types/matrix';

export interface ThemeMeta {
  id: ThemeMode;
  name: string;
  shortName: string;
  category: 'telegram' | 'editor';
  isDark: boolean;
  /** [canvas, panel, accent, outgoingBubble] */
  swatches: [string, string, string, string];
}

export interface FontMeta {
  id: FontChoice;
  name: string;
  category: string;
  cssFamily: string;
  sample: string;
}

export const THEME_CATALOG: ThemeMeta[] = [
  // Telegram Classics
  {
    id: 'night',
    name: 'Telegram Night',
    shortName: 'Night',
    category: 'telegram',
    isDark: true,
    swatches: ['#0f0f14', '#212121', '#8774e1', '#766ac8'],
  },
  {
    id: 'day',
    name: 'Telegram Day',
    shortName: 'Day',
    category: 'telegram',
    isDark: false,
    swatches: ['#cfe3c1', '#ffffff', '#3390ec', '#eeffde'],
  },
  {
    id: 'tinted',
    name: 'Telegram Tinted',
    shortName: 'Tinted',
    category: 'telegram',
    isDark: true,
    swatches: ['#0e1621', '#17212b', '#5288c1', '#2b5278'],
  },

  // Neovim & Editor Classics
  {
    id: 'gruvbox-dark',
    name: 'Gruvbox Dark',
    shortName: 'Gruvbox',
    category: 'editor',
    isDark: true,
    swatches: ['#1d2021', '#282828', '#fe8019', '#45543e'],
  },
  {
    id: 'solarized-dark',
    name: 'Solarized Dark',
    shortName: 'Sol Dark',
    category: 'editor',
    isDark: true,
    swatches: ['#002b36', '#073642', '#268bd2', '#124c5c'],
  },
  {
    id: 'solarized-light',
    name: 'Solarized Light',
    shortName: 'Sol Light',
    category: 'editor',
    isDark: false,
    swatches: ['#fdf6e3', '#eee8d5', '#268bd2', '#e4ecc8'],
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    shortName: 'Tokyo',
    category: 'editor',
    isDark: true,
    swatches: ['#16161e', '#1a1b26', '#7aa2f7', '#2f4578'],
  },
  {
    id: 'catppuccin-mocha',
    name: 'Catppuccin Mocha',
    shortName: 'Mocha',
    category: 'editor',
    isDark: true,
    swatches: ['#11111b', '#1e1e2e', '#cba6f7', '#4e3f6e'],
  },
  {
    id: 'nord',
    name: 'Nord',
    shortName: 'Nord',
    category: 'editor',
    isDark: true,
    swatches: ['#242933', '#2e3440', '#88c0d0', '#3d5870'],
  },
  {
    id: 'dracula',
    name: 'Dracula',
    shortName: 'Dracula',
    category: 'editor',
    isDark: true,
    swatches: ['#1e1f29', '#282a36', '#bd93f9', '#4d3f73'],
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    shortName: 'Rosé Pine',
    category: 'editor',
    isDark: true,
    swatches: ['#191724', '#1f1d2e', '#ebbcba', '#443757'],
  },
];

export const FONT_CATALOG: FontMeta[] = [
  {
    id: 'system',
    name: 'System UI',
    category: 'Native OS',
    cssFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
    sample: 'Fast, crisp native typography',
  },
  {
    id: 'inter',
    name: 'Inter',
    category: 'Geometric Sans',
    cssFamily: "'Inter Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    sample: 'Clean modern messaging UI',
  },
  {
    id: 'ibm-plex',
    name: 'IBM Plex Sans',
    category: 'Technical Sans',
    cssFamily: "'IBM Plex Sans Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    sample: 'Engineered humanist clarity',
  },
  {
    id: 'rounded',
    name: 'Nunito',
    category: 'Soft Rounded',
    cssFamily: "'Nunito Variable', 'SF Pro Rounded', ui-rounded, -apple-system, sans-serif",
    sample: 'Warm & friendly chat feel',
  },
  {
    id: 'serif',
    name: 'Newsreader',
    category: 'Editorial Serif',
    cssFamily: "'Newsreader Variable', 'Iowan Old Style', Georgia, serif",
    sample: 'Long-form literary calm',
  },
  {
    id: 'mono',
    name: 'JetBrains Mono',
    category: 'Developer Mono',
    cssFamily: "'JetBrains Mono Variable', 'SF Mono', ui-monospace, Menlo, Consolas, monospace",
    sample: 'vim-inspired terminal vibes',
  },
];

export const DEFAULT_APPEARANCE = {
  theme: 'night' as ThemeMode,
  fontFamily: 'system' as FontChoice,
  messageFontSize: 15,
  bubbleRadius: 16,
  showWallpaper: true,
};

export function getThemeMeta(id: ThemeMode): ThemeMeta {
  return THEME_CATALOG.find((t) => t.id === id) ?? THEME_CATALOG[0];
}

export function getFontMeta(id: FontChoice): FontMeta {
  return FONT_CATALOG.find((f) => f.id === id) ?? FONT_CATALOG[0];
}

export function isValidTheme(val: unknown): val is ThemeMode {
  return typeof val === 'string' && THEME_CATALOG.some((t) => t.id === val);
}

export function isValidFont(val: unknown): val is FontChoice {
  return typeof val === 'string' && FONT_CATALOG.some((f) => f.id === val);
}
