import { describe, expect, it } from 'vitest';
import { detectArrivals } from './timelineArrivals';

const ev = (eventId: string, originServerTs: number, senderId = '@them:x') => ({ eventId, originServerTs, senderId });

describe('detectArrivals', () => {
  it('counts nothing when a chat opens', () => {
    const { arrived } = detectArrivals(null, 'room', [ev('$a', 1), ev('$b', 2)], '@me:x');
    expect(arrived).toEqual([]);
  });

  it('counts a new message at the end', () => {
    const first = detectArrivals(null, 'room', [ev('$a', 1)], '@me:x').state;
    const { arrived } = detectArrivals(first, 'room', [ev('$a', 1), ev('$b', 2)], '@me:x');
    expect(arrived).toEqual(['$b']);
  });

  it('does not count older messages loaded by scrolling up', () => {
    const first = detectArrivals(null, 'room', [ev('$b', 5)], '@me:x').state;
    const { arrived } = detectArrivals(first, 'room', [ev('$a', 1), ev('$b', 5)], '@me:x');
    expect(arrived).toEqual([]);
  });

  it('does not count a sent message twice when the server id replaces the local one', () => {
    const opened = detectArrivals(null, 'room', [ev('$a', 1)], '@me:x').state;
    const sent = detectArrivals(opened, 'room', [ev('$a', 1), ev('~room:txn1', 2, '@me:x')], '@me:x');
    expect(sent.arrived).toEqual(['~room:txn1']);
    const echoed = detectArrivals(sent.state, 'room', [ev('$a', 1), ev('$b', 3, '@me:x')], '@me:x');
    expect(echoed.arrived).toEqual([]);
  });

  it('starts over in another chat, and ignores a catch-up after being offline', () => {
    const first = detectArrivals(null, 'room', [ev('$a', 1)], '@me:x').state;
    expect(detectArrivals(first, 'other', [ev('$x', 9)], '@me:x').arrived).toEqual([]);
    const many = [ev('$a', 1), ...[2, 3, 4, 5, 6, 7].map((ts) => ev(`$n${ts}`, ts))];
    expect(detectArrivals(first, 'room', many, '@me:x').arrived).toEqual([]);
  });
});
