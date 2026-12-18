// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComposerPopovers } from './components/ComposerPopovers';
import { LocationCard } from './components/LocationCard';
import { MapMenu } from './components/MapMenu';
import { useChatStore } from './store/useChatStore';
import type { MatrixRoom } from './types/matrix';

const device = vi.hoisted(() => ({ getDevicePosition: vi.fn() }));
vi.mock('./services/deviceLocation', async (original) => ({ ...(await original<object>()), ...device }));
const { DeviceLocationError } = await import('./services/deviceLocation');

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useChatStore.setState({ mapMenu: null });
});

// The store has no chats before the app has started; the dialog only needs to know who is in this one
const room = { roomId: '!room:example.org', memberIds: [] } as unknown as MatrixRoom;
const openDialog = () => render(<ComposerPopovers kind="location" room={room} onClose={() => {}} />);
const send = () => screen.getByRole('button', { name: 'Send Location Pin' }) as HTMLButtonElement;
const coordinates = () => screen.getByPlaceholderText('lat, lon or geo:lat,lon') as HTMLInputElement;

describe('Sharing a location', () => {
  it('looks for the own location right away, and has nothing to send until it is found', async () => {
    let found: (pos: object) => void = () => {};
    device.getDevicePosition.mockReturnValue(new Promise((resolve) => (found = resolve)));
    openDialog();
    expect(screen.getByRole('status').textContent).toContain('Finding your location');
    expect(coordinates().value).toBe('');
    expect(send().disabled).toBe(true);

    await act(async () => found({ lat: 52.52, lon: 13.405, accuracy: 8.4 }));
    expect(coordinates().value).toBe('geo:52.520000,13.405000;u=8');
    expect(send().disabled).toBe(false);
  });

  it('keeps coordinates typed while it was still looking', async () => {
    let found: (pos: object) => void = () => {};
    device.getDevicePosition.mockReturnValue(new Promise((resolve) => (found = resolve)));
    openDialog();
    fireEvent.change(coordinates(), { target: { value: '1, 2' } });
    await act(async () => found({ lat: 52.52, lon: 13.405 }));
    expect(coordinates().value).toBe('1, 2');
  });

  it('says why there is no location, and tries again', async () => {
    device.getDevicePosition.mockRejectedValueOnce(new DeviceLocationError('off'));
    openDialog();
    expect(await screen.findByText(/Location is turned off/)).toBeTruthy();
    device.getDevicePosition.mockResolvedValueOnce({ lat: 3, lon: 4 });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try Again' })));
    expect(coordinates().value).toBe('geo:3.000000,4.000000');
  });
});

describe('Opening a shared location', () => {
  it('asks which map to open it in', () => {
    render(
      <>
        <LocationCard location={{ lat: 52.52, lon: 13.405, geoUri: 'geo:52.52,13.405' }} />
        <MapMenu />
      </>,
    );
    fireEvent.click(screen.getByRole('link'));
    const menu = screen.getByRole('menu', { name: 'Open location in' });
    const google = within(menu).getByRole('menuitem', { name: 'Google Maps' }) as HTMLAnchorElement;
    expect(google.href).toContain('query=52.520000%2C13.405000');
    expect(within(menu).getByRole('menuitem', { name: 'OpenStreetMap' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
