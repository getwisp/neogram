// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

// A smoke test: the whole app mounts in Demo Mode and draws the chat list, so a broken import or
// a crash while first rendering fails here instead of on the user's screen.
describe('App', () => {
  it('boots in Demo Mode and lists the demo chats', async () => {
    render(<App />);
    expect(await screen.findAllByText('Saved Messages')).not.toHaveLength(0);
    expect(screen.getByText('Neogram HQ')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Message input' })).toBeTruthy();
  });
});
