import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { loadChatPrefs } from './chatPrefs';

/**
 * What happened, not how it should feel: each kind maps to the system's own haptic for it.
 * - tap: something small was done (message sent, reaction set)
 * - press: something bigger started (menu opened by holding, voice recording)
 * - tick: a threshold or a switch was crossed (swipe far enough to act, a setting turned on or off)
 * - error: something failed (a message could not be sent)
 */
export type HapticKind = 'tap' | 'press' | 'tick' | 'error';

/** Vibration patterns for browsers, in milliseconds, for where the app's own haptics are not there */
const WEB_PATTERN: Record<HapticKind, number | number[]> = {
  tap: 8,
  press: 14,
  tick: 5,
  error: [12, 60, 12],
};

const native = Capacitor.isNativePlatform();
let enabled = loadChatPrefs().vibration;

/** The Vibration setting. Turned off, haptic() does nothing */
export function setHapticsEnabled(on: boolean): void {
  enabled = on;
}

/**
 * Whether this device can vibrate at all: the Android and iOS apps can, and browsers that have
 * navigator.vibrate (Chrome on Android; not Safari, and so not any browser on an iPhone)
 */
export function canVibrate(): boolean {
  return native || (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function');
}

export function haptic(kind: HapticKind): void {
  if (!enabled) return;
  if (native) {
    // The iOS web view has no navigator.vibrate, so the apps go through the system's haptics
    const done =
      kind === 'tick'
        ? Haptics.selectionChanged()
        : kind === 'error'
          ? Haptics.notification({ type: NotificationType.Error })
          : Haptics.impact({ style: kind === 'press' ? ImpactStyle.Medium : ImpactStyle.Light });
    done.catch(() => {});
    return;
  }
  try {
    navigator.vibrate?.(WEB_PATTERN[kind]);
  } catch {
    // Some browsers throw when vibrating before the page has been touched; that is not worth a word
  }
}
