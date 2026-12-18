import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type WatchCallback = (pos: unknown, err?: unknown) => void;

const native = vi.hoisted(() => ({
  platform: 'ios',
  getCurrentPosition: vi.fn(),
  watchPosition: vi.fn(),
  clearWatch: vi.fn(async () => {}),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => native.platform },
  registerPlugin: () => native,
}));

const web = { getCurrentPosition: vi.fn(), watchPosition: vi.fn(() => 7), clearWatch: vi.fn() };
const fix = (latitude: number, longitude: number, accuracy = 12) => ({ coords: { latitude, longitude, accuracy } });

async function load(platform: string) {
  native.platform = platform;
  vi.resetModules();
  return import('./deviceLocation');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('navigator', { geolocation: web });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('deviceLocation in the iOS app', () => {
  it('asks the system, never the web view with its own prompt', async () => {
    const { getDevicePosition } = await load('ios');
    native.getCurrentPosition.mockResolvedValueOnce(fix(52.52, 13.405));
    expect(await getDevicePosition()).toEqual({ lat: 52.52, lon: 13.405, accuracy: 12 });
    expect(web.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('tells a missing permission from location being off and from no fix', async () => {
    const { getDevicePosition } = await load('ios');
    for (const [code, reason] of [
      ['OS-PLUG-GLOC-0003', 'denied'],
      ['OS-PLUG-GLOC-0007', 'off'],
      ['OS-PLUG-GLOC-0010', 'unavailable'],
    ]) {
      native.getCurrentPosition.mockRejectedValueOnce({ code });
      await expect(getDevicePosition()).rejects.toMatchObject({ reason });
    }
  });

  it('keeps following after a timeout, which ends the watch of the plugin, until stopped', async () => {
    const { watchDevicePosition } = await load('ios');
    const callbacks: WatchCallback[] = [];
    native.watchPosition.mockImplementation(async (_options: unknown, callback: WatchCallback) => {
      callbacks.push(callback);
      return `watch${callbacks.length}`;
    });
    const seen = vi.fn();
    const stop = watchDevicePosition(seen);

    callbacks[0](null, { code: 'OS-PLUG-GLOC-0002' });
    expect(callbacks).toHaveLength(1);
    callbacks[0](null, { code: 'OS-PLUG-GLOC-0010' });
    expect(callbacks).toHaveLength(2);
    callbacks[1](fix(1, 2));
    expect(seen).toHaveBeenCalledWith({ lat: 1, lon: 2, accuracy: 12 });

    stop();
    callbacks[1](null, { code: 'OS-PLUG-GLOC-0010' });
    expect(callbacks).toHaveLength(2);
    await vi.waitFor(() => expect(native.clearWatch).toHaveBeenCalledWith({ id: 'watch2' }));
  });
});

describe('deviceLocation in a browser and in the Android app', () => {
  it('uses the web’s own location', async () => {
    for (const platform of ['web', 'android']) {
      const { getDevicePosition, watchDevicePosition } = await load(platform);
      web.getCurrentPosition.mockImplementationOnce((ok: (pos: unknown) => void) => ok(fix(3, 4)));
      expect(await getDevicePosition()).toEqual({ lat: 3, lon: 4, accuracy: 12 });
      watchDevicePosition(vi.fn())();
      expect(web.clearWatch).toHaveBeenCalledWith(7);
    }
    expect(native.getCurrentPosition).not.toHaveBeenCalled();
    expect(native.watchPosition).not.toHaveBeenCalled();
  });
});
