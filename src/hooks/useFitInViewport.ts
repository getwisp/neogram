import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

/** Gap kept between a popover and the edge of the screen (or the safe area) */
const EDGE = 8;

/**
 * Reads the phone's safe-area insets (notch, status bar, home indicator) from the --safe-* custom
 * properties on :root, which global.css sets from env(safe-area-inset-*). Zero where there are none.
 */
function safeAreaInsets() {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
  return { top: read('--safe-top'), right: read('--safe-right'), bottom: read('--safe-bottom'), left: read('--safe-left') };
}

/**
 * How much of the bottom of the window the on-screen keyboard covers, in either of the two ways a
 * phone tells the page about it: the `--keyboard-inset` custom property the apps set
 * (src/services/nativeKeyboard.ts), for a web view the keyboard does not resize, and what the visual
 * viewport gave up, for one that does not report it that way. The larger of the two is the truth, and
 * a window resized for the keyboard leaves both at zero. Zero in a browser with no keyboard.
 */
function keyboardInset(): number {
  const declared = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--keyboard-inset')) || 0;
  const fromViewport = window.visualViewport ? window.innerHeight - window.visualViewport.height : 0;
  return Math.max(declared, fromViewport);
}

/**
 * Places a fixed popover at (x, y), the point it was opened from, then moves it as little as needed
 * to keep all of it on screen and out of the safe areas. Its real size is measured after it renders,
 * before the browser paints, so no estimate goes stale when its content changes. When it is taller
 * than the room there is, it gets that height and scrolls inside.
 *
 * `layoutKey` names what decides the popover's size (which view it shows), so a change to it fits
 * the popover again. Returns the ref for the popover and the style that places it.
 */
export function useFitInViewport<T extends HTMLElement>(x: number, y: number, layoutKey: string) {
  const ref = useRef<T>(null);
  const [box, setBox] = useState<{ left: number; top: number; maxHeight?: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const insets = safeAreaInsets();
      const minLeft = EDGE + insets.left;
      const maxRight = window.innerWidth - EDGE - insets.right;
      const minTop = EDGE + insets.top;
      // The keyboard covers the home indicator while it is up, so the deeper of the two is what counts
      const maxBottom = window.innerHeight - EDGE - Math.max(insets.bottom, keyboardInset());
      const room = maxBottom - minTop;
      // scrollHeight is the content's full height even while a max-height cuts it off
      const naturalHeight = el.scrollHeight + (el.offsetHeight - el.clientHeight);
      const height = Math.min(naturalHeight, room);
      const left = Math.max(minLeft, Math.min(x, maxRight - el.offsetWidth));
      const top = Math.max(minTop, Math.min(y, maxBottom - height));
      const maxHeight = naturalHeight > room ? room : undefined;
      setBox((prev) =>
        prev && prev.left === left && prev.top === top && prev.maxHeight === maxHeight ? prev : { left, top, maxHeight },
      );
    };
    fit();
    window.addEventListener('resize', fit);
    // The keyboard is not always a window resize, so it says so itself, and so does the visual
    // viewport: whichever of the two a platform uses, the popover has to fit again
    window.addEventListener('neogram:keyboard', fit);
    window.visualViewport?.addEventListener('resize', fit);
    // Content that grows or shrinks on its own (search results, images loading) fits again too
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(el);
    return () => {
      window.removeEventListener('resize', fit);
      window.removeEventListener('neogram:keyboard', fit);
      window.visualViewport?.removeEventListener('resize', fit);
      observer?.disconnect();
    };
  }, [x, y, layoutKey]);

  const style: CSSProperties = box
    ? { left: box.left, top: box.top, maxHeight: box.maxHeight, overflowY: box.maxHeight ? 'auto' : undefined }
    : { left: x, top: y };
  return { ref, style };
}
