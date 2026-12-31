import { Capacitor } from '@capacitor/core';

/**
 * In the Android and iOS apps: follows the on-screen keyboard.
 * - Marks the page with the class `keyboard-open` while the keyboard is up. The phone styles use
 *   it to drop the room kept free for the home indicator under the composer, which the keyboard
 *   covers anyway.
 * - On iOS, takes away the bar above the keyboard (the arrows to jump between form fields and a
 *   Done check, no use in a chat), and makes room for the keyboard itself: the app sets the CSS
 *   variable `--keyboard-inset` to the keyboard's height, and the app shell ends above it. The web
 *   view is not resized by iOS here (the plugin would resize it, but the app's SwiftUI view lays it
 *   out over the whole screen, keyboard area included), so without this the keyboard covers the
 *   composer and the newest messages. Android resizes the window for the keyboard by itself.
 * Does nothing in a browser. Returns the function that stops listening.
 */
export function followNativeKeyboard(): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  const isIos = Capacitor.getPlatform() === 'ios';
  let stopped = false;
  const removers: Array<() => void> = [];
  const root = document.documentElement;
  const setInset = (px: number) => {
    if (isIos) root.style.setProperty('--keyboard-inset', `${Math.max(0, Math.round(px))}px`);
    // Popovers that keep themselves on screen listen for this (src/hooks/useFitInViewport.ts): on
    // iOS the window is not resized, so nothing else tells them the keyboard took the bottom away
    window.dispatchEvent(new Event('neogram:keyboard'));
  };
  // Loaded only in the apps, so the browser build does not carry the plugin
  void import('@capacitor/keyboard').then(async ({ Keyboard, KeyboardResize }) => {
    if (isIos) {
      await Keyboard.setAccessoryBarVisible({ isVisible: false }).catch(() => {});
      // The room for the keyboard comes from --keyboard-inset alone
      await Keyboard.setResizeMode({ mode: KeyboardResize.None }).catch(() => {});
    }
    const handles = await Promise.all([
      Keyboard.addListener('keyboardWillShow', (info) => {
        root.classList.add('keyboard-open');
        setInset(info.keyboardHeight);
      }),
      Keyboard.addListener('keyboardWillHide', () => {
        root.classList.remove('keyboard-open');
        setInset(0);
      }),
    ]);
    for (const handle of handles) {
      if (stopped) void handle.remove();
      else removers.push(() => void handle.remove());
    }
  });
  return () => {
    stopped = true;
    for (const remove of removers) remove();
    root.classList.remove('keyboard-open');
    root.style.removeProperty('--keyboard-inset');
  };
}
