// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScheduleMessageModal } from './components/ScheduleMessageModal';
import { useChatStore } from './store/useChatStore';

const roomId = '!room:example.org';

afterEach(() => {
  cleanup();
  useChatStore.setState({ scheduledMessages: [] });
});

// What the composer's clock button opens: picking when a typed message goes out, and taking back one
// that is already waiting
describe('Send later', () => {
  it('offers a time an hour away and reports it', () => {
    const onSchedule = vi.fn();
    render(
      <ScheduleMessageModal roomId={roomId} canSchedule onSchedule={onSchedule} onClose={() => {}} />
    );

    const before = Date.now();
    fireEvent.click(screen.getByRole('button', { name: /In an hour/ }));

    const at = onSchedule.mock.calls[0][0] as number;
    expect(at).toBeGreaterThanOrEqual(before + 59 * 60_000);
    expect(at).toBeLessThanOrEqual(Date.now() + 61 * 60_000);
  });

  it('lists what is waiting in this chat only, and takes one back', () => {
    useChatStore.setState({
      scheduledMessages: [
        {
          id: 'mine',
          roomId,
          preview: 'later tonight',
          content: { msgtype: 'm.text', body: 'later tonight' },
          sendAt: Date.now() + 60 * 60_000,
        },
        {
          id: 'other',
          roomId: '!other:example.org',
          preview: 'somewhere else',
          content: { msgtype: 'm.text', body: 'somewhere else' },
          sendAt: Date.now() + 60 * 60_000,
        },
      ],
    });

    render(
      <ScheduleMessageModal roomId={roomId} canSchedule={false} onSchedule={() => {}} onClose={() => {}} />
    );

    expect(screen.getByText('later tonight')).toBeTruthy();
    expect(screen.queryByText('somewhere else')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Cancel the message/ }));
    expect(useChatStore.getState().scheduledMessages.map((entry) => entry.id)).toEqual(['other']);
  });

  it('says to write something first when there is nothing to schedule', () => {
    render(
      <ScheduleMessageModal roomId={roomId} canSchedule={false} onSchedule={() => {}} onClose={() => {}} />
    );

    expect(screen.getByText('Write a message first, then pick a time')).toBeTruthy();
    expect((screen.getByRole('button', { name: /In an hour/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
