import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Plays a short animation on an element when a value changes while it is on screen: a counter that
 * goes up, an icon that turns into another. Not when the element first appears, so opening a chat or
 * scrolling to a row plays nothing. Runs before the browser paints, so the new state never flashes
 * in unanimated first, and not at all with "reduce motion" turned on in the system.
 */
export function useAnimateOnChange<T>(
  ref: RefObject<HTMLElement | null>,
  value: T,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
  /** Whether a change from the previous value to this one should play it (default: any change) */
  shouldPlay: (prev: T, next: T) => boolean = () => true,
): void {
  const prev = useRef(value);
  useLayoutEffect(() => {
    const before = prev.current;
    if (Object.is(before, value)) return;
    prev.current = value;
    if (!shouldPlay(before, value)) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    ref.current?.animate?.(keyframes, options);
    // keyframes, options and shouldPlay are written inline by callers; only the value matters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
}
