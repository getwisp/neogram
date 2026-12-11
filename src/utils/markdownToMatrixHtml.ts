import type { MatrixUser, UserId } from '../types/matrix';

export interface CompiledMatrixFormat {
  body: string;
  format?: 'org.matrix.custom.html';
  formattedBody?: string;
  mentionedUserIds?: UserId[];
  mentionRoom?: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isSafeHref(raw: string): boolean {
  const trimmed = raw.trim();
  return /^(https?:\/\/|mailto:|matrix:)/i.test(trimmed);
}

/**
 * Compiles Telegram-style Markdown into Matrix `org.matrix.custom.html` (`formatted_body`)
 * plus Matrix v1.7+ `m.mentions` user IDs.
 *
 * Supported syntax (matches Telegram Desktop / Web A + Element):
 * - ```lang ... ``` fenced code blocks
 * - `inline code`
 * - > blockquotes (multi-line grouped)
 * - **bold**, *italic*, _italic_ (word-boundary safe), __underline__, ~~strikethrough~~
 * - ||spoiler|| -> <span data-mx-spoiler>
 * - [label](https://...) masked links
 * - @user:server / @handle -> matrix.to mention pill + m.mentions
 */
export interface CustomEmoteRef {
  shortcode: string;
  mxcUrl?: string;
  url?: string;
}

export function compileTelegramMarkdownToMatrixHtml(
  rawText: string,
  roomUsers?: Record<UserId, MatrixUser>,
  roomMemberIds?: UserId[],
  customEmotes?: Record<string, CustomEmoteRef>
): CompiledMatrixFormat {
  if (!rawText) return { body: rawText };

  let hasFormatting = false;
  let mentionRoom = false;
  const mentionedSet = new Set<UserId>();
  const placeholders: string[] = [];

  const stash = (html: string): string => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `\u0000PH${idx}\u0000`;
  };

  // 1. Protect fenced code blocks ```lang\n...\n```
  let working = rawText.replace(/```([a-zA-Z0-9_+#.-]*)\r?\n([\s\S]*?)```/g, (_m, lang: string, code: string) => {
    hasFormatting = true;
    const cleanLang = lang.trim();
    const classAttr = cleanLang ? ` class="language-${escapeHtml(cleanLang)}"` : '';
    const trimmedCode = code.replace(/\r?\n$/, '');
    return stash(`<pre><code${classAttr}>${escapeHtml(trimmedCode)}</code></pre>`);
  });

  // Also handle single-line ```code```
  working = working.replace(/```([^\n`]+)```/g, (_m, code: string) => {
    hasFormatting = true;
    return stash(`<pre><code>${escapeHtml(code.trim())}</code></pre>`);
  });

  // 2. Protect inline `code`
  working = working.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    hasFormatting = true;
    return stash(`<code>${escapeHtml(code)}</code>`);
  });

  // Build lookup map for room member mentions (@user:server and @handle)
  const memberLookup = new Map<string, MatrixUser>();
  if (roomUsers) {
    const ids = roomMemberIds ?? (Object.keys(roomUsers) as UserId[]);
    for (const uid of ids) {
      const u = roomUsers[uid];
      if (!u) continue;
      memberLookup.set(uid.toLowerCase(), u);
      if (u.handle) {
        memberLookup.set(u.handle.toLowerCase(), u);
      }
      const localpart = uid.split(':')[0].toLowerCase();
      if (localpart) {
        memberLookup.set(localpart, u);
      }
    }
  }

  // Helper to format inline spans on a single text chunk (already escaped)
  const formatInline = (plain: string): string => {
    // Protect markdown links [label](url) BEFORE escaping so URLs aren't mangled
    const localStashed: string[] = [];
    const stashInline = (html: string) => {
      const idx = localStashed.length;
      localStashed.push(html);
      return `\u0001IL${idx}\u0001`;
    };

    let s = plain.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (full, label: string, url: string) => {
      if (!isSafeHref(url)) return full;
      hasFormatting = true;
      return stashInline(
        `<a href="${escapeHtml(url.trim())}">${escapeHtml(label)}</a>`
      );
    });

    // Escape remaining HTML entities
    s = escapeHtml(s);

    // Spoilers: ||hidden text|| (Telegram syntax -> Matrix data-mx-spoiler)
    s = s.replace(/\|\|([^|\n]+?)\|\|/g, (_m, inner: string) => {
      hasFormatting = true;
      return `<span data-mx-spoiler>${inner}</span>`;
    });

    // Bold: **text**
    s = s.replace(/\*\*([^\n*](?:[\s\S]*?[^\n*])?)\*\*/g, (_m, inner: string) => {
      hasFormatting = true;
      return `<strong>${inner}</strong>`;
    });

    // Underline: __text__ (Telegram uses __ for italic or underline; using __ for underline
    // gives users access to underline alongside *italic* / _italic_)
    s = s.replace(/__([^\n_](?:[\s\S]*?[^\n_])?)__/g, (_m, inner: string) => {
      hasFormatting = true;
      return `<u>${inner}</u>`;
    });

    // Strikethrough: ~~text~~
    s = s.replace(/~~([^\n~](?:[\s\S]*?[^\n~])?)~~/g, (_m, inner: string) => {
      hasFormatting = true;
      return `<s>${inner}</s>`;
    });

    // Italic: *text* (not preceded/followed by *)
    s = s.replace(/(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g, (_m, inner: string) => {
      hasFormatting = true;
      return `<em>${inner}</em>`;
    });

    // Italic: _text_ (word-boundary safe so snake_case_identifiers stay untouched)
    s = s.replace(/(?<![A-Za-z0-9_])_(?!\s)([^_\n]+?)(?<!\s)_(?![A-Za-z0-9_])/g, (_m, inner: string) => {
      hasFormatting = true;
      return `<em>${inner}</em>`;
    });

    // Room-wide mention: @room
    if (/(^|[\s(>])@room\b/.test(s)) {
      mentionRoom = true;
    }

    // Custom inline emotes: :shortcode: -> <img data-mx-emoticon src="mxc://...">
    if (customEmotes) {
      s = s.replace(/(^|[\s(>]):([A-Za-z0-9_+-]{2,32}):(?=$|[\s.,!?;:)<])/g, (full, prefix: string, code: string) => {
        const emote = customEmotes[code.toLowerCase()];
        const src = emote?.mxcUrl || emote?.url;
        if (!emote || !src) return full;
        hasFormatting = true;
        const alt = `:${emote.shortcode}:`;
        return `${prefix}<img data-mx-emoticon src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" title="${escapeHtml(alt)}" height="32" />`;
      });
    }

    // Mentions: @user:server or @handle matching room members
    if (memberLookup.size > 0) {
      s = s.replace(/(^|[\s(>])(@[A-Za-z0-9._=-]+(?::[A-Za-z0-9.-]+)?)/g, (full, prefix: string, token: string) => {
        const matched = memberLookup.get(token.toLowerCase());
        if (!matched) return full;
        hasFormatting = true;
        mentionedSet.add(matched.userId);
        const href = `https://matrix.to/#/${encodeURIComponent(matched.userId)}`;
        return `${prefix}<a href="${href}">${escapeHtml(matched.displayName)}</a>`;
      });
    }

    // Restore inline stashed links
    // eslint-disable-next-line no-control-regex -- \u0001 is the sentinel around each stashed link
    s = s.replace(/\u0001IL(\d+)\u0001/g, (_m, i: string) => localStashed[Number(i)] ?? '');
    return s;
  };

  // 3. Line-level blocks: blockquotes (`> `) and unordered/ordered lists
  const lines = working.split(/\r?\n/);
  const outBlocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blockquote group
    if (/^>\s?/.test(line)) {
      hasFormatting = true;
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(formatInline(lines[i].replace(/^>\s?/, '')));
        i += 1;
      }
      outBlocks.push(`<blockquote>${quoteLines.join('<br>')}</blockquote>`);
      continue;
    }

    // Unordered list (2+ consecutive `- ` lines, or single `- ` followed by text on multiline message)
    if (/^[-•]\s+\S/.test(line) && (lines.length > 1)) {
      const items: string[] = [];
      let j = i;
      while (j < lines.length && /^[-•]\s+\S/.test(lines[j])) {
        items.push(`<li>${formatInline(lines[j].replace(/^[-•]\s+/, ''))}</li>`);
        j += 1;
      }
      if (items.length >= 2) {
        hasFormatting = true;
        outBlocks.push(`<ul>${items.join('')}</ul>`);
        i = j;
        continue;
      }
    }

    // Ordered list (2+ consecutive `1. ` lines)
    if (/^\d+\.\s+\S/.test(line) && lines.length > 1) {
      const items: string[] = [];
      let j = i;
      while (j < lines.length && /^\d+\.\s+\S/.test(lines[j])) {
        items.push(`<li>${formatInline(lines[j].replace(/^\d+\.\s+/, ''))}</li>`);
        j += 1;
      }
      if (items.length >= 2) {
        hasFormatting = true;
        outBlocks.push(`<ol>${items.join('')}</ol>`);
        i = j;
        continue;
      }
    }

    outBlocks.push(formatInline(line));
    i += 1;
  }

  // Join non-block lines with <br>, but avoid stray <br> directly around block tags
  let html = '';
  for (let idx = 0; idx < outBlocks.length; idx += 1) {
    const cur = outBlocks[idx];
    if (idx > 0) {
      const prev = outBlocks[idx - 1];
      // eslint-disable-next-line no-control-regex -- \u0000 is the sentinel around each code placeholder
      const prevIsBlock = /^<(blockquote|ul|ol)/.test(prev) || /^\u0000PH\d+\u0000$/.test(prev);
      // eslint-disable-next-line no-control-regex -- same code-placeholder sentinel
      const curIsBlock = /^<(blockquote|ul|ol)/.test(cur) || /^\u0000PH\d+\u0000$/.test(cur);
      if (!prevIsBlock && !curIsBlock) {
        html += '<br>';
      }
    }
    html += cur;
  }

  // Restore code placeholders
  // eslint-disable-next-line no-control-regex -- \u0000 is the sentinel around each code placeholder
  html = html.replace(/\u0000PH(\d+)\u0000/g, (_m, idx: string) => placeholders[Number(idx)] ?? '');

  if (!hasFormatting) {
    return {
      body: rawText,
      mentionedUserIds: mentionedSet.size > 0 ? Array.from(mentionedSet) : undefined,
      mentionRoom: mentionRoom || undefined,
    };
  }

  return {
    body: rawText,
    format: 'org.matrix.custom.html',
    formattedBody: html,
    mentionedUserIds: mentionedSet.size > 0 ? Array.from(mentionedSet) : undefined,
    mentionRoom: mentionRoom || undefined,
  };
}
