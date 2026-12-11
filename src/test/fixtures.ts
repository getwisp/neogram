import type { EventId, MatrixTimelineEvent, RoomId, UserId } from '../types/matrix';

const ROOM_ID = '!room:example.org' as RoomId;
const ALICE = '@alice:example.org' as UserId;
/** A fixed "today" at noon UTC, so grouping never straddles midnight or depends on the real date */
const BASE_TS = Date.UTC(2026, 0, 15, 12, 0, 0);

let seq = 0;

/** Call at the start of a test so event IDs and timestamps are predictable */
export function resetFixtures(): void {
  seq = 0;
}

interface EventOptions {
  id?: string;
  senderId?: string;
  /** Seconds after the fixture epoch; defaults to one second per event created */
  seconds?: number;
}

function eventBase(opts: EventOptions): Pick<MatrixTimelineEvent, 'eventId' | 'roomId' | 'senderId' | 'originServerTs'> {
  const n = seq++;
  return {
    eventId: (opts.id ?? `$ev${n}`) as EventId,
    roomId: ROOM_ID,
    senderId: (opts.senderId ?? ALICE) as UserId,
    originServerTs: BASE_TS + (opts.seconds ?? n) * 1000,
  };
}

export function textEvent(body: string, opts: EventOptions = {}): MatrixTimelineEvent {
  return {
    ...eventBase(opts),
    type: 'm.room.message',
    content: { msgtype: 'm.text', body },
    reactions: [],
  };
}

/** A plain photo with no caption unless `caption` is given */
export function imageEvent(opts: EventOptions & { caption?: string } = {}): MatrixTimelineEvent {
  return {
    ...eventBase(opts),
    type: 'm.room.message',
    content: {
      msgtype: 'm.image',
      body: opts.caption ?? '',
      media: { kind: 'image', name: 'photo.png', mimeType: 'image/png', previewUrl: 'blob:photo' },
    },
    reactions: [],
  };
}

export function membershipNotice(body: string, opts: EventOptions = {}): MatrixTimelineEvent {
  return {
    ...eventBase(opts),
    type: 'm.room.message',
    content: { msgtype: 'm.notice', body },
    isSystemNotice: true,
    reactions: [],
  };
}
