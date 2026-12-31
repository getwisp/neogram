import { useEffect } from 'react';
import { useChatStore } from '../store/useChatStore';

/** How often the messages waiting for a time are looked at. A second or two late is not noticed */
const TICK_MS = 15_000;

/**
 * Sends the messages that were scheduled and whose time has come (src/services/scheduledMessages.ts).
 *
 * Only while the app is open: a phone app cannot wake itself, so a message that came due while Neogram
 * was closed goes out the next time it is opened, as in Telegram. The tick is skipped until a live
 * session has synced, since the app is often opened before the connection is; a message that fails
 * still stays in the list, and is tried again in a couple of minutes.
 */
export function useScheduledMessages(): void {
  const sendDueScheduledMessages = useChatStore((s) => s.sendDueScheduledMessages);
  const adapterMode = useChatStore((s) => s.adapterMode);
  const syncState = useChatStore((s) => s.syncState);

  useEffect(() => {
    if (adapterMode === 'live' && syncState !== 'synced') return;
    let stopped = false;
    const tick = () => {
      if (!stopped) void sendDueScheduledMessages();
    };
    tick();
    const timer = window.setInterval(tick, TICK_MS);
    // Coming back to a phone that sat in the background for an hour should send at once, not at the
    // next tick
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [sendDueScheduledMessages, adapterMode, syncState]);
}
