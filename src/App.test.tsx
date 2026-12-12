// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from './App';
import { useChatStore } from './store/useChatStore';

// The test runner has no globals, so renders are not unmounted between tests unless asked
afterEach(cleanup);

// A smoke test: the whole app mounts in Demo Mode and draws the chat list, so a broken import or
// a crash while first rendering fails here instead of on the user's screen.
describe('App', () => {
  it('boots in Demo Mode and lists the demo chats', async () => {
    render(<App />);
    expect(await screen.findAllByText('Saved Messages')).not.toHaveLength(0);
    expect(screen.getByText('Neogram HQ')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Message input' })).toBeTruthy();
  });

  // hostedDemo.test.tsx covers the build with VITE_DEMO_ONLY=true; this pins down what that build leaves out
  it('offers sign-in and the Telegram sticker import in every other build', async () => {
    render(<App />);
    expect(await screen.findAllByText('Saved Messages')).not.toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Sign in to Matrix' })).toBeTruthy();

    act(() => useChatStore.getState().openTelegramImport('https://t.me/addstickers/Animals'));
    const importer = await screen.findByRole('dialog', { name: 'Import Telegram Sticker Pack' });
    const telegramTab = within(importer).getByRole('tab', { name: /Telegram Pack Link/ });
    expect(telegramTab.getAttribute('aria-selected')).toBe('true');
  });
});
