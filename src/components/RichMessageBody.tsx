import { useMemo, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import type { MatrixUser, UserId } from '../types/matrix';
import { tokenizeCode } from '../utils/codeHighlight';
import { splitHighlightSegments } from '../utils/searchEngine';
import { MatrixStickerImage } from './MatrixStickerImage';
import { MatrixRoomPill } from './MatrixRoomPill';

interface RichMessageBodyProps {
  body: string;
  format?: 'org.matrix.custom.html';
  formattedBody?: string;
  users: Record<UserId, MatrixUser>;
  currentUserId?: UserId;
  highlightTerms?: string[];
  onTagClick?: (tag: string) => void;
  onCopyCode?: (text: string) => void;
  onMentionUserClick?: (userId: UserId) => void;
}

function renderHighlightedText(text: string, keyPrefix: string, highlightTerms?: string[]): ReactNode {
  if (!highlightTerms || highlightTerms.length === 0 || !text) return text;
  const segments = splitHighlightSegments(text, highlightTerms);
  if (segments.length === 1 && !segments[0].match) return text;
  return segments.map((seg, i) =>
    seg.match ? (
      <mark key={`${keyPrefix}-hl-${i}`} className="search-highlight">
        {seg.text}
      </mark>
    ) : (
      seg.text
    ),
  );
}

function SpoilerSpan({ reason, children }: { reason?: string; children: ReactNode }) {
  const [revealed, setRevealed] = useState(false);

  return (
    <span
      role="button"
      tabIndex={0}
      className={`mx-spoiler ${revealed ? 'revealed' : 'hidden'}`}
      title={
        revealed
          ? 'Click to hide spoiler'
          : reason
          ? `Spoiler (${reason}) — click to reveal`
          : 'Spoiler — click to reveal'
      }
      onClick={(e) => {
        e.stopPropagation();
        setRevealed((v) => !v);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          setRevealed((v) => !v);
        }
      }}
    >
      {!revealed && reason ? (
        <>
          <span className="mx-spoiler-reason">{reason}</span>
          <span className="mx-spoiler-inner">{children}</span>
        </>
      ) : (
        <span className="mx-spoiler-inner">{children}</span>
      )}
    </span>
  );
}

function CodeBlock({
  code,
  language,
  onCopy,
}: {
  code: string;
  language?: string;
  onCopy?: (text: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const tokens = useMemo(() => tokenizeCode(code, language), [code, language]);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code);
    onCopy?.(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="mx-codeblock" onClick={(e) => e.stopPropagation()}>
      <div className="mx-codeblock-bar">
        <span className="mx-codeblock-lang">{language || 'code'}</span>
        <button
          type="button"
          className="mx-codeblock-copy"
          onClick={handleCopy}
          title="Copy code"
          aria-label="Copy code block"
        >
          {copied ? (
            <>
              <Check size={12} /> Copied
            </>
          ) : (
            <>
              <Copy size={12} /> Copy
            </>
          )}
        </button>
      </div>
      <pre>
        <code>
          {tokens.map((tok, i) =>
            tok.kind === 'plain' ? (
              tok.text
            ) : (
              <span key={i} className={`tok-${tok.kind}`}>
                {tok.text}
              </span>
            )
          )}
        </code>
      </pre>
    </div>
  );
}

function isSafeColor(val: string | null): string | undefined {
  if (!val) return undefined;
  const clean = val.trim();
  return /^#[0-9a-f]{3,6}$/i.test(clean) ? clean : undefined;
}

function isSafeUrl(href: string | null): string | undefined {
  if (!href) return undefined;
  const clean = href.trim();
  if (/^(https?:\/\/|mailto:|matrix:)/i.test(clean)) return clean;
  return undefined;
}

function parseMatrixToTarget(href: string): { kind: 'user' | 'room'; id: string } | null {
  const m = /^https?:\/\/matrix\.to\/#\/([^?]+)/i.exec(href);
  if (!m) return null;
  try {
    const decoded = decodeURIComponent(m[1]);
    if (decoded.startsWith('@')) return { kind: 'user', id: decoded };
    if (decoded.startsWith('#') || decoded.startsWith('!')) return { kind: 'room', id: decoded };
  } catch {
    return null;
  }
  return null;
}

function renderMentionToken(
  token: string,
  key: string,
  users: Record<UserId, MatrixUser>,
  currentUserId?: UserId,
  onMentionUserClick?: (userId: UserId) => void
): ReactNode {
  const lower = token.toLowerCase();
  if (lower === '@room') {
    return (
      <span key={key} className="mx-mention-pill room" title="Room-wide mention">
        @room
      </span>
    );
  }
  let matchedUser: MatrixUser | undefined = users[token as UserId];
  if (!matchedUser) {
    matchedUser = Object.values(users).find(
      (u) =>
        u.userId.toLowerCase() === lower ||
        u.handle?.toLowerCase() === lower ||
        u.userId.split(':')[0].toLowerCase() === lower
    );
  }
  const isMe = Boolean(
    currentUserId &&
      (matchedUser?.userId === currentUserId ||
        lower === currentUserId.toLowerCase() ||
        lower === currentUserId.split(':')[0].toLowerCase())
  );
  if (matchedUser && onMentionUserClick) {
    return (
      <button
        key={key}
        type="button"
        className={`mx-mention-pill ${isMe ? 'mine' : ''}`}
        title={`${matchedUser.userId} — view profile`}
        onClick={(e) => {
          e.stopPropagation();
          onMentionUserClick(matchedUser!.userId);
        }}
      >
        @{matchedUser.displayName}
      </button>
    );
  }
  return (
    <span key={key} className={`mx-mention-pill ${isMe ? 'mine' : ''}`}>
      {token}
    </span>
  );
}

/** Linkifies plain text nodes (URLs, @mentions, #tags) without touching existing HTML tags */
function linkifyPlainText(
  text: string,
  keyPrefix: string,
  users: Record<UserId, MatrixUser>,
  currentUserId?: UserId,
  onTagClick?: (tag: string) => void,
  onMentionUserClick?: (userId: UserId) => void,
  highlightTerms?: string[],
): ReactNode[] {
  const tokenRe =
    /(https?:\/\/[^\s<>]+|@[a-zA-Z0-9._=-]+(?::[a-zA-Z0-9.-]+)?|#[a-zA-Z0-9._=-]+:[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?::\d{2,5})?|#[a-zA-Z0-9_-]+)/g;
  const parts: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(renderHighlightedText(text.slice(last, match.index), `${keyPrefix}-t-${idx++}`, highlightTerms));
    }
    const token = match[0];
    if (token.startsWith('http://') || token.startsWith('https://')) {
      parts.push(
        <a
          key={`${keyPrefix}-u-${idx++}`}
          href={token}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(e) => e.stopPropagation()}
        >
          {renderHighlightedText(token, `${keyPrefix}-ul-${idx}`, highlightTerms)}
        </a>
      );
    } else if (token.startsWith('@')) {
      parts.push(
        renderMentionToken(token, `${keyPrefix}-m-${idx++}`, users, currentUserId, onMentionUserClick)
      );
    } else if (token.startsWith('#') && token.includes(':')) {
      parts.push(
        <span key={`${keyPrefix}-r-${idx++}`} className="mx-mention-pill" title={token}>
          {renderHighlightedText(token, `${keyPrefix}-rl-${idx}`, highlightTerms)}
        </span>
      );
    } else if (token.startsWith('#')) {
      parts.push(
        <button
          key={`${keyPrefix}-t-${idx++}`}
          type="button"
          className="inline-tag"
          onClick={(e) => {
            e.stopPropagation();
            onTagClick?.(token);
          }}
        >
          {renderHighlightedText(token, `${keyPrefix}-tl-${idx}`, highlightTerms)}
        </button>
      );
    }
    last = match.index + token.length;
  }

  if (last < text.length) {
    parts.push(renderHighlightedText(text.slice(last), `${keyPrefix}-end`, highlightTerms));
  }
  return parts;
}

/** Fallback renderer for plain `m.text` without `formatted_body` */
function renderPlainInline(
  text: string,
  keyPrefix: string,
  users: Record<UserId, MatrixUser>,
  currentUserId?: UserId,
  onTagClick?: (tag: string) => void,
  onMentionUserClick?: (userId: UserId) => void,
  highlightTerms?: string[],
): ReactNode[] {
  const tokenRe =
    /(\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\|\|[^|]+\|\||`[^`]+`|https?:\/\/[^\s]+|@[a-zA-Z0-9._=-]+(?::[a-zA-Z0-9.-]+)?|#[a-zA-Z0-9._=-]+:[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?::\d{2,5})?|#[a-zA-Z0-9_-]+)/g;
  const parts: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(renderHighlightedText(text.slice(last, match.index), `${keyPrefix}-p-${idx++}`, highlightTerms));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`${keyPrefix}-b-${idx++}`}>
          {renderHighlightedText(token.slice(2, -2), `${keyPrefix}-bl-${idx}`, highlightTerms)}
        </strong>
      );
    } else if (token.startsWith('__') && token.endsWith('__')) {
      parts.push(
        <u key={`${keyPrefix}-u-${idx++}`}>
          {renderHighlightedText(token.slice(2, -2), `${keyPrefix}-ul-${idx}`, highlightTerms)}
        </u>
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      parts.push(
        <s key={`${keyPrefix}-s-${idx++}`}>
          {renderHighlightedText(token.slice(2, -2), `${keyPrefix}-sl-${idx}`, highlightTerms)}
        </s>
      );
    } else if (token.startsWith('||') && token.endsWith('||')) {
      parts.push(<SpoilerSpan key={`${keyPrefix}-sp-${idx++}`}>{token.slice(2, -2)}</SpoilerSpan>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code key={`${keyPrefix}-c-${idx++}`}>
          {renderHighlightedText(token.slice(1, -1), `${keyPrefix}-cl-${idx}`, highlightTerms)}
        </code>
      );
    } else if (token.startsWith('http://') || token.startsWith('https://')) {
      parts.push(
        <a
          key={`${keyPrefix}-a-${idx++}`}
          href={token}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(e) => e.stopPropagation()}
        >
          {renderHighlightedText(token, `${keyPrefix}-al-${idx}`, highlightTerms)}
        </a>
      );
    } else if (token.startsWith('@')) {
      parts.push(
        renderMentionToken(token, `${keyPrefix}-m-${idx++}`, users, currentUserId, onMentionUserClick)
      );
    } else if (token.startsWith('#') && token.includes(':')) {
      parts.push(
        <span key={`${keyPrefix}-r-${idx++}`} className="mx-mention-pill" title={token}>
          {renderHighlightedText(token, `${keyPrefix}-rl-${idx}`, highlightTerms)}
        </span>
      );
    } else if (token.startsWith('#')) {
      parts.push(
        <button
          key={`${keyPrefix}-t-${idx++}`}
          type="button"
          className="inline-tag"
          onClick={(e) => {
            e.stopPropagation();
            onTagClick?.(token);
          }}
        >
          {renderHighlightedText(token, `${keyPrefix}-tl-${idx}`, highlightTerms)}
        </button>
      );
    }
    last = match.index + token.length;
  }

  if (last < text.length) {
    parts.push(renderHighlightedText(text.slice(last), `${keyPrefix}-end`, highlightTerms));
  }
  return parts;
}

function renderPlainFallback(
  text: string,
  users: Record<UserId, MatrixUser>,
  currentUserId?: UserId,
  onTagClick?: (tag: string) => void,
  onMentionUserClick?: (userId: UserId) => void,
  onCopyCode?: (code: string) => void,
  highlightTerms?: string[],
): ReactNode[] {
  if (!text.includes('```')) {
    return renderPlainInline(text, 'p', users, currentUserId, onTagClick, onMentionUserClick, highlightTerms);
  }
  const fenceRe = /```([a-zA-Z0-9_+#.-]*)\r?\n([\s\S]*?)```/g;
  const parts: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let blockIdx = 0;

  while ((match = fenceRe.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(
        ...renderPlainInline(
          text.slice(last, match.index),
          `p${blockIdx}`,
          users,
          currentUserId,
          onTagClick,
          onMentionUserClick,
          highlightTerms,
        )
      );
    }
    const lang = match[1]?.trim() || undefined;
    const rawCode = match[2].replace(/\r?\n$/, '');
    parts.push(
      <CodeBlock key={`cb-${blockIdx++}`} code={rawCode} language={lang} onCopy={onCopyCode} />
    );
    last = match.index + match[0].length;
  }

  if (last < text.length) {
    parts.push(
      ...renderPlainInline(
        text.slice(last),
        `p${blockIdx}`,
        users,
        currentUserId,
        onTagClick,
        onMentionUserClick,
        highlightTerms,
      )
    );
  }
  return parts;
}

/**
 * Safely converts Matrix `org.matrix.custom.html` (`formatted_body`) into React elements
 * using DOMParser + strict tag/attribute allowlist (no dangerouslySetInnerHTML).
 */
export function RichMessageBody({
  body,
  format,
  formattedBody,
  users,
  currentUserId,
  highlightTerms,
  onTagClick,
  onCopyCode,
  onMentionUserClick,
}: RichMessageBodyProps) {
  const rendered = useMemo<ReactNode>(() => {
    if (format !== 'org.matrix.custom.html' || !formattedBody) {
      return renderPlainFallback(
        body,
        users,
        currentUserId,
        onTagClick,
        onMentionUserClick,
        onCopyCode,
        highlightTerms,
      );
    }

    if (typeof DOMParser === 'undefined') {
      return renderPlainFallback(
        body,
        users,
        currentUserId,
        onTagClick,
        onMentionUserClick,
        onCopyCode,
        highlightTerms,
      );
    }

    const doc = new DOMParser().parseFromString(formattedBody, 'text/html');

    const convertNode = (node: ChildNode, path: string, insideLink = false): ReactNode => {
      if (node.nodeType === Node.TEXT_NODE) {
        const txt = node.textContent ?? '';
        if (!txt) return null;
        return insideLink
          ? renderHighlightedText(txt, path, highlightTerms)
          : linkifyPlainText(txt, path, users, currentUserId, onTagClick, onMentionUserClick, highlightTerms);
      }

      if (node.nodeType !== Node.ELEMENT_NODE) return null;
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();

      // Strip Matrix HTML reply fallback blocks (we render our own Telegram reply bar)
      if (tag === 'mx-reply') return null;
      // Reject active/dangerous tags completely
      if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' || tag === 'embed') {
        return null;
      }

      const children = Array.from(el.childNodes).map((c, i) =>
        convertNode(c, `${path}-${i}`, insideLink || tag === 'a')
      );

      switch (tag) {
        case 'br':
          return <br key={path} />;
        case 'hr':
          return <hr key={path} className="mx-hr" />;
        case 'strong':
        case 'b':
          return <strong key={path}>{children}</strong>;
        case 'em':
        case 'i':
          return <em key={path}>{children}</em>;
        case 'u':
          return <u key={path}>{children}</u>;
        case 's':
        case 'del':
        case 'strike':
          return <s key={path}>{children}</s>;
        case 'sup':
          return <sup key={path}>{children}</sup>;
        case 'sub':
          return <sub key={path}>{children}</sub>;
        case 'code':
          return <code key={path}>{children}</code>;
        case 'pre': {
          const codeEl = el.querySelector('code');
          const langMatch = codeEl?.className.match(/language-([a-zA-Z0-9_+#.-]+)/);
          const rawCode = (codeEl?.textContent ?? el.textContent ?? '').replace(/\n$/, '');
          return (
            <CodeBlock
              key={path}
              code={rawCode}
              language={langMatch?.[1]}
              onCopy={onCopyCode}
            />
          );
        }
        case 'blockquote':
          return (
            <blockquote key={path} className="mx-blockquote">
              {children}
            </blockquote>
          );
        case 'p':
        case 'div':
          return (
            <div key={path} className="mx-para">
              {children}
            </div>
          );
        case 'h1':
        case 'h2':
        case 'h3':
        case 'h4':
        case 'h5':
        case 'h6':
          return (
            <div key={path} className={`mx-heading mx-${tag}`}>
              {children}
            </div>
          );
        case 'ul':
          return (
            <ul key={path} className="mx-list">
              {children}
            </ul>
          );
        case 'ol': {
          const startAttr = el.getAttribute('start');
          const start = startAttr ? Number(startAttr) : undefined;
          return (
            <ol key={path} className="mx-list" start={Number.isFinite(start) ? start : undefined}>
              {children}
            </ol>
          );
        }
        case 'li':
          return <li key={path}>{children}</li>;
        case 'span':
        case 'font': {
          const hasSpoiler = el.hasAttribute('data-mx-spoiler');
          const fg = isSafeColor(el.getAttribute('data-mx-color') ?? el.getAttribute('color'));
          const bg = isSafeColor(el.getAttribute('data-mx-bg-color'));
          const style = fg || bg ? { color: fg, backgroundColor: bg } : undefined;
          const inner = style ? (
            <span key={path} style={style}>
              {children}
            </span>
          ) : (
            <span key={path}>{children}</span>
          );
          if (hasSpoiler) {
            const reason = el.getAttribute('data-mx-spoiler') || undefined;
            return (
              <SpoilerSpan key={path} reason={reason}>
                {inner}
              </SpoilerSpan>
            );
          }
          return inner;
        }
        case 'a': {
          const safeHref = isSafeUrl(el.getAttribute('href'));
          if (!safeHref) return <span key={path}>{children}</span>;
          const mxTarget = parseMatrixToTarget(safeHref);
          if (mxTarget) {
            const label =
              mxTarget.kind === 'user'
                ? users[mxTarget.id as UserId]?.displayName || el.textContent || mxTarget.id
                : el.textContent || mxTarget.id;
            const formattedLabel =
              mxTarget.kind === 'user' && !label.startsWith('@') ? `@${label}` : label;
            if (mxTarget.kind === 'user' && onMentionUserClick) {
              const isMe = Boolean(currentUserId && mxTarget.id === currentUserId);
              return (
                <button
                  key={path}
                  type="button"
                  className={`mx-mention-pill ${isMe ? 'mine' : ''}`}
                  title={`${mxTarget.id} — view profile`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onMentionUserClick(mxTarget.id as UserId);
                  }}
                >
                  {formattedLabel}
                </button>
              );
            }
            if (mxTarget.kind === 'room') {
              return <MatrixRoomPill key={path} href={safeHref} label={label} />;
            }
            return (
              <a
                key={path}
                href={safeHref}
                target="_blank"
                rel="noreferrer noopener"
                className="mx-mention-pill"
                title={mxTarget.id}
                onClick={(e) => e.stopPropagation()}
              >
                {formattedLabel}
              </a>
            );
          }
          return (
            <a
              key={path}
              href={safeHref}
              target="_blank"
              rel="noreferrer noopener"
              onClick={(e) => e.stopPropagation()}
            >
              {children}
            </a>
          );
        }
        case 'img': {
          const src = el.getAttribute('src') ?? '';
          const alt = el.getAttribute('alt') ?? el.getAttribute('title') ?? 'emoji';
          const isEmoticon = el.hasAttribute('data-mx-emoticon');
          if (src.startsWith('mxc://') || src.startsWith('data:image/')) {
            return (
              <span
                key={path}
                className={isEmoticon ? 'mx-inline-emoticon' : 'mx-inline-img'}
                title={alt}
              >
                <MatrixStickerImage
                  mxcUrl={src.startsWith('mxc://') ? src : undefined}
                  url={src.startsWith('data:image/') ? src : undefined}
                  alt={alt}
                />
              </span>
            );
          }
          return <span key={path}>{alt}</span>;
        }
        case 'table':
          return (
            <table key={path} className="mx-table">
              {children}
            </table>
          );
        case 'thead':
          return <thead key={path}>{children}</thead>;
        case 'tbody':
          return <tbody key={path}>{children}</tbody>;
        case 'tr':
          return <tr key={path}>{children}</tr>;
        case 'th':
          return <th key={path}>{children}</th>;
        case 'td':
          return <td key={path}>{children}</td>;
        case 'details':
          return (
            <details
              key={path}
              className="mx-details"
              onClick={(e) => e.stopPropagation()}
            >
              {children}
            </details>
          );
        case 'summary':
          return (
            <summary key={path} className="mx-summary">
              {children}
            </summary>
          );
        default:
          return <span key={path}>{children}</span>;
      }
    };

    const nodes = Array.from(doc.body.childNodes).map((c, i) => convertNode(c, `n${i}`));
    return nodes.length > 0
      ? nodes
      : renderPlainFallback(body, users, currentUserId, onTagClick, onMentionUserClick, onCopyCode, highlightTerms);
  }, [body, format, formattedBody, users, currentUserId, highlightTerms, onTagClick, onMentionUserClick, onCopyCode]);

  return <>{rendered}</>;
}
