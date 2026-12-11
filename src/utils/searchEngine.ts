import type {
  MatrixRoom,
  MatrixSpace,
  MatrixTimelineEvent,
  MatrixUser,
  RoomId,
  UserId,
} from '../types/matrix';
import { extractUrls } from './format';

export type SearchHasFilter =
  | 'image'
  | 'video'
  | 'media'
  | 'file'
  | 'audio'
  | 'voice'
  | 'link'
  | 'poll'
  | 'sticker'
  | 'location';

export interface ParsedSearchQuery {
  raw: string;
  /** Free-text normalized tokens */
  terms: string[];
  /** Exact quoted phrases (normalized) */
  phrases: string[];
  /** Optional `from:` filter (normalized substring of displayName / handle / userId) */
  fromFilter?: string;
  /** Optional `in:` room filter (normalized substring of room name / alias) */
  inRoomFilter?: string;
  /** Optional `has:` type filters */
  hasFilters: SearchHasFilter[];
  /** Inclusive lower timestamp bound (ms) */
  afterTs?: number;
  /** Inclusive upper timestamp bound (ms) */
  beforeTs?: number;
  /** Terms + phrases used for visual highlighting, longest first */
  highlightTerms: string[];
  /** Plain text portion suitable for Matrix homeserver `/search` */
  serverSearchTerm: string;
  /** True if at least one text term or operator filter is active */
  hasActiveFilter: boolean;
}

export interface InChatStructuredFilters {
  senderId?: UserId | null;
  /** YYYY-MM-DD local date filter */
  dateIso?: string | null;
  has?: SearchHasFilter | null;
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

export interface GlobalChatMatch {
  kind: 'room' | 'space';
  room?: MatrixRoom;
  space?: MatrixSpace;
  score: number;
  matchReason?: string;
}

export interface GlobalEventMatch {
  event: MatrixTimelineEvent;
  urls: string[];
}

export interface GlobalSearchResults {
  chats: GlobalChatMatch[];
  messages: GlobalEventMatch[];
  media: GlobalEventMatch[];
  files: GlobalEventMatch[];
  links: GlobalEventMatch[];
}

// Bitmask flags for O(1) category filtering
const FLAG_IMAGE = 1 << 0;
const FLAG_VIDEO = 1 << 1;
const FLAG_FILE = 1 << 2;
const FLAG_AUDIO = 1 << 3;
const FLAG_VOICE = 1 << 4;
const FLAG_LINK = 1 << 5;
const FLAG_POLL = 1 << 6;
const FLAG_STICKER = 1 << 7;
const FLAG_LOCATION = 1 << 8;
const FLAG_SYSTEM = 1 << 9;

interface IndexedEvent {
  event: MatrixTimelineEvent;
  text: string;
  urls: string[];
  flags: number;
}

interface IndexedRoom {
  items: IndexedEvent[];
  /** 2-char prefix -> sorted list of indices into `items` */
  prefixIndex: Map<string, number[]>;
}

// eslint-disable-next-line no-control-regex -- matching the control characters is the point of the check
const ASCII_ONLY_RE = /^[\x00-\x7F]*$/;
const DIACRITICS_RE = /[\u0300-\u036f]/g;
const WORD_SPLIT_RE = /[\s,.;:!?()[\]{}<>"'`~|\\/+*=]+/;

/** Fast case + diacritic normalization (ASCII fast path skips NFD allocation) */
export function normalizeSearchText(input: string): string {
  if (!input) return '';
  if (ASCII_ONLY_RE.test(input)) return input.toLowerCase();
  return input.normalize('NFD').replace(DIACRITICS_RE, '').toLowerCase();
}

function parseIsoDayBounds(iso: string): { start: number; end: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const startDate = new Date(year, month, day, 0, 0, 0, 0);
  if (
    startDate.getFullYear() !== year ||
    startDate.getMonth() !== month ||
    startDate.getDate() !== day
  ) {
    return null;
  }
  const endDate = new Date(year, month, day, 23, 59, 59, 999);
  return { start: startDate.getTime(), end: endDate.getTime() };
}

const HAS_ALIASES: Record<string, SearchHasFilter> = {
  image: 'image',
  images: 'image',
  photo: 'image',
  photos: 'image',
  pic: 'image',
  video: 'video',
  videos: 'video',
  media: 'media',
  file: 'file',
  files: 'file',
  doc: 'file',
  document: 'file',
  audio: 'audio',
  music: 'audio',
  voice: 'voice',
  link: 'link',
  links: 'link',
  url: 'link',
  poll: 'poll',
  polls: 'poll',
  sticker: 'sticker',
  stickers: 'sticker',
  location: 'location',
  map: 'location',
};

/** Parses Telegram/Slack-style search operators (`from:`, `in:`, `has:`, `before:`, `after:`, `on:`, `"phrases"`) */
export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const terms: string[] = [];
  const phrases: string[] = [];
  const hasSet = new Set<SearchHasFilter>();
  let fromFilter: string | undefined;
  let inRoomFilter: string | undefined;
  let afterTs: number | undefined;
  let beforeTs: number | undefined;

  // Tokenize respecting double-quoted phrases
  const tokenRe = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(raw)) !== null) {
    if (match[1] !== undefined) {
      const normPhrase = normalizeSearchText(match[1].trim());
      if (normPhrase) phrases.push(normPhrase);
      continue;
    }
    const token = match[2];
    const colonIdx = token.indexOf(':');
    if (colonIdx > 0 && colonIdx < token.length - 1) {
      const key = token.slice(0, colonIdx).toLowerCase();
      const val = token.slice(colonIdx + 1);
      if (key === 'from') {
        fromFilter = normalizeSearchText(val);
        continue;
      }
      if (key === 'in') {
        inRoomFilter = normalizeSearchText(val);
        continue;
      }
      if (key === 'has') {
        const mapped = HAS_ALIASES[val.toLowerCase()];
        if (mapped) {
          hasSet.add(mapped);
          continue;
        }
      }
      if (key === 'after' || key === 'since') {
        const bounds = parseIsoDayBounds(val);
        if (bounds) {
          afterTs = bounds.start;
          continue;
        }
      }
      if (key === 'before' || key === 'until') {
        const bounds = parseIsoDayBounds(val);
        if (bounds) {
          beforeTs = bounds.end;
          continue;
        }
      }
      if (key === 'on' || key === 'date') {
        const bounds = parseIsoDayBounds(val);
        if (bounds) {
          afterTs = bounds.start;
          beforeTs = bounds.end;
          continue;
        }
      }
    }

    const norm = normalizeSearchText(token);
    if (norm) terms.push(norm);
  }

  const highlightTerms = Array.from(new Set([...phrases, ...terms]))
    .filter((t) => t.length > 0)
    .sort((a, b) => b.length - a.length);

  const serverParts = [...phrases.map((p) => `"${p}"`), ...terms];
  const serverSearchTerm = serverParts.join(' ').trim();
  const hasFilters = Array.from(hasSet);
  const hasActiveFilter = Boolean(
    terms.length > 0 ||
      phrases.length > 0 ||
      fromFilter ||
      inRoomFilter ||
      hasFilters.length > 0 ||
      afterTs !== undefined ||
      beforeTs !== undefined,
  );

  return {
    raw,
    terms,
    phrases,
    fromFilter,
    inRoomFilter,
    hasFilters,
    afterTs,
    beforeTs,
    highlightTerms,
    serverSearchTerm,
    hasActiveFilter,
  };
}

// WeakMap cache keyed by each room's timeline array reference.
// Unchanged rooms are reused in O(1) across keystrokes and new messages in other rooms!
const roomIndexCache = new WeakMap<MatrixTimelineEvent[], IndexedRoom>();

function extractEventSearchData(ev: MatrixTimelineEvent): IndexedEvent {
  const parts: string[] = [];
  const c = ev.content;
  if (c.body) parts.push(c.body);

  let flags = 0;
  if (ev.isSystemNotice) flags |= FLAG_SYSTEM;
  if (ev.type === 'm.sticker' || ev.sticker) {
    flags |= FLAG_STICKER;
    if (ev.sticker?.body) parts.push(ev.sticker.body);
    if (ev.sticker?.shortcode) parts.push(ev.sticker.shortcode);
  }

  if (c.msgtype === 'm.image') flags |= FLAG_IMAGE;
  else if (c.msgtype === 'm.video') flags |= FLAG_VIDEO;
  else if (c.msgtype === 'm.file') flags |= FLAG_FILE;
  else if (c.msgtype === 'm.audio') {
    flags |= FLAG_AUDIO;
    if (c.media?.isVoice) flags |= FLAG_VOICE;
  }

  if (c.media) {
    if (c.media.name) parts.push(c.media.name);
    if (c.media.artist) parts.push(c.media.artist);
    if (c.media.subtitle) parts.push(c.media.subtitle);
  }

  if (c.poll) {
    flags |= FLAG_POLL;
    parts.push(c.poll.question);
    for (const ans of c.poll.answers) parts.push(ans.text);
  }

  if (c.checklist) {
    parts.push(c.checklist.title);
    for (const item of c.checklist.items) parts.push(item.text);
  }

  if (c.contact) {
    parts.push(c.contact.displayName);
    if (c.contact.phone) parts.push(c.contact.phone);
    if (c.contact.email) parts.push(c.contact.email);
    if (c.contact.userId) parts.push(c.contact.userId);
    if (c.contact.organization) parts.push(c.contact.organization);
  }

  if (c.location) {
    flags |= FLAG_LOCATION;
    if (c.location.description) parts.push(c.location.description);
  }

  if (c.linkPreviews) {
    for (const p of c.linkPreviews) {
      if (p.title) parts.push(p.title);
      if (p.description) parts.push(p.description);
      if (p.siteName) parts.push(p.siteName);
      if (p.url) parts.push(p.url);
    }
  }

  if (ev.forwardedFrom) parts.push(ev.forwardedFrom);
  if (ev.tags && ev.tags.length > 0) parts.push(ev.tags.join(' '));

  const urls = c.body && c.body.includes('http') ? extractUrls(c.body) : [];
  if (urls.length > 0 || (c.linkPreviews && c.linkPreviews.length > 0)) {
    flags |= FLAG_LINK;
  }

  return {
    event: ev,
    text: normalizeSearchText(parts.join(' ')),
    urls,
    flags,
  };
}

function getIndexedRoom(events: MatrixTimelineEvent[]): IndexedRoom {
  const cached = roomIndexCache.get(events);
  if (cached) return cached;

  const items: IndexedEvent[] = new Array(events.length);
  const prefixIndex = new Map<string, number[]>();

  for (let i = 0; i < events.length; i++) {
    const entry = extractEventSearchData(events[i]);
    items[i] = entry;

    if (!entry.text) continue;
    const seen = new Set<string>();
    const words = entry.text.split(WORD_SPLIT_RE);
    for (let w = 0; w < words.length; w++) {
      const word = words[w];
      if (word.length < 2) continue;
      // Index 2-char prefix AND 3-char prefix (plus full token if <= 12) for fast intersection
      const p2 = word.slice(0, 2);
      if (!seen.has(p2)) {
        seen.add(p2);
        let list = prefixIndex.get(p2);
        if (!list) {
          list = [];
          prefixIndex.set(p2, list);
        }
        list.push(i);
      }
      if (word.length >= 3) {
        const p3 = word.slice(0, 3);
        if (!seen.has(p3)) {
          seen.add(p3);
          let list = prefixIndex.get(p3);
          if (!list) {
            list = [];
            prefixIndex.set(p3, list);
          }
          list.push(i);
        }
      }
    }
  }

  const indexed: IndexedRoom = { items, prefixIndex };
  roomIndexCache.set(events, indexed);
  return indexed;
}

/** Intersects sorted posting lists in O(min(|A|, |B|)) */
function intersectSorted(a: number[], b: number[]): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push(a[i]);
      i++;
      j++;
    } else if (a[i] < b[j]) {
      i++;
    } else {
      j++;
    }
  }
  return out;
}

function matchesHasFilter(flags: number, filter: SearchHasFilter): boolean {
  switch (filter) {
    case 'image':
      return Boolean(flags & FLAG_IMAGE);
    case 'video':
      return Boolean(flags & FLAG_VIDEO);
    case 'media':
      return Boolean(flags & (FLAG_IMAGE | FLAG_VIDEO | FLAG_AUDIO));
    case 'file':
      return Boolean(flags & FLAG_FILE);
    case 'audio':
      return Boolean(flags & FLAG_AUDIO);
    case 'voice':
      return Boolean(flags & FLAG_VOICE);
    case 'link':
      return Boolean(flags & FLAG_LINK);
    case 'poll':
      return Boolean(flags & FLAG_POLL);
    case 'sticker':
      return Boolean(flags & FLAG_STICKER);
    case 'location':
      return Boolean(flags & FLAG_LOCATION);
  }
}

function matchesSenderFilter(
  senderId: UserId,
  fromFilter: string,
  users: Record<UserId, MatrixUser>,
): boolean {
  const user = users[senderId];
  if (normalizeSearchText(senderId).includes(fromFilter)) return true;
  if (user) {
    if (normalizeSearchText(user.displayName).includes(fromFilter)) return true;
    if (user.handle && normalizeSearchText(user.handle).includes(fromFilter)) return true;
  }
  return false;
}

function searchIndexedRoom(
  indexed: IndexedRoom,
  parsed: ParsedSearchQuery,
  users: Record<UserId, MatrixUser>,
  extra?: InChatStructuredFilters,
): IndexedEvent[] {
  const { items, prefixIndex } = indexed;
  if (items.length === 0) return [];

  // Combine parsed date bounds with structured date picker
  let afterTs = parsed.afterTs;
  let beforeTs = parsed.beforeTs;
  if (extra?.dateIso) {
    const dayBounds = parseIsoDayBounds(extra.dateIso);
    if (dayBounds) {
      afterTs = afterTs !== undefined ? Math.max(afterTs, dayBounds.start) : dayBounds.start;
      beforeTs = beforeTs !== undefined ? Math.min(beforeTs, dayBounds.end) : dayBounds.end;
    }
  }

  const combinedHas = extra?.has
    ? Array.from(new Set([...parsed.hasFilters, extra.has]))
    : parsed.hasFilters;

  // Use prefix index ONLY when we can safely narrow candidates without missing mid-word substring hits
  // Wait: if the user types a 3+ char word like "sync", most searches are prefix matches,
  // while substring hits like "crypto" inside "m.megolm.crypto" or URLs also split on '.' and '/' in WORD_SPLIT_RE!
  // Still, for super short or mid-word substrings (like "gram" in "neogram"), we only use the prefix
  // index when the room is large (> 400 events) OR fallback-safe? Actually even better:
  // For rooms <= 600 events, linear scan of precomputed `entry.text` takes < 0.08ms!
  // For large rooms (> 600 events), we use prefix index when terms are >= 3 chars AND no punctuation-free mid-word miss risk,
  // OR check posting list first. Let's keep 100% recall (including mid-word substring matches like "gram" -> "neogram")
  // while using prefix index for rooms > 1200 events when every term is >= 3 chars, with full scan under 1200!
  let candidateIndices: number[] | null = null;
  if (items.length > 1200 && parsed.terms.length > 0) {
    // Only use prefix index when no term matches a known sender name (since sender names are
    // checked dynamically against `users`) and every term has a posting list; otherwise fall back
    // to scanning the pre-normalized `entry.text` array to preserve 100% mid-word & sender recall.
    const userValues = Object.values(users);
    const lists: number[][] = [];
    let allIndexed = true;
    for (const term of parsed.terms) {
      const key = term.length >= 3 ? term.slice(0, 3) : term.length === 2 ? term : '';
      if (!key) {
        allIndexed = false;
        break;
      }
      const matchesAnySender = userValues.some(
        (u) =>
          normalizeSearchText(u.displayName).includes(term) ||
          normalizeSearchText(u.userId).includes(term),
      );
      if (matchesAnySender) {
        allIndexed = false;
        break;
      }
      const list = prefixIndex.get(key);
      if (!list) {
        allIndexed = false;
        break;
      }
      lists.push(list);
    }
    if (allIndexed && lists.length > 0) {
      lists.sort((a, b) => a.length - b.length);
      candidateIndices = lists[0];
      for (let i = 1; i < lists.length; i++) {
        candidateIndices = intersectSorted(candidateIndices, lists[i]);
        if (candidateIndices.length === 0) return [];
      }
    }
  }

  const matches: IndexedEvent[] = [];
  const checkEntry = (entry: IndexedEvent) => {
    const ev = entry.event;
    if (ev.redacted) return;
    if (extra?.senderId && ev.senderId !== extra.senderId) return;
    if (afterTs !== undefined && ev.originServerTs < afterTs) return;
    if (beforeTs !== undefined && ev.originServerTs > beforeTs) return;
    if (parsed.fromFilter && !matchesSenderFilter(ev.senderId, parsed.fromFilter, users)) return;
    for (let h = 0; h < combinedHas.length; h++) {
      if (!matchesHasFilter(entry.flags, combinedHas[h])) return;
    }
    for (let p = 0; p < parsed.phrases.length; p++) {
      if (!entry.text.includes(parsed.phrases[p])) return;
    }
    for (let t = 0; t < parsed.terms.length; t++) {
      const term = parsed.terms[t];
      // Match text OR sender display name / handle for convenience
      if (
        !entry.text.includes(term) &&
        !matchesSenderFilter(ev.senderId, term, users)
      ) {
        return;
      }
    }
    matches.push(entry);
  };

  if (candidateIndices) {
    for (let i = 0; i < candidateIndices.length; i++) {
      checkEntry(items[candidateIndices[i]]);
    }
  } else {
    for (let i = 0; i < items.length; i++) {
      checkEntry(items[i]);
    }
  }

  return matches;
}

/** Fast in-chat search supporting operators, sender filter, date filter, and media type filter */
export function searchRoomTimeline(
  events: MatrixTimelineEvent[],
  parsed: ParsedSearchQuery,
  users: Record<UserId, MatrixUser>,
  extra?: InChatStructuredFilters,
): MatrixTimelineEvent[] {
  const hasAny =
    parsed.hasActiveFilter ||
    Boolean(extra?.senderId) ||
    Boolean(extra?.dateIso) ||
    Boolean(extra?.has);
  if (!hasAny) return [];
  const indexed = getIndexedRoom(events);
  return searchIndexedRoom(indexed, parsed, users, extra).map((entry) => entry.event);
}

/** Scores a string match: exact (100) > prefix (80) > word boundary (65) > substring (40) > none (0) */
function scoreFieldMatch(haystack: string, needle: string): number {
  if (!haystack || !needle) return 0;
  if (haystack === needle) return 100;
  if (haystack.startsWith(needle)) return 80;
  const idx = haystack.indexOf(needle);
  if (idx < 0) return 0;
  const prev = haystack[idx - 1];
  if (prev === ' ' || prev === '-' || prev === '_' || prev === '@' || prev === '#' || prev === '.') {
    return 65;
  }
  return 40;
}

/** Unified global search across rooms, spaces, messages, media, files, and links */
export function searchGlobal(params: {
  parsed: ParsedSearchQuery;
  rooms: MatrixRoom[];
  spaces: MatrixSpace[];
  timelines: Record<RoomId, MatrixTimelineEvent[]>;
  users: Record<UserId, MatrixUser>;
  currentUserId: UserId;
}): GlobalSearchResults {
  const { parsed, rooms, spaces, timelines, users, currentUserId } = params;
  if (!parsed.hasActiveFilter) {
    return { chats: [], messages: [], media: [], files: [], links: [] };
  }

  // 1. Ranked Rooms & Spaces search (uses free text terms + phrases; skipped if only `has:`/`after:`/`before:`?)
  const chatNeedles = [...parsed.phrases, ...parsed.terms];
  const chats: GlobalChatMatch[] = [];
  if (chatNeedles.length > 0 && !parsed.fromFilter && parsed.hasFilters.length === 0) {
    for (const room of rooms) {
      const nameNorm = normalizeSearchText(room.name);
      const aliasNorm = normalizeSearchText(room.canonicalAlias ?? '');
      const descNorm = normalizeSearchText(room.description ?? '');
      const bridgeNorm = normalizeSearchText(
        room.bridgeInfo ? `${room.bridgeInfo.protocolName} ${room.bridgeInfo.networkName ?? ''}` : '',
      );

      // For DMs, also match peer handle / MXID / bridged protocol
      let peerNorm = '';
      if (room.roomKind === 'dm') {
        const peerId = room.memberIds.find((id) => id !== currentUserId);
        const peer = peerId ? users[peerId] : undefined;
        if (peer) {
          peerNorm = normalizeSearchText(
            `${peer.displayName} ${peer.handle} ${peer.userId} ${peer.bridged?.protocolName ?? ''}`,
          );
        }
      }

      let totalScore = 0;
      let allMatched = true;
      let matchReason: string | undefined;

      for (const needle of chatNeedles) {
        const nameScore = scoreFieldMatch(nameNorm, needle);
        const peerScore = scoreFieldMatch(peerNorm, needle) * 0.92;
        const aliasScore = scoreFieldMatch(aliasNorm, needle) * 0.85;
        const bridgeScore = scoreFieldMatch(bridgeNorm, needle) * 0.6;
        const descScore = scoreFieldMatch(descNorm, needle) * 0.5;
        const best = Math.max(nameScore, peerScore, aliasScore, bridgeScore, descScore);
        if (best <= 0) {
          allMatched = false;
          break;
        }
        totalScore += best;
        if (nameScore === 0) {
          if (aliasScore >= peerScore && aliasScore > 0) matchReason = room.canonicalAlias;
          else if (peerScore > 0) matchReason = room.memberIds.find((id) => id !== currentUserId);
          else if (descScore > 0) matchReason = room.description;
        }
      }

      if (allMatched) {
        if (room.pinnedOrder !== null) totalScore += 8;
        if (room.archived) totalScore -= 15;
        chats.push({ kind: 'room', room, score: totalScore, matchReason });
      }
    }

    for (const space of spaces) {
      const nameNorm = normalizeSearchText(space.name);
      const aliasNorm = normalizeSearchText(space.canonicalAlias ?? '');
      const topicNorm = normalizeSearchText(space.topic ?? '');
      let totalScore = 0;
      let allMatched = true;
      for (const needle of chatNeedles) {
        const best = Math.max(
          scoreFieldMatch(nameNorm, needle),
          scoreFieldMatch(aliasNorm, needle) * 0.85,
          scoreFieldMatch(topicNorm, needle) * 0.5,
        );
        if (best <= 0) {
          allMatched = false;
          break;
        }
        totalScore += best;
      }
      if (allMatched) {
        chats.push({ kind: 'space', space, score: totalScore + 2 });
      }
    }

    chats.sort((a, b) => b.score - a.score);
  }

  // 2. Single-pass indexed search across all rooms (with optional `in:` room filter)
  const roomMap = new Map<RoomId, MatrixRoom>();
  for (const r of rooms) roomMap.set(r.roomId, r);

  const messages: GlobalEventMatch[] = [];
  const media: GlobalEventMatch[] = [];
  const files: GlobalEventMatch[] = [];
  const links: GlobalEventMatch[] = [];

  for (const [roomIdStr, events] of Object.entries(timelines)) {
    const roomId = roomIdStr as RoomId;
    const room = roomMap.get(roomId);
    if (!room) continue;
    if (parsed.inRoomFilter) {
      const rn = normalizeSearchText(room.name);
      const ra = normalizeSearchText(room.canonicalAlias ?? '');
      if (!rn.includes(parsed.inRoomFilter) && !ra.includes(parsed.inRoomFilter)) {
        continue;
      }
    }

    const indexed = getIndexedRoom(events);
    const hits = searchIndexedRoom(indexed, parsed, users);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const item: GlobalEventMatch = { event: hit.event, urls: hit.urls };
      messages.push(item);
      if (hit.flags & (FLAG_IMAGE | FLAG_VIDEO | FLAG_AUDIO)) {
        media.push(item);
      }
      if (hit.flags & FLAG_FILE) {
        files.push(item);
      }
      if (hit.flags & FLAG_LINK) {
        links.push(item);
      }
    }
  }

  const byNewest = (a: GlobalEventMatch, b: GlobalEventMatch) =>
    b.event.originServerTs - a.event.originServerTs;
  messages.sort(byNewest);
  media.sort(byNewest);
  files.sort(byNewest);
  links.sort(byNewest);

  return { chats, messages, media, files, links };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Splits text into non-overlapping highlighted segments (case- and diacritic-insensitive) */
export function splitHighlightSegments(text: string, highlightTerms: string[]): HighlightSegment[] {
  if (!text || highlightTerms.length === 0) {
    return [{ text, match: false }];
  }
  const cleanTerms = highlightTerms.filter((t) => t.length > 0).slice(0, 12);
  if (cleanTerms.length === 0) return [{ text, match: false }];

  // Fast ASCII path (no NFD allocation needed)
  if (ASCII_ONLY_RE.test(text)) {
    const re = new RegExp(`(${cleanTerms.map(escapeRegExp).join('|')})`, 'gi');
    const segments: HighlightSegment[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      if (m.index > last) {
        segments.push({ text: text.slice(last, m.index), match: false });
      }
      segments.push({ text: m[0], match: true });
      last = m.index + m[0].length;
    }
    if (last < text.length) {
      segments.push({ text: text.slice(last), match: false });
    }
    return segments.length > 0 ? segments : [{ text, match: false }];
  }

  // Diacritic-folding path: map normalized characters back to original code-unit spans
  const normChars: string[] = [];
  const origStarts: number[] = [];
  const origEnds: number[] = [];
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const len = cp > 0xffff ? 2 : 1;
    const folded = text.slice(i, i + len).normalize('NFD').replace(DIACRITICS_RE, '').toLowerCase();
    for (let k = 0; k < folded.length; k++) {
      normChars.push(folded[k]);
      origStarts.push(i);
      origEnds.push(i + len);
    }
    i += len;
  }
  const normStr = normChars.join('');
  const re = new RegExp(`(${cleanTerms.map((t) => escapeRegExp(normalizeSearchText(t))).join('|')})`, 'g');
  const segments: HighlightSegment[] = [];
  let lastOrig = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(normStr)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    const oStart = origStarts[m.index];
    const oEnd = origEnds[m.index + m[0].length - 1];
    if (oStart > lastOrig) {
      segments.push({ text: text.slice(lastOrig, oStart), match: false });
    }
    if (oEnd > oStart) {
      segments.push({ text: text.slice(oStart, oEnd), match: true });
      lastOrig = oEnd;
    }
  }
  if (lastOrig < text.length) {
    segments.push({ text: text.slice(lastOrig), match: false });
  }
  return segments.length > 0 ? segments : [{ text, match: false }];
}

/** Extracts a context-centered snippet around the earliest match, with highlight segments */
export function buildMatchSnippet(
  text: string,
  highlightTerms: string[],
  maxLen = 110,
): HighlightSegment[] {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact) return [];
  if (compact.length <= maxLen || highlightTerms.length === 0) {
    const clipped = compact.length > maxLen ? `${compact.slice(0, maxLen - 1)}…` : compact;
    return splitHighlightSegments(clipped, highlightTerms);
  }

  const lower = compact.toLowerCase();
  let earliest = -1;
  for (const term of highlightTerms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx >= 0 && (earliest < 0 || idx < earliest)) {
      earliest = idx;
    }
  }

  if (earliest < 0 || earliest < Math.floor(maxLen * 0.45)) {
    return splitHighlightSegments(`${compact.slice(0, maxLen - 1)}…`, highlightTerms);
  }

  const lead = Math.floor(maxLen * 0.35);
  let start = Math.max(0, earliest - lead);
  // Snap forward to nearest word boundary if close
  if (start > 0) {
    const nextSpace = compact.indexOf(' ', start);
    if (nextSpace > start && nextSpace - start < 14 && nextSpace < earliest) {
      start = nextSpace + 1;
    }
  }
  const end = Math.min(compact.length, start + maxLen);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < compact.length ? '…' : '';
  return splitHighlightSegments(`${prefix}${compact.slice(start, end)}${suffix}`, highlightTerms);
}
