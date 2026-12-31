// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from './App';
import { useChatStore } from './store/useChatStore';
import { rememberSharedChat } from './services/shareTargetMemory';

afterEach(() => {
  cleanup();
  rememberSharedChat(null);
  useChatStore.setState({ incomingShare: null, pendingAttachments: [] });
});

// What the Android share sheet hands to Neogram (src/services/shareTarget.ts) goes into the store as
// incomingShare; from there the user picks a chat and finds it in that chat's composer
describe('Sharing into Neogram from another app', () => {
  it('asks for a chat, then puts the files and text into its composer', async () => {
    render(<App />);
    await screen.findAllByText('Saved Messages');

    // A document rather than a photo: jsdom cannot make the preview URL a photo gets
    const doc = new File(['%PDF-1.7'], 'plan.pdf', { type: 'application/pdf' });
    act(() => useChatStore.getState().setIncomingShare({ files: [doc], text: 'https://matrix.org' }));

    const picker = await screen.findByRole('dialog', { name: 'Share to…' });
    expect(within(picker).getByText('a file with text')).toBeTruthy();
    fireEvent.click(within(picker).getByRole('option', { name: /Neogram HQ/ }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Share to…' })).toBeNull());
    const state = useChatStore.getState();
    const hq = state.rooms.find((r) => r.name === 'Neogram HQ');
    expect(state.activeRoomId).toBe(hq?.roomId);
    expect(state.incomingShare).toBeNull();
    const input = screen.getByRole('textbox', { name: 'Message input' }) as HTMLTextAreaElement;
    expect(input.value).toContain('https://matrix.org');
    await waitFor(() =>
      expect(useChatStore.getState().pendingAttachments.map((a) => a.filename)).toEqual(['plan.pdf']),
    );
  });

  it('drops the share when the picker is cancelled', async () => {
    render(<App />);
    await screen.findAllByText('Saved Messages');
    act(() => useChatStore.getState().setIncomingShare({ files: [], text: 'hello' }));

    const picker = await screen.findByRole('dialog', { name: 'Share to…' });
    fireEvent.click(within(picker).getByRole('button', { name: 'Cancel sharing' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Share to…' })).toBeNull());
    expect(useChatStore.getState().incomingShare).toBeNull();
  });

  // Sharing the same way twice should not need a search through the list, but which chat it goes to
  // stays a choice: the last one is first, not chosen
  it('puts the chat the last share went to first, and still asks', async () => {
    render(<App />);
    await screen.findAllByText('Saved Messages');

    const hq = useChatStore.getState().rooms.find((r) => r.name === 'Neogram HQ');
    expect(hq).toBeTruthy();
    rememberSharedChat(hq!.roomId);

    const doc = new File(['%PDF-1.7'], 'plan.pdf', { type: 'application/pdf' });
    act(() => useChatStore.getState().setIncomingShare({ files: [doc], text: '', preferredRoomId: hq!.roomId }));

    const picker = await screen.findByRole('dialog', { name: 'Share to…' });
    const first = within(picker).getAllByRole('option')[0];
    expect(first.textContent).toContain('Neogram HQ');
    expect(first.textContent).toContain('Last used');

    fireEvent.click(first);
    await waitFor(() => expect(useChatStore.getState().activeRoomId).toBe(hq!.roomId));
    expect(useChatStore.getState().incomingShare).toBeNull();
    await waitFor(() =>
      expect(useChatStore.getState().pendingAttachments.map((a) => a.filename)).toEqual(['plan.pdf']),
    );

    // And the send dialog still offers the other chat, without going back through the list
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const again = await screen.findByRole('dialog', { name: 'Share to…' });
    expect(within(again).getByText('a file')).toBeTruthy();
  });

  it('asks again when the chat the last share went to is gone', async () => {
    render(<App />);
    await screen.findAllByText('Saved Messages');
    act(() =>
      useChatStore.getState().setIncomingShare({
        files: [],
        text: 'hello',
        preferredRoomId: '!gone:example.org',
      })
    );

    const picker = await screen.findByRole('dialog', { name: 'Share to…' });
    expect(within(picker).getByText('Text')).toBeTruthy();
    expect(within(picker).queryByText('Last used')).toBeNull();
    expect(within(picker).getAllByRole('option')[0].textContent).toContain('Saved Messages');
  });
});
