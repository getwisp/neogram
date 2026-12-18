import { useEffect, useState, type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  ArrowLeft,
  Bell,
  ChevronRight,
  Eye,
  HardDrive,
  Keyboard,
  Palette,
  Server,
  Settings,
  ShieldCheck,
  Vibrate,
  Volume2,
  X,
} from 'lucide-react';
import { getFontMeta, getThemeMeta } from '../config/appearance';
import { DEMO_ONLY } from '../config/hosting';
import { useMediaQuery } from '../hooks/useMediaQuery';
import {
  getBrowserNotificationPermission,
  playNotificationChime,
  requestBrowserNotificationPermission,
} from '../services/notifications';
import { canVibrate, haptic } from '../services/haptics';
import { PHONE_LAYOUT_QUERY, useChatStore } from '../store/useChatStore';

function Switch({ on }: { on: boolean }) {
  return <span className={`settings-switch${on ? ' on' : ''}`} aria-hidden="true" />;
}

interface RowProps {
  icon: ReactNode;
  label: string;
  hint?: string;
  onClick: () => void;
  /** A setting that is on or off: the row is a switch. Without it, the row opens another dialog */
  checked?: boolean;
}

function Row({ icon, label, hint, onClick, checked }: RowProps) {
  const isSwitch = checked !== undefined;
  return (
    <button
      type="button"
      className="settings-row"
      onClick={() => {
        onClick();
        // Called after the change, so turning Vibration on is felt and turning it off is not
        if (isSwitch) haptic('tick');
      }}
      role={isSwitch ? 'switch' : undefined}
      aria-checked={isSwitch ? checked : undefined}
    >
      <span className="settings-row-icon">{icon}</span>
      <span className="settings-row-text">
        <span>{label}</span>
        {hint && <span className="settings-row-hint">{hint}</span>}
      </span>
      {isSwitch ? <Switch on={checked} /> : <ChevronRight size={18} className="settings-row-chevron" />}
    </button>
  );
}

/**
 * Telegram's Settings: every setting in one place, in sections. On a phone it is a page of its own
 * that slides in; elsewhere a dialog. The detailed settings keep their own dialogs, which open on top,
 * and closing one of them comes back here.
 */
export function SettingsModal() {
  const setOpen = useChatStore((s) => s.setSettingsOpen);
  const session = useChatStore((s) => s.session);
  const security = useChatStore((s) => s.security);
  const theme = useChatStore((s) => s.theme);
  const fontFamily = useChatStore((s) => s.fontFamily);
  const showToast = useChatStore((s) => s.showToast);
  const notificationPrefs = useChatStore((s) => s.notificationPrefs);
  const setNotificationPrefs = useChatStore((s) => s.setNotificationPrefs);
  const chatPrefs = useChatStore((s) => s.chatPrefs);
  const setChatPrefs = useChatStore((s) => s.setChatPrefs);
  const setAppearanceOpen = useChatStore((s) => s.setAppearanceOpen);
  const setStorageUsageOpen = useChatStore((s) => s.setStorageUsageOpen);
  const setLoginModalOpen = useChatStore((s) => s.setLoginModalOpen);
  const setSecurityModalOpen = useChatStore((s) => s.setSecurityModalOpen);
  const setShortcutsOpen = useChatStore((s) => s.setShortcutsOpen);

  const onPhone = useMediaQuery(PHONE_LAYOUT_QUERY);
  // Only a touch screen has an on-screen keyboard; a mouse or trackpad means a keyboard for shortcuts
  const touchScreen = useMediaQuery('(pointer: coarse)');
  const hasFinePointer = useMediaQuery('(any-pointer: fine)');
  const [permState, setPermState] = useState(() => getBrowserNotificationPermission());

  useEffect(() => {
    // Escape first closes a dialog opened from here (App.tsx does that), and only then Settings. This
    // listens in the capture phase, before App.tsx has closed that dialog, to see whether one is open
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && document.querySelectorAll('.modal-backdrop').length <= 1) setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [setOpen]);

  const desktopAlertsOn = notificationPrefs.desktopEnabled && permState === 'granted';

  const toggleDesktopAlerts = async () => {
    if (desktopAlertsOn) {
      setNotificationPrefs({ desktopEnabled: false });
      return;
    }
    const nextPerm = await requestBrowserNotificationPermission();
    setPermState(nextPerm);
    if (nextPerm === 'granted') {
      setNotificationPrefs({ desktopEnabled: true });
    } else if (nextPerm === 'denied') {
      setNotificationPrefs({ desktopEnabled: false });
      showToast('Notifications blocked in browser site settings');
    }
  };

  const themeMeta = getThemeMeta(theme);
  const fontMeta = getFontMeta(fontFamily);

  return (
    <div
      className="modal-backdrop settings-backdrop"
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
    >
      <div className="modal-card settings-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header settings-header">
          {onPhone ? (
            <>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Back">
                <ArrowLeft size={20} />
              </button>
              <span id="settings-title" className="settings-title">Settings</span>
            </>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <Settings size={18} color="var(--accent)" />
                <span id="settings-title">Settings</span>
              </div>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">
                <X size={18} />
              </button>
            </>
          )}
        </div>

        <div className="settings-body">
          <div className="settings-section-label">Chats</div>
          {touchScreen && (
            <Row
              icon={<Keyboard size={19} />}
              label="Keep keyboard open after sending"
              hint="Write the next message right away"
              checked={chatPrefs.keepKeyboardOpen}
              onClick={() => setChatPrefs({ keepKeyboardOpen: !chatPrefs.keepKeyboardOpen })}
            />
          )}
          {touchScreen && canVibrate() && (
            <Row
              icon={<Vibrate size={19} />}
              label="Vibration"
              hint="A short tap when holding, sending, reacting or swiping"
              checked={chatPrefs.vibration}
              onClick={() => setChatPrefs({ vibration: !chatPrefs.vibration })}
            />
          )}
          <Row
            icon={<Palette size={19} />}
            label="Themes and fonts"
            hint={`${themeMeta.shortName} · ${fontMeta.name}`}
            onClick={() => setAppearanceOpen(true)}
          />

          <div className="settings-section-label">Notifications</div>
          {/* Left out in the Android and iOS apps, whose web views show no browser notifications,
              and wherever else the browser has none */}
          {permState !== 'unsupported' && !Capacitor.isNativePlatform() && (
            <Row
              icon={<Bell size={19} />}
              label="Desktop alerts"
              hint={permState === 'denied' ? 'Blocked in the browser settings' : undefined}
              checked={desktopAlertsOn}
              onClick={() => void toggleDesktopAlerts()}
            />
          )}
          <Row
            icon={<Volume2 size={19} />}
            label="Message sound"
            checked={notificationPrefs.soundEnabled}
            onClick={() => {
              const next = !notificationPrefs.soundEnabled;
              setNotificationPrefs({ soundEnabled: next });
              if (next) playNotificationChime();
            }}
          />
          <Row
            icon={<Eye size={19} />}
            label="Message previews"
            hint="Show the text of new messages in alerts"
            checked={notificationPrefs.showPreview}
            onClick={() => setNotificationPrefs({ showPreview: !notificationPrefs.showPreview })}
          />

          <div className="settings-section-label">Privacy and security</div>
          <Row
            icon={<ShieldCheck size={19} />}
            label="Encryption and verification"
            hint={security.deviceVerified ? 'This device is verified' : 'Verify this device'}
            onClick={() => setSecurityModalOpen(true)}
          />

          {/* The media cache belongs to a signed-in account; the GitHub Pages demo never has one */}
          {!DEMO_ONLY && (
            <>
              <div className="settings-section-label">Data and storage</div>
              <Row
                icon={<HardDrive size={19} />}
                label="Storage usage"
                onClick={() => setStorageUsageOpen(true)}
              />

              <div className="settings-section-label">Account</div>
              <Row
                icon={<Server size={19} />}
                label={session ? 'Matrix session' : 'Sign in to Matrix'}
                hint={session ? `${session.serverName} · ${session.deviceId}` : 'Homeserver discovery and login'}
                onClick={() => setLoginModalOpen(true)}
              />
            </>
          )}

          {/* Shortcuts need a keyboard: shown where there is a mouse or trackpad, not on a phone */}
          {hasFinePointer && (
            <>
              <div className="settings-section-label">Help</div>
              <Row
                icon={<Keyboard size={19} />}
                label="Keyboard shortcuts"
                onClick={() => setShortcutsOpen(true)}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
