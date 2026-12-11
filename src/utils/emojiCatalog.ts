import { useEffect, useState } from 'react';

export type SkinTone = 0 | 1 | 2 | 3 | 4 | 5;

export interface EmojiEntry {
  unicode: string;
  hexcode: string;
  label: string;
  shortcode: string;
  shortcodes: string[];
  tags: string[];
  group: number;
  order: number;
  skins?: Partial<Record<Exclude<SkinTone, 0>, string>>;
}

export interface EmojiCategory {
  id: number;
  key: string;
  label: string;
  icon: string;
}

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  { id: 0, key: 'smileys', label: 'Smileys & Emotion', icon: '😀' },
  { id: 1, key: 'people', label: 'People & Body', icon: '👋' },
  { id: 3, key: 'animals', label: 'Animals & Nature', icon: '🐴' },
  { id: 4, key: 'food', label: 'Food & Drink', icon: '🍕' },
  { id: 5, key: 'travel', label: 'Travel & Places', icon: '🚀' },
  { id: 6, key: 'activities', label: 'Activities', icon: '⚽' },
  { id: 7, key: 'objects', label: 'Objects', icon: '💡' },
  { id: 8, key: 'symbols', label: 'Symbols', icon: '❤️' },
  { id: 9, key: 'flags', label: 'Flags', icon: '🏳️' },
];

export const SKIN_TONE_OPTIONS: { tone: SkinTone; label: string; sample: string; swatch: string }[] = [
  { tone: 0, label: 'Default', sample: '👋', swatch: '#FFCC4D' },
  { tone: 1, label: 'Light', sample: '👋🏻', swatch: '#FADCBC' },
  { tone: 2, label: 'Medium-Light', sample: '👋🏼', swatch: '#E0BB95' },
  { tone: 3, label: 'Medium', sample: '👋🏽', swatch: '#BF8F68' },
  { tone: 4, label: 'Medium-Dark', sample: '👋🏾', swatch: '#9B643D' },
  { tone: 5, label: 'Dark', sample: '👋🏿', swatch: '#594539' },
];

interface RawCompactSkin {
  hexcode: string;
  unicode: string;
}

interface RawCompactEmoji {
  unicode: string;
  hexcode: string;
  label: string;
  group?: number;
  order?: number;
  tags?: string[];
  skins?: RawCompactSkin[];
}

type ShortcodeMap = Record<string, string | string[]>;

const SKIN_HEX_TO_TONE: Record<string, Exclude<SkinTone, 0>> = {
  '1F3FB': 1,
  '1F3FC': 2,
  '1F3FD': 3,
  '1F3FE': 4,
  '1F3FF': 5,
};

function toShortcodeList(val: string | string[] | undefined): string[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function extractUniformSkins(
  skins: RawCompactSkin[] | undefined
): Partial<Record<Exclude<SkinTone, 0>, string>> | undefined {
  if (!skins || skins.length === 0) return undefined;
  const out: Partial<Record<Exclude<SkinTone, 0>, string>> = {};
  let count = 0;

  for (const s of skins) {
    const parts = s.hexcode.split('-');
    const skinCodes = parts.filter((p) => p in SKIN_HEX_TO_TONE);
    // Match single-tone or uniform dual-tone variants (e.g. 1F3FB + 1F3FB)
    if (skinCodes.length > 0 && skinCodes.every((c) => c === skinCodes[0])) {
      const tone = SKIN_HEX_TO_TONE[skinCodes[0]];
      if (!out[tone]) {
        out[tone] = s.unicode;
        count += 1;
      }
    }
  }

  return count > 0 ? out : undefined;
}

let cachedCatalog: EmojiEntry[] | null = null;
let cachedByGroup: Map<number, EmojiEntry[]> | null = null;
let cachedByShortcode: Map<string, EmojiEntry> | null = null;
let loadPromise: Promise<void> | null = null;
const readyListeners = new Set<() => void>();

function buildCatalog(
  rawList: RawCompactEmoji[],
  ghMap: ShortcodeMap,
  ebMap: ShortcodeMap
): void {
  const catalog: EmojiEntry[] = [];
  const byGroup = new Map<number, EmojiEntry[]>();
  const byShortcode = new Map<string, EmojiEntry>();

  for (const raw of rawList) {
    if (typeof raw.group !== 'number' || raw.group === 2) continue;

    const ghCodes = toShortcodeList(ghMap[raw.hexcode]);
    const ebCodes = toShortcodeList(ebMap[raw.hexcode]);

    const mergedCodes: string[] = [];
    const seenCodes = new Set<string>();
    for (const c of [...ghCodes, ...ebCodes]) {
      const norm = c.toLowerCase();
      if (!seenCodes.has(norm)) {
        seenCodes.add(norm);
        mergedCodes.push(norm);
      }
    }

    const fallbackCode = raw.label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    if (mergedCodes.length === 0 && fallbackCode) {
      mergedCodes.push(fallbackCode);
    }

    const primaryShortcode = mergedCodes[0] ?? fallbackCode;
    const entry: EmojiEntry = {
      unicode: raw.unicode,
      hexcode: raw.hexcode,
      label: raw.label.toLowerCase(),
      shortcode: primaryShortcode,
      shortcodes: mergedCodes,
      tags: (raw.tags ?? []).map((t) => t.toLowerCase()),
      group: raw.group,
      order: raw.order ?? catalog.length,
      skins: extractUniformSkins(raw.skins),
    };

    catalog.push(entry);

    let bucket = byGroup.get(entry.group);
    if (!bucket) {
      bucket = [];
      byGroup.set(entry.group, bucket);
    }
    bucket.push(entry);

    for (const sc of entry.shortcodes) {
      if (!byShortcode.has(sc)) {
        byShortcode.set(sc, entry);
      }
    }
  }

  cachedCatalog = catalog;
  cachedByGroup = byGroup;
  cachedByShortcode = byShortcode;
}

export function isEmojiCatalogLoaded(): boolean {
  return cachedCatalog !== null;
}

/**
 * Dynamically imports the ~770 KB Emojibase JSON datasets on first use so the
 * initial app bundle stays small and fast to parse.
 */
export function loadEmojiCatalog(): Promise<void> {
  if (cachedCatalog) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = Promise.all([
      import('emojibase-data/en/compact.json'),
      import('emojibase-data/en/shortcodes/github.json'),
      import('emojibase-data/en/shortcodes/emojibase.json'),
    ])
      .then(([compactMod, ghMod, ebMod]) => {
        buildCatalog(
          compactMod.default as RawCompactEmoji[],
          ghMod.default as ShortcodeMap,
          ebMod.default as ShortcodeMap
        );
        for (const fn of readyListeners) fn();
        readyListeners.clear();
      })
      .catch((err) => {
        loadPromise = null;
        throw err;
      });
  }
  return loadPromise;
}

/**
 * React hook that triggers lazy loading of the Emojibase dataset when `enabled`
 * becomes true and re-renders once the catalog is ready.
 */
export function useEmojiCatalogReady(enabled: boolean): boolean {
  const [ready, setReady] = useState(() => cachedCatalog !== null);

  useEffect(() => {
    if (!enabled) return;
    if (cachedCatalog !== null) {
      if (!ready) setReady(true);
      return;
    }
    const onReady = () => setReady(true);
    readyListeners.add(onReady);
    void loadEmojiCatalog().catch(() => {
      readyListeners.delete(onReady);
    });
    return () => {
      readyListeners.delete(onReady);
    };
  }, [enabled, ready]);

  return ready;
}

export function getAllEmojis(): EmojiEntry[] {
  if (!cachedCatalog) {
    void loadEmojiCatalog();
    return [];
  }
  return cachedCatalog;
}

export function getEmojisByCategory(groupId: number): EmojiEntry[] {
  if (!cachedByGroup) {
    void loadEmojiCatalog();
    return [];
  }
  return cachedByGroup.get(groupId) ?? [];
}

export function lookupEmojiByShortcode(shortcode: string): EmojiEntry | null {
  if (!cachedByShortcode) {
    void loadEmojiCatalog();
    return null;
  }
  const clean = shortcode.trim().toLowerCase().replace(/^:|:$/g, '');
  if (!clean) return null;
  return cachedByShortcode.get(clean) ?? null;
}

export function applySkinTone(entry: EmojiEntry, tone: SkinTone): string {
  if (tone === 0 || !entry.skins) return entry.unicode;
  return entry.skins[tone] ?? entry.unicode;
}

export interface EmojiShortcodeTrigger {
  /** Raw query typed after `:` (e.g. "horse" for ":horse") */
  query: string;
  /** Index of the leading `:` in the input string */
  tokenStart: number;
  /** End index (caret position) of the `:query` token */
  tokenEnd: number;
}

const SHORTCODE_TRIGGER_RE = /(?:^|[\s(\[{—–-])(:([a-z0-9_+-]{2,32}))$/i;

/**
 * Detects an active Telegram-style `:emoji_name` autocomplete query at the cursor.
 * Triggers at 2 or more characters after `:`, avoiding URLs, timestamps, and Matrix IDs.
 */
export function detectEmojiShortcodeQuery(
  text: string,
  cursorPos: number
): EmojiShortcodeTrigger | null {
  if (!text || cursorPos < 3) return null;
  const beforeCursor = text.slice(0, cursorPos);
  const match = SHORTCODE_TRIGGER_RE.exec(beforeCursor);
  if (!match) return null;

  const fullToken = match[1]; // includes leading `:`
  const query = match[2];
  if (query.length < 2) return null;

  // Guard against pure numeric clock-like or weird strings unless `+1`/`-1`
  if (/^\d+$/.test(query) && query !== '100' && query !== '1234') {
    return null;
  }

  return {
    query,
    tokenStart: cursorPos - fullToken.length,
    tokenEnd: cursorPos,
  };
}

export interface EmojiSearchResult {
  entry: EmojiEntry;
  /** Which shortcode matched best (for display in autocomplete rows) */
  matchedShortcode: string;
  score: number;
}

function stripSkinToneModifiers(unicode: string): string {
  return unicode.replace(/[\u{1F3FB}-\u{1F3FF}]/gu, '').replace(/[\uFE0E\uFE0F]/g, '');
}

/**
 * Ranks emojis matching `rawQuery` using exact, prefix, word-prefix, and substring matching
 * across shortcodes, CLDR names, and CLDR keywords/tags.
 */
export function searchEmojis(
  rawQuery: string,
  options?: {
    recentEmojis?: string[];
    limit?: number;
  }
): EmojiSearchResult[] {
  const cleaned = rawQuery.trim().toLowerCase().replace(/^:|:$/g, '');
  if (!cleaned) return [];

  const qSpace = cleaned.replace(/[_-]+/g, ' ').trim();
  const qCode = cleaned.replace(/\s+/g, '_');
  const limit = options?.limit ?? 36;

  const recentSet = new Set(
    (options?.recentEmojis ?? []).map((u) => stripSkinToneModifiers(u))
  );

  const catalog = getAllEmojis();
  const scored: EmojiSearchResult[] = [];

  for (const entry of catalog) {
    let bestScore = 0;
    let matchedShortcode = entry.shortcode;

    for (const sc of entry.shortcodes) {
      if (sc === qCode) {
        if (1000 > bestScore) {
          bestScore = 1000;
          matchedShortcode = sc;
        }
      } else if (sc.startsWith(qCode)) {
        const s = 860 - Math.min(40, sc.length);
        if (s > bestScore) {
          bestScore = s;
          matchedShortcode = sc;
        }
      } else if (sc.includes(qCode)) {
        const s = 620 - Math.min(40, sc.length);
        if (s > bestScore) {
          bestScore = s;
          matchedShortcode = sc;
        }
      }
    }

    if (entry.label === qSpace) {
      bestScore = Math.max(bestScore, 960);
    } else if (entry.label.startsWith(qSpace)) {
      bestScore = Math.max(bestScore, 800 - Math.min(40, entry.label.length));
    } else if (entry.label.includes(` ${qSpace}`)) {
      bestScore = Math.max(bestScore, 760 - Math.min(40, entry.label.length));
    } else if (entry.label.includes(qSpace)) {
      bestScore = Math.max(bestScore, 560 - Math.min(40, entry.label.length));
    }

    if (bestScore < 720) {
      for (const tag of entry.tags) {
        if (tag === qSpace || tag === qCode) {
          bestScore = Math.max(bestScore, 720);
          break;
        } else if (tag.startsWith(qSpace)) {
          bestScore = Math.max(bestScore, 640);
        } else if (tag.includes(qSpace)) {
          bestScore = Math.max(bestScore, 460);
        }
      }
    }

    if (bestScore > 0) {
      if (recentSet.has(stripSkinToneModifiers(entry.unicode))) {
        bestScore += 45;
      }
      scored.push({ entry, matchedShortcode, score: bestScore });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.entry.order - b.entry.order;
  });

  return scored.slice(0, limit);
}
