import type { MatrixRoom, MatrixTimelineEvent, MatrixUser, UserId } from '../types/matrix';

// Telegram's 7 classic peer accent hues
export const PEER_COLORS = [
  '#E17076', // red/coral
  '#FAA774', // orange
  '#A695E7', // violet
  '#7BC862', // green
  '#6EC9CB', // cyan
  '#65AADD', // blue
  '#EE7AAE', // pink
];

export const AVATAR_GRADIENTS: [string, string][] = [
  ['#FF885E', '#FF516A'],
  ['#FFCD6A', '#FFA85C'],
  ['#82B1FF', '#665FFF'],
  ['#A0DE7E', '#54CB68'],
  ['#53EDD6', '#28C9B7'],
  ['#72D5FD', '#2A9EF1'],
  ['#E0A2F3', '#D669ED'],
];

export function getPeerColor(colorIndex: number): string {
  return PEER_COLORS[((colorIndex % PEER_COLORS.length) + PEER_COLORS.length) % PEER_COLORS.length];
}

export function getAvatarGradient(colorIndex: number): string {
  const [from, to] =
    AVATAR_GRADIENTS[((colorIndex % AVATAR_GRADIENTS.length) + AVATAR_GRADIENTS.length) % AVATAR_GRADIENTS.length];
  return `linear-gradient(180deg, ${from} 0%, ${to} 100%)`;
}

export function getInitials(name: string): string {
  // Strip trailing bridge/status suffixes like "(Telegram)", "[IRC]", "(bot)"
  let cleaned = name.trim();
  while (/\s*(?:\([^)]*\)|\[[^\]]*\])\s*$/.test(cleaned)) {
    const stripped = cleaned.replace(/\s*(?:\([^)]*\)|\[[^\]]*\])\s*$/, '').trim();
    if (!stripped) break;
    cleaned = stripped;
  }

  // Strip Matrix domain suffix if displayName fell back to a raw MXID (@user:server)
  if (cleaned.startsWith('@') && cleaned.includes(':')) {
    cleaned = cleaned.slice(1, cleaned.indexOf(':'));
  }

  const parts = cleaned
    .split(/[\s._-]+/)
    .map((p) => p.replace(/^[^\p{L}\p{N}]+/gu, ''))
    .filter(Boolean);

  if (parts.length === 0) {
    const fallbackChars = Array.from(cleaned.replace(/\s+/g, ''));
    return fallbackChars.slice(0, 2).join('').toUpperCase() || '?';
  }
  if (parts.length === 1) {
    return Array.from(parts[0]).slice(0, 2).join('').toUpperCase();
  }
  const firstChar = Array.from(parts[0])[0] ?? '';
  const lastChar = Array.from(parts[parts.length - 1])[0] ?? '';
  return (firstChar + lastChar).toUpperCase();
}

export function formatTime(ts: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ts));
}

export function formatChatListTime(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isSameDay) return formatTime(ts);

  const diffDays = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (diffDays < 7) {
    return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date);
  }

  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);
}

export function formatDateDivider(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((todayStart - targetStart) / 86_400_000);

  if (dayDiff === 0) return 'Today';
  if (dayDiff === 1) return 'Yesterday';

  return new Intl.DateTimeFormat(undefined, {
    month: 'long',
    day: 'numeric',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  }).format(date);
}

export function formatBytes(bytes?: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(seconds = 0): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function getRoomSubtitle(
  room: MatrixRoom,
  users: Record<UserId, MatrixUser>,
  currentUserId: UserId
): { text: string; accent: boolean } {
  if (room.typingUserIds.length > 0) {
    const names = room.typingUserIds
      .map((id) => users[id]?.displayName.split(' ')[0] ?? id)
      .join(', ');
    return {
      text: room.roomKind === 'dm' ? 'typing...' : `${names} typing...`,
      accent: true,
    };
  }

  if (room.roomKind === 'saved') {
    return { text: 'Encrypted cloud notes', accent: false };
  }

  if (room.roomKind === 'channel') {
    const subs = (room.subscriberCount ?? room.memberIds.length).toLocaleString();
    return { text: `${subs} subscribers`, accent: false };
  }

  if (room.roomKind === 'dm') {
    const peerId = room.memberIds.find((id) => id !== currentUserId);
    const peer = peerId ? users[peerId] : undefined;
    if (!peer) return { text: 'last seen recently', accent: false };
    if (peer.presence === 'online') return { text: 'online', accent: true };
    if (peer.lastActiveAgo) {
      const minsAgo = Math.max(1, Math.round(peer.lastActiveAgo / 60_000));
      if (minsAgo < 60) return { text: `last seen ${minsAgo}m ago`, accent: false };
      const hrsAgo = Math.round(minsAgo / 60);
      return { text: `last seen ${hrsAgo}h ago`, accent: false };
    }
    return { text: 'last seen recently', accent: false };
  }

  const onlineCount = room.memberIds.filter((id) => users[id]?.presence === 'online').length;
  return {
    text: `${room.memberIds.length} members, ${onlineCount} online`,
    accent: false,
  };
}

export function getLastEventPreview(event?: MatrixTimelineEvent): string {
  if (!event) return 'No messages yet';
  if (event.type === 'm.sticker') {
    const label = event.sticker?.body || event.content.body;
    return label ? `🎨 Sticker · ${label}` : '🎨 Sticker';
  }
  switch (event.content.msgtype) {
    case 'm.image': {
      const m = event.content.media;
      if (m?.spoiler) return event.content.body ? `🙈 Spoiler · ${event.content.body}` : '🙈 Spoiler Photo';
      if (m?.isGif || m?.mimeType === 'image/gif') {
        return event.content.body ? `🎞 GIF · ${event.content.body}` : '🎞 GIF';
      }
      return event.content.body ? `🖼 ${event.content.body}` : '🖼 Photo';
    }
    case 'm.video': {
      const m = event.content.media;
      if (m?.isVideoNote) {
        return `🎥 Video message${m.durationSec ? ` (${formatDuration(m.durationSec)})` : ''}`;
      }
      if (m?.isGif) {
        return event.content.body ? `🎞 GIF · ${event.content.body}` : '🎞 GIF';
      }
      if (m?.spoiler) {
        return event.content.body ? `🙈 Spoiler · ${event.content.body}` : '🙈 Spoiler Video';
      }
      return event.content.body
        ? `🎬 ${event.content.body}`
        : `🎬 Video${m?.durationSec ? ` (${formatDuration(m.durationSec)})` : ''}`;
    }
    case 'm.file':
      return `📎 ${event.content.media?.name ?? 'File'}`;
    case 'm.audio': {
      const m = event.content.media;
      if (m && m.isVoice === false) {
        return `🎵 ${m.name}${m.durationSec ? ` (${formatDuration(m.durationSec)})` : ''}`;
      }
      return `🎤 Voice message (${formatDuration(m?.durationSec)})`;
    }
    case 'm.poll':
      return `📊 ${event.content.poll?.question ?? event.content.body ?? 'Poll'}`;
    case 'm.location':
      if (event.content.location?.isLive && !event.content.location.ended) {
        return event.content.location.description
          ? `🔴 Live · ${event.content.location.description}`
          : '🔴 Live Location';
      }
      return event.content.location?.description
        ? `📍 ${event.content.location.description}`
        : '📍 Location';
    case 'm.emote':
      return `* ${event.content.body.replace(/\|\|([^|]+)\|\|/g, '••••').replace(/(\*\*|__|~~|`)/g, '')}`;
    case 'org.neogram.checklist': {
      const items = event.content.checklist?.items ?? [];
      const done = items.filter((i) => i.checked).length;
      return `☑️ ${event.content.checklist?.title ?? 'Checklist'} (${done}/${items.length})`;
    }
    case 'org.neogram.contact':
      return `👤 Contact · ${event.content.contact?.displayName ?? event.content.body ?? 'Contact'}`;
    default:
      return event.content.body
        .replace(/\|\|([^|]+)\|\|/g, '••••')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
        .replace(/(\*\*|__|~~|```[a-zA-Z0-9_+#.-]*|`)/g, '');
  }
}

export function extractUrls(text: string): string[] {
  return text.match(/https?:\/\/[^\s]+/g) ?? [];
}
