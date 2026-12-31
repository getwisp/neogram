import type { RoomId } from '../types/matrix';

const LAST_SHARED_CHAT_KEY = 'neogram:lastSharedChat:v1';

/** Storage in the apps and in a browser, and nothing in a test that runs without a DOM */
function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * The chat the last share from another app went to (src/services/shareTarget.ts). The next share
 * opens that chat straight away instead of asking, which is what makes sharing from another app one
 * step shorter. Picking a different chat in the share dialog replaces it.
 */
export function lastSharedChat(): RoomId | null {
  const raw = storage()?.getItem(LAST_SHARED_CHAT_KEY);
  return raw ? (raw as RoomId) : null;
}

export function rememberSharedChat(roomId: RoomId | null): void {
  try {
    if (roomId === null) storage()?.removeItem(LAST_SHARED_CHAT_KEY);
    else storage()?.setItem(LAST_SHARED_CHAT_KEY, roomId);
  } catch {
    // ignore storage errors
  }
}
