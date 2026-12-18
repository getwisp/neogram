/**
 * Which messages just arrived in an open chat, so they can slide in, as in Telegram. Messages that
 * were there when the chat opened, older ones loaded by scrolling up, and a sent message whose
 * local copy is swapped for the server's do not count.
 */

export interface ArrivalState {
  /** The chat (and thread) these ids belong to: another one starts over */
  view: string;
  ids: ReadonlySet<string>;
  newestTs: number;
}

interface ArrivalEvent {
  eventId: string;
  originServerTs: number;
  senderId: string;
}

/** More than this at once is a catch-up after being offline, not messages coming in one by one */
const MAX_ARRIVALS = 5;

export function detectArrivals(
  prev: ArrivalState | null,
  view: string,
  events: readonly ArrivalEvent[],
  myUserId: string,
): { state: ArrivalState; arrived: string[] } {
  const ids = new Set(events.map((e) => e.eventId));
  let newestTs = 0;
  for (const e of events) if (e.originServerTs > newestTs) newestTs = e.originServerTs;
  const state: ArrivalState = { view, ids, newestTs: Math.max(newestTs, prev?.view === view ? prev.newestTs : 0) };

  // A chat just opened, or its first messages just loaded: nothing has arrived yet
  if (!prev || prev.view !== view || prev.ids.size === 0) return { state, arrived: [] };

  // matrix-js-sdk shows a sent message under a local id starting with ~ until the server has it, then
  // under the server's id: that is the same message, which has slid in already
  const echoReplaced = [...prev.ids].some((id) => id.startsWith('~') && !ids.has(id));

  const arrived = events
    .filter(
      (e) =>
        !prev.ids.has(e.eventId) &&
        e.originServerTs >= prev.newestTs &&
        !(echoReplaced && e.senderId === myUserId),
    )
    .map((e) => e.eventId);

  return { state, arrived: arrived.length > MAX_ARRIVALS ? [] : arrived };
}
