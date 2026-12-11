import type { RoomId } from '../types/matrix';

// Typing notifications follow the spec's client behaviour: send once when typing starts, re-send on
// a timer while it continues, and send once when it stops. One request per keystroke is never needed.

/** The server forgets a typing user this long after its last notification */
export const TYPING_TIMEOUT_MS = 12_000;
/** Re-assert before that timeout, keeping the spec's recommended 5 second safety margin */
const TYPING_KEEPALIVE_MS = 7_000;
/** No keystroke for this long counts as having stopped, as with Telegram's typing indicator */
const TYPING_IDLE_MS = 6_000;

interface TypingState {
  typing: boolean;
  keepAliveTimer: number | null;
  idleTimer: number | null;
}

/** Collapses a stream of "the user just typed" calls into a handful of requests per room */
export class TypingNotifier {
  private states = new Map<RoomId, TypingState>();

  constructor(private readonly send: (roomId: RoomId, typing: boolean) => void) {}

  /** Call with `typing: true` on every keystroke, and with `false` once the user has stopped */
  notify(roomId: RoomId, typing: boolean): void {
    let state = this.states.get(roomId);
    if (!state) {
      state = { typing: false, keepAliveTimer: null, idleTimer: null };
      this.states.set(roomId, state);
    }

    if (!typing) {
      this.clearTimers(state);
      // The server drops the indicator by itself, so only undo a notification that was sent
      if (state.typing) {
        state.typing = false;
        this.send(roomId, false);
      }
      return;
    }

    if (!state.typing) {
      state.typing = true;
      this.send(roomId, true);
      state.keepAliveTimer = window.setInterval(() => this.send(roomId, true), TYPING_KEEPALIVE_MS);
    }
    if (state.idleTimer !== null) window.clearTimeout(state.idleTimer);
    state.idleTimer = window.setTimeout(() => this.notify(roomId, false), TYPING_IDLE_MS);
  }

  /** Drops every timer without telling the server; its indicators expire on their own */
  dispose(): void {
    for (const state of this.states.values()) this.clearTimers(state);
    this.states.clear();
  }

  private clearTimers(state: TypingState): void {
    if (state.keepAliveTimer !== null) window.clearInterval(state.keepAliveTimer);
    if (state.idleTimer !== null) window.clearTimeout(state.idleTimer);
    state.keepAliveTimer = null;
    state.idleTimer = null;
  }
}
