import type { MessageContact, MessageLinkPreview, UserId } from '../types/matrix';
import { parseTelegramStickerLink } from '../services/telegramStickers';

export type SmartEmbed =
  | {
      kind: 'youtube';
      url: string;
      videoId: string;
      thumbnailUrl: string;
      embedUrl: string;
      isShorts: boolean;
    }
  | {
      kind: 'telegram_pack';
      url: string;
      shortName: string;
      packKind: 'stickers' | 'emoji';
    }
  | {
      kind: 'matrix_to';
      url: string;
      targetKind: 'user' | 'room';
      targetId: string;
      /** Set on permalinks, which carry the event after the room */
      eventId?: string;
      /** `via` servers from the link; needed to reach rooms the user's homeserver is not in */
      viaServers?: string[];
    }
  | {
      kind: 'github';
      url: string;
      owner: string;
      repo: string;
      itemKind?: 'issue' | 'pull' | 'commit' | 'repo';
      itemRef?: string;
    };

/**
 * Extracts `com.beeper.linkpreviews` (used by Beeper, mautrix-telegram, mautrix-whatsapp, mautrix-signal)
 * or `org.matrix.msc1767` / `matrix:link_preview` entries from a raw Matrix event content object.
 */
export function parseBeeperLinkPreviews(
  content: Record<string, unknown>
): MessageLinkPreview[] | undefined {
  const rawList = content['com.beeper.linkpreviews'];
  if (!Array.isArray(rawList) || rawList.length === 0) return undefined;

  const previews: MessageLinkPreview[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const url =
      (typeof obj.matched_url === 'string' && obj.matched_url) ||
      (typeof obj['og:url'] === 'string' && obj['og:url']) ||
      '';
    if (!url || !/^https?:\/\//i.test(url)) continue;

    const title = typeof obj['og:title'] === 'string' ? obj['og:title'].trim() : undefined;
    const description =
      typeof obj['og:description'] === 'string' ? obj['og:description'].trim() : undefined;
    const siteName =
      typeof obj['og:site_name'] === 'string' ? obj['og:site_name'].trim() : undefined;
    const rawImg = typeof obj['og:image'] === 'string' ? obj['og:image'].trim() : undefined;
    const imageMxcUrl = rawImg && rawImg.startsWith('mxc://') ? rawImg : undefined;
    const imageUrl = rawImg && /^https?:\/\//i.test(rawImg) ? rawImg : undefined;
    const imageWidth =
      typeof obj['og:image:width'] === 'number' ? obj['og:image:width'] : undefined;
    const imageHeight =
      typeof obj['og:image:height'] === 'number' ? obj['og:image:height'] : undefined;

    if (!title && !description && !imageMxcUrl && !imageUrl) continue;

    previews.push({
      url,
      title,
      description,
      siteName,
      imageMxcUrl,
      imageUrl,
      imageWidth,
      imageHeight,
    });
    if (previews.length >= 2) break;
  }

  return previews.length > 0 ? previews : undefined;
}

const URL_RE = /https?:\/\/[^\s<>()]+/gi;
const MATRIX_URI_RE = /\bmatrix:(r|roomid|u)\/([^\s<>()?]+)(?:\?[^\s<>()]*)?/i;
const BARE_ROOM_ALIAS_RE = /(?:^|[\s(\[{—–-])(#[A-Za-z0-9._=/-]+:[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?::\d{2,5})?)/;

/**
 * Extracts a single client-side rich embed from URLs or Matrix room aliases inside message text
 * (YouTube, Telegram sticker packs, matrix.to / matrix: / #room:server previews, GitHub repos/PRs/issues).
 */
export function extractSmartEmbed(text: string): SmartEmbed | null {
  if (!text) return null;

  // 1. Telegram sticker/emoji pack link (works even without https://)
  const tgPack = parseTelegramStickerLink(text);
  if (tgPack) {
    return {
      kind: 'telegram_pack',
      url: tgPack.canonicalUrl,
      shortName: tgPack.shortName,
      packKind: tgPack.kind,
    };
  }

  const urls = text.match(URL_RE) ?? [];

  for (const rawUrl of urls) {
    const cleanUrl = rawUrl.replace(/[.,!?;:]+$/, '');
    let parsed: URL;
    try {
      parsed = new URL(cleanUrl);
    } catch {
      continue;
    }

    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();

    // 2. YouTube (watch, youtu.be, shorts)
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
      let videoId: string | null = null;
      let isShorts = false;
      if (host === 'youtu.be') {
        videoId = parsed.pathname.split('/').filter(Boolean)[0] ?? null;
      } else if (parsed.pathname === '/watch') {
        videoId = parsed.searchParams.get('v');
      } else if (parsed.pathname.startsWith('/shorts/')) {
        videoId = parsed.pathname.split('/')[2] ?? null;
        isShorts = true;
      }
      if (videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        return {
          kind: 'youtube',
          url: cleanUrl,
          videoId,
          thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0`,
          isShorts,
        };
      }
    }

    // 3. matrix.to room/user links
    if (host === 'matrix.to' && parsed.hash.startsWith('#/')) {
      try {
        // `#/<room-or-user>[/<event>][?via=…]`: permalinks to a message put the event after the room
        const hashParts = parsed.hash.slice(2).split('?');
        const [rawTarget, ...rest] = decodeURIComponent(hashParts[0]).split('/');
        const eventId = rest.find((part) => part.startsWith('$'));
        const viaServers = (hashParts[1] ? new URLSearchParams(hashParts[1]) : new URLSearchParams())
          .getAll('via')
          .filter(Boolean);
        if (rawTarget.startsWith('@') && rawTarget.includes(':')) {
          return {
            kind: 'matrix_to',
            url: cleanUrl,
            targetKind: 'user',
            targetId: rawTarget,
          };
        }
        if ((rawTarget.startsWith('#') || rawTarget.startsWith('!')) && rawTarget.includes(':')) {
          return {
            kind: 'matrix_to',
            url: cleanUrl,
            targetKind: 'room',
            targetId: rawTarget,
            eventId,
            viaServers,
          };
        }
      } catch {
        // ignore malformed URI encoding
      }
    }

    // 4. GitHub repo / PR / issue / commit
    if (host === 'github.com') {
      const segs = parsed.pathname.split('/').filter(Boolean);
      if (segs.length >= 2 && !['features', 'explore', 'topics', 'settings', 'orgs'].includes(segs[0])) {
        const [owner, repo, sub, ref] = segs;
        if (sub === 'issues' && ref && /^\d+$/.test(ref)) {
          return {
            kind: 'github',
            url: cleanUrl,
            owner,
            repo,
            itemKind: 'issue',
            itemRef: `#${ref}`,
          };
        }
        if (sub === 'pull' && ref && /^\d+$/.test(ref)) {
          return {
            kind: 'github',
            url: cleanUrl,
            owner,
            repo,
            itemKind: 'pull',
            itemRef: `PR #${ref}`,
          };
        }
        if (sub === 'commit' && ref && /^[0-9a-f]{7,40}$/i.test(ref)) {
          return {
            kind: 'github',
            url: cleanUrl,
            owner,
            repo,
            itemKind: 'commit',
            itemRef: ref.slice(0, 7),
          };
        }
        return {
          kind: 'github',
          url: cleanUrl,
          owner,
          repo,
          itemKind: 'repo',
        };
      }
    }
  }

  // 5. Matrix URI scheme (matrix:r/room:server, matrix:roomid/id:server, matrix:u/user:server)
  const mxUriMatch = MATRIX_URI_RE.exec(text);
  if (mxUriMatch) {
    const sigilKind = mxUriMatch[1].toLowerCase();
    const rawId = decodeURIComponent(mxUriMatch[2]).replace(/[.,!?;:]+$/, '');
    if (rawId.includes(':')) {
      const prefix = sigilKind === 'u' ? '@' : sigilKind === 'roomid' ? '!' : '#';
      const targetId = rawId.startsWith(prefix) ? rawId : `${prefix}${rawId}`;
      return {
        kind: 'matrix_to',
        url: `https://matrix.to/#/${encodeURIComponent(targetId)}`,
        targetKind: sigilKind === 'u' ? 'user' : 'room',
        targetId,
      };
    }
  }

  // 6. Bare Matrix room alias (e.g. `#matrix:matrix.org` or `#room:homeserver.com`)
  const textWithoutHttpUrls = text.replace(URL_RE, ' ');
  const aliasMatch = BARE_ROOM_ALIAS_RE.exec(textWithoutHttpUrls);
  if (aliasMatch) {
    const alias = aliasMatch[1].replace(/[.,!?;:]+$/, '');
    return {
      kind: 'matrix_to',
      url: `https://matrix.to/#/${encodeURIComponent(alias)}`,
      targetKind: 'room',
      targetId: alias,
    };
  }

  return null;
}

/**
 * Parses a standard vCard (BEGIN:VCARD ... END:VCARD) into a MessageContact.
 * Works with Telegram/WhatsApp/Signal bridged vCard messages and `.vcf` payloads.
 */
export function parseVCardContact(rawText: string): MessageContact | null {
  if (!rawText || !/BEGIN:VCARD/i.test(rawText)) return null;
  const lines = rawText.replace(/\r\n[ \t]/g, '').split(/\r?\n/);

  let fn = '';
  let nFallback = '';
  let phone: string | undefined;
  let email: string | undefined;
  let org: string | undefined;
  let note: string | undefined;
  let userId: UserId | undefined;

  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const keyPart = line.slice(0, colon).toUpperCase();
    const val = line.slice(colon + 1).trim();
    if (!val) continue;

    if (keyPart === 'FN' || keyPart.startsWith('FN;')) {
      fn = val;
    } else if (keyPart === 'N' || keyPart.startsWith('N;')) {
      const parts = val.split(';').filter(Boolean);
      if (parts.length >= 2) nFallback = `${parts[1]} ${parts[0]}`.trim();
      else if (parts.length === 1) nFallback = parts[0];
    } else if ((keyPart === 'TEL' || keyPart.startsWith('TEL;')) && !phone) {
      phone = val.replace(/^tel:/i, '');
    } else if ((keyPart === 'EMAIL' || keyPart.startsWith('EMAIL;')) && !email) {
      email = val;
    } else if ((keyPart === 'ORG' || keyPart.startsWith('ORG;')) && !org) {
      org = val.replace(/;+/g, ' ').trim();
    } else if ((keyPart === 'NOTE' || keyPart.startsWith('NOTE;')) && !note) {
      note = val;
    } else if (
      (keyPart.startsWith('X-MATRIX') || keyPart.startsWith('IMPP')) &&
      val.includes('@') &&
      val.includes(':')
    ) {
      const clean = val.replace(/^matrix:(?:u\/)?/i, '');
      const normalized = clean.startsWith('@') ? clean : `@${clean}`;
      if (/^@[^:\s]+:[^\s]+$/.test(normalized)) {
        userId = normalized as UserId;
      }
    }
  }

  const displayName = fn || nFallback;
  if (!displayName) return null;

  return {
    displayName,
    phone,
    email,
    userId,
    organization: org,
    note,
    vcard: rawText,
  };
}

/** Builds an interoperable vCard 3.0 string from a MessageContact for `.vcf` downloads & fallbacks */
export function buildVCardString(contact: MessageContact): string {
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${contact.displayName}`,
  ];
  if (contact.phone) lines.push(`TEL;TYPE=CELL:${contact.phone}`);
  if (contact.email) lines.push(`EMAIL:${contact.email}`);
  if (contact.organization) lines.push(`ORG:${contact.organization}`);
  if (contact.userId) lines.push(`X-MATRIX:${contact.userId}`);
  if (contact.note) lines.push(`NOTE:${contact.note}`);
  lines.push('END:VCARD');
  return lines.join('\r\n');
}
