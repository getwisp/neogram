import { useEffect, useLayoutEffect, useRef, type TouchEvent } from 'react';
import { haptic } from '../services/haptics';

const HOLD_MS = 450;
/** A finger that drifts further than this is scrolling, not holding */
const MOVE_TOLERANCE_PX = 10;

/**
 * Touch-and-hold for phones and tablets. iOS Safari never fires `contextmenu` on a long press, so
 * without this the message and chat menus (reply, react, pin, mute…) can't be reached there.
 * Spread the returned handlers next to `onContextMenu`; `onLongPress` gets the finger's position.
 */
export function useLongPress(onLongPress: (x: number, y: number) => void) {
  const timer = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const callback = useRef(onLongPress);
  useLayoutEffect(() => {
    callback.current = onLongPress;
  });

  const cancel = () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  };

  useEffect(() => cancel, []);

  return {
    onTouchStart: (e: TouchEvent) => {
      fired.current = false;
      if (e.touches.length !== 1) {
        cancel();
        return;
      }
      const { clientX: x, clientY: y } = e.touches[0];
      start.current = { x, y };
      cancel();
      timer.current = window.setTimeout(() => {
        timer.current = null;
        fired.current = true;
        haptic('press');
        callback.current(x, y);
      }, HOLD_MS);
    },
    onTouchMove: (e: TouchEvent) => {
      const s = start.current;
      const t = e.touches[0];
      if (!s || !t) return;
      if (Math.abs(t.clientX - s.x) > MOVE_TOLERANCE_PX || Math.abs(t.clientY - s.y) > MOVE_TOLERANCE_PX) {
        cancel();
      }
    },
    onTouchEnd: (e: TouchEvent) => {
      cancel();
      // The menu is open: keep the lift-off from also tapping (and so opening or closing) things
      if (fired.current) e.preventDefault();
    },
    onTouchCancel: cancel,
  };
}
