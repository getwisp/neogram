// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { SwipeableRow } from './components/SwipeableRow';
import { useChatStore } from './store/useChatStore';

afterEach(() => {
  cleanup();
  useChatStore.setState({ contextMenu: null });
});

const openMenu = () => {
  const { rooms, openContextMenu } = useChatStore.getState();
  openContextMenu({ kind: 'room', x: 10, y: 10, roomId: rooms[0].roomId });
};

describe('While a context menu is open', () => {
  it('marks the page, so global.css stops the lists from scrolling, until the menu closes', async () => {
    render(<App />);
    await screen.findAllByText('Saved Messages');
    expect(document.documentElement.dataset.contextMenu).toBeUndefined();

    act(openMenu);
    expect(document.documentElement.dataset.contextMenu).toBe('open');
    fireEvent.click(document.body);
    expect(document.documentElement.dataset.contextMenu).toBeUndefined();
  });

  it('does not swipe the chat the finger is still on', () => {
    const archive = { key: 'archive', label: 'Archive', icon: null, color: 'grey', run: vi.fn() };
    const { container } = render(
      <SwipeableRow leading={[]} trailing={[archive]} enabled>
        <span>Chat</span>
      </SwipeableRow>,
    );
    const row = container.querySelector('.swipe-row')!;
    const swipe = () => {
      fireEvent.touchStart(row, { touches: [{ clientX: 300, clientY: 10 }] });
      fireEvent.touchMove(row, { touches: [{ clientX: 20, clientY: 10 }] });
      fireEvent.touchEnd(row, { touches: [] });
    };

    act(openMenu);
    swipe();
    expect(archive.run).not.toHaveBeenCalled();

    act(() => useChatStore.getState().openContextMenu(null));
    swipe();
    expect(archive.run).toHaveBeenCalledTimes(1);
  });
});
