// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { loadScheduledMessages, saveScheduledMessages, type ScheduledMessage } from './scheduledMessages';

const KEY = 'neogram:scheduledMessages:v1';

function message(id: string, sendAt: number): ScheduledMessage {
  return {
    id,
    roomId: '!room:example.org',
    preview: id,
    sendAt,
    content: { msgtype: 'm.text', body: id },
  };
}

afterEach(() => {
  globalThis.localStorage.clear();
});

// What waits for a time to go out, kept in the browser so it survives a reload
describe('scheduledMessages', () => {
  it('keeps what was saved, soonest first', () => {
    saveScheduledMessages([message('late', 2_000), message('soon', 1_000)]);
    expect(loadScheduledMessages().map((entry) => entry.id)).toEqual(['soon', 'late']);
  });

  it('drops anything that is not one of these', () => {
    globalThis.localStorage.setItem(KEY, JSON.stringify([{ id: 7 }, message('kept', 1_000), 'nonsense']));
    expect(loadScheduledMessages().map((entry) => entry.id)).toEqual(['kept']);
  });

  it('answers nothing when the storage holds junk', () => {
    globalThis.localStorage.setItem(KEY, '{not json');
    expect(loadScheduledMessages()).toEqual([]);
  });

  it('answers nothing when there is no storage at all', () => {
    expect(loadScheduledMessages()).toEqual([]);
    expect(() => saveScheduledMessages([message('a', 1_000)])).not.toThrow();
  });
});
