import type {
  MatrixImagePack,
  MatrixImagePackItem,
  MatrixImagePackRoomsAccountData,
  MatrixStickerContent,
  RoomId,
} from '../types/matrix';
import { lookupEmojiByShortcode } from './emojiCatalog';

export type StickerSuggestMode = 'all' | 'installed' | 'none';

/** Synthetic roomId used for user account-data MSC2545 / `im.ponies.user_emotes` packs */
export const USER_ACCOUNT_PACK_ROOM_ID = '!user-account-data:local' as RoomId;

export function isValidStickerSuggestMode(val: unknown): val is StickerSuggestMode {
  return val === 'all' || val === 'installed' || val === 'none';
}

/**
 * Strips invisible zero-width formatting noise (ZWSP/BOM/WJ), variation selectors (U+FE0E/U+FE0F),
 * and Fitzpatrick skin-tone modifiers so `❤️` matches `❤` and `👍🏻` matches `👍` across platforms.
 */
export function normalizeEmoji(raw: string): string {
  return raw
    .replace(/[\u200B\u2060\uFEFF]/g, '')
    .replace(/[\uFE0E\uFE0F]/g, '')
    .replace(/[\u{1F3FB}-\u{1F3FF}]/gu, '')
    .trim();
}

// Matches a single Extended Pictographic emoji sequence (including ZWJ sequences, flags, tag flags, keycaps)
const SINGLE_EMOJI_RE =
  /^(?:\u{1F3F4}[\u{E0061}-\u{E007A}]+\u{E007F}|[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\uFE0E|[\u{1F3FB}-\u{1F3FF}]|\u200D\p{Extended_Pictographic})*)$/u;

const EXTRACT_EMOJIS_RE =
  /(?:\u{1F3F4}[\u{E0061}-\u{E007A}]+\u{E007F}|[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\uFE0E|[\u{1F3FB}-\u{1F3FF}]|\u200D\p{Extended_Pictographic})*)/gu;

/**
 * Common Telegram / Matrix `:shortcode:` aliases (and plain English keyword tokens)
 * mapped to their canonical emoji.
 */
const SHORTCODE_TO_EMOJI: Record<string, string> = {
  fire: '🔥',
  flame: '🔥',
  hot: '🔥',
  lit: '🔥',
  rocket: '🚀',
  ship: '🚀',
  launch: '🚀',
  heart: '❤️',
  love: '❤️',
  hearts: '❤️',
  thumbsup: '👍',
  thumbs: '👍',
  '+1': '👍',
  nice: '👍',
  good: '👍',
  thumbsdown: '👎',
  '-1': '👎',
  nope: '👎',
  ok: '👌',
  check: '✅',
  lgtm: '✅',
  approve: '✅',
  yes: '✅',
  cat: '🐱',
  neko: '🐱',
  kitty: '🐱',
  meow: '🐱',
  wave: '👋',
  hi: '👋',
  hello: '👋',
  hiya: '👋',
  bye: '👋',
  party: '🎉',
  tada: '🎉',
  yay: '🎉',
  celebrate: '🎉',
  confetti: '🎉',
  sleep: '😴',
  sleepy: '😴',
  tired: '😴',
  zzz: '😴',
  night: '😴',
  think: '🤔',
  thinking: '🤔',
  hmm: '🤔',
  hmmm: '🤔',
  wonder: '🤔',
  coffee: '☕',
  afk: '☕',
  zap: '⚡',
  lightning: '⚡',
  fast: '⚡',
  lock: '🔐',
  e2ee: '🔐',
  secure: '🔐',
  mindblown: '🤯',
  whoa: '🤯',
  wow: '🤯',
  shock: '🤯',
  sparkles: '✨',
  sparkle: '✨',
  bug: '🐛',
  crab: '🦀',
  rust: '🦀',
  keyboard: '⌨️',
  vim: '⌨️',
  plane: '✈️',
  art: '🎨',
  design: '🎨',
  mic: '🎙️',
  voice: '🎙️',
  laugh: '😂',
  laughing: '😂',
  joy: '😂',
  lol: '😂',
  lmao: '😂',
  haha: '😂',
  rofl: '🤣',
  smile: '😀',
  happy: '😊',
  grin: '😁',
  blush: '😊',
  cute: '😊',
  wink: '😉',
  cry: '😢',
  crying: '😢',
  sad: '😢',
  sob: '😭',
  tears: '😭',
  cool: '😎',
  sunglasses: '😎',
  shades: '😎',
  angry: '😡',
  mad: '😡',
  rage: '😡',
  clap: '👏',
  pray: '🙏',
  please: '🙏',
  thanks: '🙏',
  thankyou: '🙏',
  eyes: '👀',
  look: '👀',
  watching: '👀',
  stare: '👀',
  100: '💯',
  star: '⭐',
  herb: '🌿',
  git: '🌿',
  shrug: '🤷',
  facepalm: '🤦',
  hug: '🤗',
  skull: '💀',
  dead: '💀',
};

/**
 * Semantic emoji clusters (similar to Telegram's emoji synonym groups).
 * Exact emoji matches always rank ahead of related-cluster matches.
 */
const RELATED_EMOJI_GROUPS: string[][] = [
  ['❤️', '❤️‍🔥', '💕', '💖', '💗', '💘', '💝', '💞', '💓', '😍', '🥰', '😻', '😘', '💜', '💙', '💚', '🧡', '🩷', '🤍', '🫶'],
  ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '😊', '🙂', '☺️', '😉', '🙃', '😸', '😹', '😺', '😋', '😜', '🤪'],
  ['👍', '👌', '🙌', '✅', '☑️', '💯', '🤝', '👏', '🫡', '💪'],
  ['👎', '❌', '🚫', '🙅', '😒'],
  ['👋', '🙋', '💁', '🤝', '🐱'],
  ['🎉', '🥳', '🎊', '🍾', '🥂', '🎈', '🤩'],
  ['🔥', '❤️‍🔥', '💥', '⚡', '✨', '🌟', '⭐'],
  ['🚀', '✈️', '🛫', '🛸', '⚡'],
  ['😴', '💤', '😪', '🥱', '🌙', '🛏️'],
  ['🤔', '🧐', '❓', '💭', '🧠', '🤨'],
  ['🔐', '🔒', '🛡️', '🔑', '🗝️'],
  ['☕', '🍵', '🧋', '🫖'],
  ['🤯', '😮', '😮‍💨', '😲', '😱', '🤩', '🙀', '😳'],
  ['🐛', '🪲', '🛠️', '🔧', '💻'],
  ['🦀', '⚙️', '💻', '⚡'],
  ['⌨️', '💻', '🖥️', '🛠️'],
  ['🎙️', '🎤', '🎧', '🔊', '🎵'],
  ['🎨', '🖌️', '✏️', '🌈'],
  ['🌿', '🌱', '🍀', '🌳'],
  ['😢', '😭', '🥹', '🥺', '😔', '😞', '💔', '😿', '☹️', '🙁', '😥'],
  ['😡', '😠', '🤬', '💢', '😤', '😾'],
  ['😎', '🕶️', '🤩', '😏', '🔥'],
  ['🙏', '🥺', '🥹', '🤝', '🫶', '✨'],
  ['👀', '👁️', '🧐', '🫣', '🫢'],
  ['🤗', '🫶', '😊', '🥰'],
  ['💀', '☠️', '👻', '😂', '🤣'],
];

const RELATED_EMOJI_MAP: Map<string, Set<string>> = (() => {
  const map = new Map<string, Set<string>>();
  for (const group of RELATED_EMOJI_GROUPS) {
    const normalizedGroup = group.map(normalizeEmoji).filter(Boolean);
    for (const emoji of normalizedGroup) {
      let set = map.get(emoji);
      if (!set) {
        set = new Set<string>();
        map.set(emoji, set);
      }
      for (const peer of normalizedGroup) {
        if (peer !== emoji) set.add(peer);
      }
    }
  }
  return map;
})();

export function getRelatedEmojis(normalizedEmoji: string): Set<string> {
  return RELATED_EMOJI_MAP.get(normalizedEmoji) ?? new Set<string>();
}

/**
 * Returns the normalized emoji if the composer text consists solely of a single emoji
 * (Telegram Desktop / Web A behavior — typing an emoji into an empty input suggests stickers).
 */
export function extractStandaloneEmoji(input: string): string | null {
  const cleaned = input.replace(/[\u200B\u2060\uFEFF]/g, '').trim();
  if (!cleaned || cleaned.length > 32) return null;
  if (!SINGLE_EMOJI_RE.test(cleaned)) return null;
  const norm = normalizeEmoji(cleaned);
  return norm.length > 0 ? norm : null;
}

/**
 * Telegram Jumbo Emoji detector:
 * Returns 1–3 display emojis when a message consists SOLELY of 1 to 3 emojis (and optional spaces),
 * otherwise `null`.
 */
export function extractJumboEmojis(input: string): string[] | null {
  const cleaned = input.replace(/[\u200B\u2060\uFEFF]/g, '').trim();
  if (!cleaned || cleaned.length > 64) return null;
  const matches = cleaned.match(EXTRACT_EMOJIS_RE);
  if (!matches || matches.length < 1 || matches.length > 3) return null;
  // Verify no non-whitespace text remains once the matched emojis are removed
  const remainder = cleaned.replace(EXTRACT_EMOJIS_RE, '').replace(/\s+/g, '');
  if (remainder.length > 0) return null;
  return matches;
}

export interface EmojiTriggerMatch {
  /** Normalized emoji key for lookup */
  normalizedEmoji: string;
  /** Display emoji for UI badge */
  displayEmoji: string;
  /** Whether triggered by a raw emoji or a `:shortcode:` */
  source: 'emoji' | 'shortcode';
}

/**
 * Resolves a Telegram-style standalone composer trigger:
 * - A single emoji (e.g. `🚀`, `❤️`, `👍🏻`, `🔥 `)
 * - Or a standalone `:shortcode:` (e.g. `:rocket:`, `:fire:`, `:heart:`)
 */
export function resolveEmojiTrigger(input: string): EmojiTriggerMatch | null {
  const cleaned = input.replace(/[\u200B\u2060\uFEFF]/g, '').trim();
  if (!cleaned || cleaned.length > 32) return null;

  const standalone = extractStandaloneEmoji(cleaned);
  if (standalone) {
    return {
      normalizedEmoji: standalone,
      displayEmoji: cleaned,
      source: 'emoji',
    };
  }

  const scMatch = /^:([a-z0-9_+-]{1,32}):$/i.exec(cleaned);
  if (scMatch) {
    const code = scMatch[1].toLowerCase();
    const mapped = SHORTCODE_TO_EMOJI[code] ?? lookupEmojiByShortcode(code)?.unicode;
    if (mapped) {
      return {
        normalizedEmoji: normalizeEmoji(mapped),
        displayEmoji: mapped,
        source: 'shortcode',
      };
    }
  }

  return null;
}

/**
 * Extracts all normalized emojis from an arbitrary text string.
 */
export function extractEmojisFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(EXTRACT_EMOJIS_RE);
  if (!matches) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const norm = normalizeEmoji(m);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

/**
 * Extracts all explicit normalized emojis associated with a sticker item (from its `shortcode`, `body`, and `keywords`).
 * Works for Telegram-imported Matrix packs (`body: "😂 Pack Title"`), Maunium/Cinny packs where
 * `shortcode` itself is an emoji (`"🚀"`), and local/MSC2545 packs.
 */
export function getStickerEmojis(item: MatrixImagePackItem): Set<string> {
  const out = new Set<string>();
  const sources = [item.shortcode ?? '', item.body ?? '', ...(item.keywords ?? [])];
  for (const src of sources) {
    if (!src) continue;
    const matches = src.match(EXTRACT_EMOJIS_RE);
    if (!matches) continue;
    for (const m of matches) {
      const norm = normalizeEmoji(m);
      if (norm) out.add(norm);
    }
  }
  return out;
}

/**
 * Fallback for Matrix packs whose stickers only have English shortcodes/bodies (e.g. `shortcode: "happy_cat"`
 * or `body: "laughing"`) without literal emoji characters.
 */
function getInferredKeywordEmojis(item: MatrixImagePackItem): Set<string> {
  const out = new Set<string>();
  const raw = [item.shortcode ?? '', item.body ?? '', ...(item.keywords ?? [])].join(' ');
  const tokens = raw.toLowerCase().split(/[^a-z0-9+]+/).filter(Boolean);
  for (const tok of tokens) {
    const emoji = SHORTCODE_TO_EMOJI[tok];
    if (emoji) {
      const norm = normalizeEmoji(emoji);
      if (norm) out.add(norm);
    }
  }
  return out;
}

/**
 * Returns the first human-displayable emoji associated with a sticker (preserving variation selectors
 * if present in source metadata), useful for Telegram-style emoji corner badges in pack viewers.
 */
export function getPrimaryStickerEmoji(item: MatrixImagePackItem): string | null {
  const sources = [...(item.keywords ?? []), item.body ?? '', item.shortcode ?? ''];
  for (const src of sources) {
    if (!src) continue;
    const match = src.match(EXTRACT_EMOJIS_RE);
    if (match && match[0]) return match[0];
  }
  return null;
}

export interface StickerSuggestion {
  pack: MatrixImagePack;
  item: MatrixImagePackItem;
  isRecent: boolean;
  isInstalled: boolean;
  matchKind: 'exact' | 'related';
}

function stickerDedupeKey(
  item: { mxcUrl?: string; url?: string; shortcode?: string },
  packRoomId?: RoomId,
  packStateKey?: string
): string {
  return (
    item.mxcUrl ||
    item.url ||
    `${packRoomId ?? 'unknown'}:${packStateKey ?? 'default'}:${item.shortcode ?? ''}`
  );
}

/**
 * Finds stickers associated with `normalizedEmoji` across recently used stickers,
 * enabled MSC2545 packs, user account-data packs, the active room's local packs,
 * and (in `'all'` mode) other known packs.
 *
 * Ranking order mirrors Telegram Desktop / Web A:
 * 1. Recently used stickers with an exact emoji match
 * 2. Installed / user / active-room packs (exact emoji -> keyword -> related emoji)
 * 3. Other discoverable packs (exact emoji -> keyword -> related emoji; `'all'` mode only)
 */
export function findStickersForEmoji(params: {
  normalizedEmoji: string;
  imagePacks: MatrixImagePack[];
  enabledPackRooms: MatrixImagePackRoomsAccountData;
  activeRoomId: RoomId;
  recentStickers?: MatrixStickerContent[];
  mode?: StickerSuggestMode;
  limit?: number;
}): StickerSuggestion[] {
  const {
    normalizedEmoji,
    imagePacks,
    enabledPackRooms,
    activeRoomId,
    recentStickers = [],
    mode = 'all',
    limit = 20,
  } = params;

  if (!normalizedEmoji || mode === 'none') return [];

  const relatedSet = getRelatedEmojis(normalizedEmoji);
  const isEnabled = (p: MatrixImagePack) =>
    p.roomId === USER_ACCOUNT_PACK_ROOM_ID ||
    Boolean(enabledPackRooms.rooms[p.roomId]?.[p.stateKey]);
  const isInstalledPack = (p: MatrixImagePack) => isEnabled(p) || p.roomId === activeRoomId;

  const installedPacks = [
    ...imagePacks.filter((p) => isEnabled(p)),
    ...imagePacks.filter((p) => p.roomId === activeRoomId && !isEnabled(p)),
  ];
  const discoverPacks =
    mode === 'all' ? imagePacks.filter((p) => !isInstalledPack(p)) : [];

  const packLookup = new Map<string, MatrixImagePack>();
  for (const p of imagePacks) {
    packLookup.set(`${p.roomId}::${p.stateKey}`, p);
  }

  const results: StickerSuggestion[] = [];
  const seen = new Set<string>();

  const pushIfNew = (suggestion: StickerSuggestion): boolean => {
    const key = stickerDedupeKey(
      suggestion.item,
      suggestion.pack.roomId,
      suggestion.pack.stateKey
    );
    if (seen.has(key)) return false;
    seen.add(key);
    results.push(suggestion);
    return results.length >= limit;
  };

  // Tier 1: Recently used stickers with an exact emoji match
  for (const recent of recentStickers) {
    let matchedPack =
      recent.packRoomId && recent.packStateKey
        ? packLookup.get(`${recent.packRoomId}::${recent.packStateKey}`)
        : undefined;
    let matchedItem =
      matchedPack && recent.shortcode ? matchedPack.images[recent.shortcode] : undefined;

    if (!matchedItem) {
      for (const p of imagePacks) {
        const found = Object.values(p.images).find(
          (it) =>
            (recent.mxcUrl && it.mxcUrl === recent.mxcUrl) ||
            (recent.url && it.url === recent.url)
        );
        if (found) {
          matchedPack = p;
          matchedItem = found;
          break;
        }
      }
    }

    if (!matchedPack || !matchedItem) continue;
    if (mode === 'installed' && !isInstalledPack(matchedPack)) continue;

    const emojis = getStickerEmojis(matchedItem);
    if (emojis.has(normalizedEmoji)) {
      if (
        pushIfNew({
          pack: matchedPack,
          item: matchedItem,
          isRecent: true,
          isInstalled: isInstalledPack(matchedPack),
          matchKind: 'exact',
        })
      ) {
        return results;
      }
    }
  }

  const scanPacks = (
    packs: MatrixImagePack[],
    strategy: 'exact' | 'keyword' | 'related',
    installedFlag: boolean
  ): boolean => {
    for (const pack of packs) {
      for (const item of Object.values(pack.images)) {
        let matched = false;
        if (strategy === 'exact') {
          matched = getStickerEmojis(item).has(normalizedEmoji);
        } else if (strategy === 'keyword') {
          const explicit = getStickerEmojis(item);
          // Only apply keyword inference for packs/items that don't already have explicit emoji tags
          if (explicit.size === 0) {
            const inferred = getInferredKeywordEmojis(item);
            matched =
              inferred.has(normalizedEmoji) ||
              Array.from(inferred).some((e) => relatedSet.has(e));
          }
        } else {
          const explicit = getStickerEmojis(item);
          matched = Array.from(explicit).some((e) => relatedSet.has(e));
        }
        if (!matched) continue;
        if (
          pushIfNew({
            pack,
            item,
            isRecent: false,
            isInstalled: installedFlag,
            matchKind: strategy === 'exact' ? 'exact' : 'related',
          })
        ) {
          return true;
        }
      }
    }
    return false;
  };

  // Tier 2: Installed / user / room packs (exact -> keyword fallback -> related emoji)
  if (scanPacks(installedPacks, 'exact', true)) return results;
  if (scanPacks(installedPacks, 'keyword', true)) return results;
  if (relatedSet.size > 0 && scanPacks(installedPacks, 'related', true)) return results;

  // Tier 3: Other discoverable packs (in 'all' mode)
  if (discoverPacks.length > 0) {
    if (scanPacks(discoverPacks, 'exact', false)) return results;
    if (scanPacks(discoverPacks, 'keyword', false)) return results;
    if (relatedSet.size > 0) {
      scanPacks(discoverPacks, 'related', false);
    }
  }

  return results;
}
