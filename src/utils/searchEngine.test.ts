import { describe, expect, it } from 'vitest';
import type { MatrixUser, UserId } from '../types/matrix';
import { resetFixtures, textEvent } from '../test/fixtures';
import { parseSearchQuery, searchRoomTimeline, splitHighlightSegments } from './searchEngine';

const USERS: Record<UserId, MatrixUser> = {
  '@alice:example.org': {
    userId: '@alice:example.org',
    displayName: 'Alice',
    handle: '@alice',
    avatarColor: 0,
    presence: 'offline',
  },
  '@bob:example.org': {
    userId: '@bob:example.org',
    displayName: 'Bob',
    handle: '@bob',
    avatarColor: 1,
    presence: 'offline',
  },
};

describe('parseSearchQuery', () => {
  it('separates free text, quoted phrases and from: / has: operators', () => {
    const parsed = parseSearchQuery('from:alice has:image "exact phrase" hello');
    expect(parsed.terms).toEqual(['hello']);
    expect(parsed.phrases).toEqual(['exact phrase']);
    expect(parsed.fromFilter).toBe('alice');
    expect(parsed.hasFilters).toEqual(['image']);
    expect(parsed.hasActiveFilter).toBe(true);
  });

  it('reports an empty or whitespace query as inactive', () => {
    expect(parseSearchQuery('').hasActiveFilter).toBe(false);
    expect(parseSearchQuery('   ').hasActiveFilter).toBe(false);
  });
});

describe('searchRoomTimeline', () => {
  it('finds the messages that contain the term, and nothing without a query', () => {
    resetFixtures();
    const events = [
      textEvent('We deploy on Fridays'),
      textEvent('Lunch at noon?'),
      textEvent('deploy notes attached', { senderId: '@bob:example.org' }),
    ];

    expect(searchRoomTimeline(events, parseSearchQuery('deploy'), USERS).map((e) => e.content.body)).toEqual([
      'We deploy on Fridays',
      'deploy notes attached',
    ]);
    expect(searchRoomTimeline(events, parseSearchQuery(''), USERS)).toEqual([]);
    expect(searchRoomTimeline(events, parseSearchQuery('sandwich'), USERS)).toEqual([]);
  });

  it('narrows a match to one sender with from:', () => {
    resetFixtures();
    const events = [textEvent('deploy one'), textEvent('deploy two', { senderId: '@bob:example.org' })];
    expect(searchRoomTimeline(events, parseSearchQuery('from:bob deploy'), USERS).map((e) => e.content.body)).toEqual([
      'deploy two',
    ]);
  });
});

describe('splitHighlightSegments', () => {
  it('splits text into matching and plain parts without losing a character', () => {
    const text = 'Deploy the deploy script';
    const segments = splitHighlightSegments(text, ['deploy']);
    expect(segments.map((s) => s.text).join('')).toBe(text);
    expect(segments.filter((s) => s.match).map((s) => s.text.toLowerCase())).toEqual(['deploy', 'deploy']);
  });
});
