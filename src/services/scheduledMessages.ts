import type { MatrixMessageContent, RoomId } from '../types/matrix';

const STORAGE_KEY = 'neogram:scheduledMessages:v1';

/**
 * A message that was written now and asked to go out later. Kept in the browser, since Matrix has no
 * scheduled messages: it goes out while Neogram is open (src/hooks/useScheduledMessages.ts), and one
 * that came due while the app was closed goes out the next time it runs, as in Telegram.
 */
export interface ScheduledMessage {
  id: string;
  roomId: RoomId;
  /** The text as it was typed, for the list of what is waiting */
  preview: string;
  /** What is sent when the time comes, formatting included, exactly as a normal send builds it */
  content: MatrixMessageContent;
  sendAt: number;
  /** After a failed send, when to try again. Left out of the list until then */
  retryAt?: number;
}

/** Storage in the apps and in a browser, and nothing in a test that runs without a DOM */
function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isScheduledMessage(value: unknown): value is ScheduledMessage {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ScheduledMessage>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.roomId === 'string' &&
    typeof candidate.preview === 'string' &&
    typeof candidate.sendAt === 'number' &&
    typeof candidate.content === 'object' &&
    candidate.content !== null
  );
}

export function loadScheduledMessages(): ScheduledMessage[] {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Anything that is not one of these, such as an older shape, is dropped rather than crashing
    return parsed.filter(isScheduledMessage).sort((a, b) => a.sendAt - b.sendAt);
  } catch {
    return [];
  }
}

export function saveScheduledMessages(messages: ScheduledMessage[]): void {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(messages));
  } catch {
    // ignore storage errors
  }
}
