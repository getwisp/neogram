import type { MatrixTimelineEvent } from '../types/matrix';

export type BubblePosition = 'single' | 'first' | 'middle' | 'last';

export interface GroupedTimelineItem {
  kind: 'date';
  key: string;
  ts: number;
}

export interface GroupedMessageItem {
  kind: 'message';
  key: string;
  event: MatrixTimelineEvent;
  position: BubblePosition;
  showSenderName: boolean;
  showAvatar: boolean;
  hasTail: boolean;
}

export interface GroupedAlbumItem {
  kind: 'album';
  key: string;
  events: MatrixTimelineEvent[];
  position: BubblePosition;
  showSenderName: boolean;
  showAvatar: boolean;
  hasTail: boolean;
}

export type TimelineRenderItem = GroupedTimelineItem | GroupedMessageItem | GroupedAlbumItem;

const GROUP_WINDOW_MS = 5 * 60_000; // 5 minutes, like Telegram
const ALBUM_WINDOW_MS = 60_000; // 60 seconds for consecutive multi-photo sends
const MEMBER_BURST_WINDOW_MS = 10 * 60_000; // Collapse 3+ noisy membership events within 10 minutes
const MAX_ALBUM_ITEMS = 10; // Telegram's limit for a single album

const MEMBERSHIP_NOTICE_RE =
  /(?:joined the room|left the room|invited |removed |banned |declined the invite|withdrew .*invite|updated their profile photo|changed their name to )/i;

function isCollapsibleMembershipNotice(ev: MatrixTimelineEvent): boolean {
  return Boolean(ev.isSystemNotice && !ev.replacementRoomId && MEMBERSHIP_NOTICE_RE.test(ev.content.body));
}

function summarizeMembershipBurst(batch: MatrixTimelineEvent[]): MatrixTimelineEvent {
  const joined = batch.filter((e) => /joined the room$/i.test(e.content.body)).length;
  const left = batch.filter((e) => /left the room$/i.test(e.content.body)).length;
  let body: string;
  if (joined === batch.length) {
    body = `${batch.length} members joined the room`;
  } else if (left === batch.length) {
    body = `${batch.length} members left the room`;
  } else {
    body = `${batch.length} membership updates`;
  }
  const first = batch[0];
  const last = batch[batch.length - 1];
  return {
    ...first,
    originServerTs: last.originServerTs,
    content: {
      msgtype: 'm.notice',
      body,
    },
    isSystemNotice: true,
  };
}

function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function isAlbumEligibleImage(ev: MatrixTimelineEvent): boolean {
  if (ev.type !== 'm.room.message') return false;
  if (ev.content.msgtype !== 'm.image') return false;
  const m = ev.content.media;
  if (!m) return false;
  if (m.spoiler) return false;
  if (!m.previewUrl && !m.mxcUrl && !m.encryptedFile) return false;
  return true;
}

function canJoinAlbum(
  batch: MatrixTimelineEvent[],
  next: MatrixTimelineEvent,
  batchHasCaption: boolean,
): boolean {
  const first = batch[0];
  const prev = batch[batch.length - 1];
  if (!isAlbumEligibleImage(next)) return false;
  if (next.senderId !== first.senderId) return false;
  if (dayKey(next.originServerTs) !== dayKey(first.originServerTs)) return false;
  if (next.replyToEventId) return false;
  // Explicit bridged album ID (e.g. fi.mau.telegram.media_group_id)
  if (first.mediaGroupId && next.mediaGroupId) {
    return first.mediaGroupId === next.mediaGroupId;
  }
  if (first.mediaGroupId || next.mediaGroupId) {
    return false;
  }
  // Consecutive images sent within 60s. An album carries at most one caption:
  // a second caption would be dropped by the album bubble, so it starts a new message instead.
  if (next.originServerTs - prev.originServerTs > ALBUM_WINDOW_MS) return false;
  if (batchHasCaption && next.content.body.trim().length > 0) return false;
  return true;
}

type IntermediateEntry =
  | { kind: 'notice'; event: MatrixTimelineEvent }
  | { kind: 'message'; event: MatrixTimelineEvent }
  | { kind: 'album'; events: MatrixTimelineEvent[] };

function entryMeta(entry: IntermediateEntry) {
  if (entry.kind === 'album') {
    const first = entry.events[0];
    const last = entry.events[entry.events.length - 1];
    return {
      isNotice: false,
      senderId: first.senderId,
      firstTs: first.originServerTs,
      lastTs: last.originServerTs,
      day: dayKey(first.originServerTs),
    };
  }
  return {
    isNotice: entry.kind === 'notice',
    senderId: entry.event.senderId,
    firstTs: entry.event.originServerTs,
    lastTs: entry.event.originServerTs,
    day: dayKey(entry.event.originServerTs),
  };
}

export function buildGroupedTimeline(
  events: MatrixTimelineEvent[],
  currentUserId: string,
  isGroupLike: boolean
): TimelineRenderItem[] {
  // Pass 1: Collapse consecutive eligible images into Telegram-style media albums
  const entries: IntermediateEntry[] = [];
  let i = 0;
  while (i < events.length) {
    const ev = events[i];
    if (ev.isSystemNotice) {
      if (isCollapsibleMembershipNotice(ev)) {
        const burst: MatrixTimelineEvent[] = [ev];
        let j = i + 1;
        while (
          j < events.length &&
          isCollapsibleMembershipNotice(events[j]) &&
          dayKey(events[j].originServerTs) === dayKey(ev.originServerTs) &&
          events[j].originServerTs - burst[burst.length - 1].originServerTs <= MEMBER_BURST_WINDOW_MS
        ) {
          burst.push(events[j]);
          j += 1;
        }
        if (burst.length >= 3) {
          entries.push({ kind: 'notice', event: summarizeMembershipBurst(burst) });
          i = j;
          continue;
        }
      }
      entries.push({ kind: 'notice', event: ev });
      i += 1;
      continue;
    }

    if (isAlbumEligibleImage(ev)) {
      const batch: MatrixTimelineEvent[] = [ev];
      let batchHasCaption = ev.content.body.trim().length > 0;
      let j = i + 1;
      while (
        j < events.length &&
        batch.length < MAX_ALBUM_ITEMS &&
        canJoinAlbum(batch, events[j], batchHasCaption)
      ) {
        if (events[j].content.body.trim().length > 0) {
          batchHasCaption = true;
        }
        batch.push(events[j]);
        j += 1;
      }
      if (batch.length >= 2) {
        entries.push({ kind: 'album', events: batch });
        i = j;
        continue;
      }
    }

    entries.push({ kind: 'message', event: ev });
    i += 1;
  }

  // Pass 2: Insert date dividers & compute Telegram bubble positions
  const items: TimelineRenderItem[] = [];
  let prevDay = '';

  for (let idx = 0; idx < entries.length; idx++) {
    const entry = entries[idx];
    const meta = entryMeta(entry);

    if (meta.day !== prevDay) {
      items.push({
        kind: 'date',
        key: `date-${meta.day}`,
        ts: meta.firstTs,
      });
      prevDay = meta.day;
    }

    if (entry.kind === 'notice') {
      items.push({
        kind: 'message',
        key: entry.event.eventId,
        event: entry.event,
        position: 'single',
        showSenderName: false,
        showAvatar: false,
        hasTail: false,
      });
      continue;
    }

    const prevEntry = idx > 0 ? entryMeta(entries[idx - 1]) : undefined;
    const nextEntry = idx < entries.length - 1 ? entryMeta(entries[idx + 1]) : undefined;

    const sameAsPrev =
      !!prevEntry &&
      !prevEntry.isNotice &&
      prevEntry.senderId === meta.senderId &&
      prevEntry.day === meta.day &&
      meta.firstTs - prevEntry.lastTs <= GROUP_WINDOW_MS;

    const sameAsNext =
      !!nextEntry &&
      !nextEntry.isNotice &&
      nextEntry.senderId === meta.senderId &&
      nextEntry.day === meta.day &&
      nextEntry.firstTs - meta.lastTs <= GROUP_WINDOW_MS;

    let position: BubblePosition = 'single';
    if (sameAsPrev && sameAsNext) position = 'middle';
    else if (!sameAsPrev && sameAsNext) position = 'first';
    else if (sameAsPrev && !sameAsNext) position = 'last';

    const isOutgoing = meta.senderId === currentUserId;
    const isEndOfGroup = position === 'single' || position === 'last';
    const isStartOfGroup = position === 'single' || position === 'first';

    if (entry.kind === 'album') {
      items.push({
        kind: 'album',
        key: `album-${entry.events[0].eventId}`,
        events: entry.events,
        position,
        showSenderName: isGroupLike && !isOutgoing && isStartOfGroup,
        showAvatar: isGroupLike && !isOutgoing && isEndOfGroup,
        hasTail: isEndOfGroup,
      });
    } else {
      items.push({
        kind: 'message',
        key: entry.event.eventId,
        event: entry.event,
        position,
        showSenderName: isGroupLike && !isOutgoing && isStartOfGroup,
        showAvatar: isGroupLike && !isOutgoing && isEndOfGroup,
        hasTail: isEndOfGroup,
      });
    }
  }

  return items;
}
