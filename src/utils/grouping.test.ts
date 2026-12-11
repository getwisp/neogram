import { describe, expect, it, beforeEach } from 'vitest';
import type { MatrixTimelineEvent } from '../types/matrix';
import { imageEvent, membershipNotice, resetFixtures, textEvent } from '../test/fixtures';
import { buildGroupedTimeline } from './grouping';

const BOB = '@bob:example.org';

/** Items apart from date dividers, which every timeline starts with */
const content = (events: MatrixTimelineEvent[]) =>
  buildGroupedTimeline(events, '@me:example.org', false).filter((item) => item.kind !== 'date');
const messages = (events: MatrixTimelineEvent[]) =>
  content(events).filter((item) => item.kind === 'message');
const albums = (events: MatrixTimelineEvent[]) =>
  content(events).filter((item) => item.kind === 'album');

describe('buildGroupedTimeline', () => {
  beforeEach(resetFixtures);

  it('puts consecutive photos from one sender into an album', () => {
    const items = albums([imageEvent(), imageEvent(), imageEvent()]);
    expect(items).toHaveLength(1);
    expect(items[0].events).toHaveLength(3);
  });

  it('splits an album after ten photos, like Telegram', () => {
    const items = albums(Array.from({ length: 12 }, () => imageEvent()));
    expect(items.map((item) => item.events.length)).toEqual([10, 2]);
  });

  it('ends an album at its second caption so no caption is dropped', () => {
    expect(content([imageEvent({ caption: 'first' }), imageEvent(), imageEvent({ caption: 'second' })]).map((item) => item.kind)).toEqual(
      ['album', 'message'],
    );
  });

  it('keeps photos from different senders apart', () => {
    const items = albums([imageEvent(), imageEvent({ senderId: BOB })]);
    expect(items).toHaveLength(0);
  });

  it('gives a run of messages from one sender first / middle / last positions', () => {
    const items = messages([textEvent('one'), textEvent('two'), textEvent('three')]);
    expect(items.map((item) => item.position)).toEqual(['first', 'middle', 'last']);
  });

  it('starts a new group for another sender or after five quiet minutes', () => {
    const items = messages([
      textEvent('one'),
      textEvent('two', { senderId: BOB }),
      textEvent('three', { seconds: 420 }),
    ]);
    expect(items.map((item) => item.position)).toEqual(['single', 'single', 'single']);
  });

  it('collapses three or more membership notices in a row into one', () => {
    const quiet = messages([membershipNotice('Bob joined the room'), membershipNotice('Carol joined the room')]);
    expect(quiet).toHaveLength(2);

    resetFixtures();
    const burst = messages([
      membershipNotice('Bob joined the room'),
      membershipNotice('Carol joined the room'),
      membershipNotice('Dan joined the room'),
      membershipNotice('Eve joined the room'),
    ]);
    expect(burst).toHaveLength(1);
  });
});
