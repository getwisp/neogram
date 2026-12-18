import { Capacitor, registerPlugin } from '@capacitor/core';
import type { GeolocationPlugin } from '@capacitor/geolocation';

/**
 * Where this device is. In a browser and in the Android app that is the web's own
 * navigator.geolocation. The iOS app asks the system instead, through @capacitor/geolocation: the web
 * view there puts a prompt of its own ("localhost would like to use your current location") on top of
 * the app's, and forgets the answer. The Android app leaves the plugin out (capacitor.config.ts),
 * since there it needs Google Play services.
 */

export interface DevicePosition {
  lat: number;
  lon: number;
  /** In metres */
  accuracy?: number;
}

/** denied: not allowed for Neogram; off: location is turned off on the device; unavailable: no fix in time */
export type LocationFailure = 'denied' | 'off' | 'unavailable';

export class DeviceLocationError extends Error {
  readonly reason: LocationFailure;
  constructor(reason: LocationFailure) {
    super(`Location ${reason}`);
    this.name = 'DeviceLocationError';
    this.reason = reason;
  }
}

const useNativeLocation = Capacitor.getPlatform() === 'ios';
// Registered here rather than imported, so the bundle does not carry the plugin's web version
const NativeLocation = registerPlugin<GeolocationPlugin>('Geolocation');

const ONE_FIX = { enableHighAccuracy: true, timeout: 10_000 };
const FOLLOW = { enableHighAccuracy: true, maximumAge: 5_000, timeout: 10_000 };

interface PluginOrWebPosition {
  coords: { latitude: number; longitude: number; accuracy: number };
}

const toPosition = ({ coords }: PluginOrWebPosition): DevicePosition => ({
  lat: coords.latitude,
  lon: coords.longitude,
  accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : undefined,
});

/** The plugin's error codes (GeolocationError.swift), such as OS-PLUG-GLOC-0003 */
const nativeCode = (err: unknown) => Number(/\d+$/.exec(String((err as { code?: unknown } | null)?.code ?? ''))?.[0]);
const NATIVE_DENIED = [3, 8];
const NATIVE_LOCATION_OFF = 7;
const NATIVE_TIMEOUT = 10;

function nativeFailure(err: unknown): LocationFailure {
  const code = nativeCode(err);
  if (NATIVE_DENIED.includes(code)) return 'denied';
  return code === NATIVE_LOCATION_OFF ? 'off' : 'unavailable';
}

/** The device's position now. Throws DeviceLocationError */
export async function getDevicePosition(): Promise<DevicePosition> {
  if (useNativeLocation) {
    try {
      return toPosition(await NativeLocation.getCurrentPosition(ONE_FIX));
    } catch (err) {
      throw new DeviceLocationError(nativeFailure(err));
    }
  }
  if (!navigator.geolocation) throw new DeviceLocationError('unavailable');
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(toPosition(pos)),
      (err) => reject(new DeviceLocationError(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable')),
      ONE_FIX,
    );
  });
}

/** Calls back with the device's position as it moves, until the returned function is called */
export function watchDevicePosition(onPosition: (pos: DevicePosition) => void): () => void {
  if (useNativeLocation) {
    let stopped = false;
    let watch: Promise<string>;
    const start = () => {
      watch = NativeLocation.watchPosition(FOLLOW, (pos, err) => {
        if (stopped) return;
        if (pos) onPosition(toPosition(pos));
        // The plugin drops a watch that went without a fix for too long, as in a tunnel. After any
        // other error it goes on by itself
        else if (nativeCode(err) === NATIVE_TIMEOUT) start();
      });
      watch.catch(() => {});
    };
    start();
    return () => {
      stopped = true;
      void watch.then((id) => NativeLocation.clearWatch({ id })).catch(() => {});
    };
  }
  if (typeof navigator === 'undefined' || !navigator.geolocation) return () => {};
  const id = navigator.geolocation.watchPosition((pos) => onPosition(toPosition(pos)), () => {}, FOLLOW);
  return () => navigator.geolocation.clearWatch(id);
}

const FAILURE_TEXT: Record<LocationFailure, string> = {
  denied: 'Neogram may not use your location. You can allow it in the system settings',
  off: 'Location is turned off on this device',
  unavailable: 'Could not find your location. Try again',
};

export function locationFailureText(err: unknown): string {
  return FAILURE_TEXT[err instanceof DeviceLocationError ? err.reason : 'unavailable'];
}
