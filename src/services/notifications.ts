const NOTIF_PREFS_KEY = 'neogram:notifications:v1';

export interface NotificationPrefs {
  desktopEnabled: boolean;
  soundEnabled: boolean;
  showPreview: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  desktopEnabled: true,
  soundEnabled: true,
  showPreview: true,
};

export function loadNotificationPrefs(): NotificationPrefs {
  try {
    const raw = window.localStorage.getItem(NOTIF_PREFS_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return {
      desktopEnabled:
        typeof parsed.desktopEnabled === 'boolean'
          ? parsed.desktopEnabled
          : DEFAULT_NOTIFICATION_PREFS.desktopEnabled,
      soundEnabled:
        typeof parsed.soundEnabled === 'boolean'
          ? parsed.soundEnabled
          : DEFAULT_NOTIFICATION_PREFS.soundEnabled,
      showPreview:
        typeof parsed.showPreview === 'boolean'
          ? parsed.showPreview
          : DEFAULT_NOTIFICATION_PREFS.showPreview,
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

export function saveNotificationPrefs(prefs: NotificationPrefs): void {
  try {
    window.localStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

let sharedAudioCtx: AudioContext | null = null;

/**
 * Plays a gentle, short Telegram-inspired two-tone chime synthesized via Web Audio API
 * (zero external audio asset bytes, graceful no-op if browser blocks autoplay).
 */
export function playNotificationChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    const ctx = sharedAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const playTone = (freq: number, startOffset: number, duration: number, peakGain: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    // Soft C6 (1046.5 Hz) -> E6 (1318.5 Hz) harmonic chime
    playTone(1046.5, 0, 0.14, 0.055);
    playTone(1318.5, 0.075, 0.18, 0.048);
  } catch {
    // ignore audio autoplay restrictions
  }
}

export function showDesktopNotification(opts: {
  title: string;
  body: string;
  tag: string;
  onClick: () => void;
}): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    const notif = new Notification(opts.title, {
      body: opts.body,
      tag: opts.tag,
      silent: true,
    });
    notif.onclick = () => {
      window.focus();
      opts.onClick();
      notif.close();
    };
    window.setTimeout(() => notif.close(), 6000);
  } catch {
    // ignore notification errors (e.g. mobile browsers requiring service worker)
  }
}
