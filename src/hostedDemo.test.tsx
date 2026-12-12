// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MatrixSession } from './services/sessionStorage';

// What a full build leaves in localStorage on this origin after signing in
const SAVED_SESSION: MatrixSession = {
  baseUrl: 'https://matrix.example.org',
  serverName: 'example.org',
  userId: '@someone:example.org',
  accessToken: 'syt_example',
  deviceId: 'EXAMPLE',
  specVersions: [],
  loggedInAt: 0,
};

// The build published on GitHub Pages is this app with VITE_DEMO_ONLY=true. The flag has to be in
// place before any app module is evaluated, so the app is imported inside the tests, and the test
// runner has no globals, so the cleanup is explicit.
beforeAll(() => {
  vi.stubEnv('VITE_DEMO_ONLY', 'true');
  window.localStorage.setItem('neogram:matrixSession:v1', JSON.stringify(SAVED_SESSION));
});

afterEach(async () => {
  cleanup();
  const { useChatStore } = await import('./store/useChatStore');
  useChatStore.setState({
    session: null,
    leftDrawerOpen: false,
    securityModalOpen: false,
    telegramImportOpen: false,
  });
});

async function mountHostedDemo() {
  const { App } = await import('./App');
  const { useChatStore } = await import('./store/useChatStore');
  render(<App />);
  await screen.findAllByText('Saved Messages');
  return useChatStore;
}

describe('build with VITE_DEMO_ONLY=true', () => {
  it('ignores a session saved on this origin', async () => {
    const useChatStore = await mountHostedDemo();
    expect(useChatStore.getState().session).toBeNull();
    expect(useChatStore.getState().adapterMode).toBe('mock');
  });

  it('never brings the live adapter up', async () => {
    const useChatStore = await mountHostedDemo();
    // Long enough for an unguarded mount to fetch the SDK chunk and start it
    await act(async () => {
      useChatStore.getState().setSession(SAVED_SESSION);
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(useChatStore.getState().adapterMode).toBe('mock');
  });

  it('offers no way to sign in to a homeserver', async () => {
    const useChatStore = await mountHostedDemo();
    expect(screen.queryByRole('button', { name: 'Sign in to Matrix' })).toBeNull();

    act(() => useChatStore.getState().setLeftDrawerOpen(true));
    const drawer = await screen.findByRole('dialog', { name: 'Main navigation' });
    expect(within(drawer).queryByText(/Sign in to Matrix/)).toBeNull();
    // The status pill is plain text here, not a button that opens the login form
    expect(within(drawer).getByText('Demo Mode').tagName).not.toBe('BUTTON');
  });

  it('asks for no recovery key', async () => {
    const useChatStore = await mountHostedDemo();
    act(() => useChatStore.getState().setSecurityModalOpen(true));
    const security = await screen.findByRole('dialog', {
      name: 'Encryption and Device Verification',
    });
    expect(within(security).queryByRole('tab', { name: /Recovery Key/ })).toBeNull();
    expect(within(security).queryByRole('button', { name: /Use Recovery Key/ })).toBeNull();
  });

  it('asks for no GIF search key', async () => {
    await mountHostedDemo();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle stickers and emoji picker' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'GIFs' }));
    await screen.findByRole('textbox', { name: 'Search GIFs' });
    expect(screen.queryByRole('button', { name: 'GIF search settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Connect Giphy/ })).toBeNull();
  });

  it('imports sticker packs from local images only', async () => {
    const useChatStore = await mountHostedDemo();
    act(() => useChatStore.getState().openTelegramImport('https://t.me/addstickers/Animals'));
    const importer = await screen.findByRole('dialog', { name: 'Import Sticker Pack' });
    expect(within(importer).queryByRole('tab', { name: /Telegram Pack Link/ })).toBeNull();
    expect(within(importer).queryByText(/Bot Token/)).toBeNull();
    const localTab = within(importer).getByRole('tab', { name: /Local Images/ });
    expect(localTab.getAttribute('aria-selected')).toBe('true');
  });
});
