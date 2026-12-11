import { describe, expect, it } from 'vitest';
import { extractSmartEmbed } from './richEmbeds';

describe('extractSmartEmbed', () => {
  it('reads a room permalink with its event and via servers', () => {
    expect(
      extractSmartEmbed(
        'look at https://matrix.to/#/%23room%3Aexample.org/%24abc%3Aexample.org?via=example.org&via=other.org please',
      ),
    ).toMatchObject({
      kind: 'matrix_to',
      targetKind: 'room',
      targetId: '#room:example.org',
      eventId: '$abc:example.org',
      viaServers: ['example.org', 'other.org'],
    });
  });

  it('reads a room ID link without an event', () => {
    expect(extractSmartEmbed('https://matrix.to/#/!abc:example.org')).toMatchObject({
      kind: 'matrix_to',
      targetKind: 'room',
      targetId: '!abc:example.org',
    });
  });

  it('reads a user link', () => {
    expect(extractSmartEmbed('https://matrix.to/#/@alice:example.org')).toMatchObject({
      kind: 'matrix_to',
      targetKind: 'user',
      targetId: '@alice:example.org',
    });
  });

  it('recognises YouTube links and keeps trailing punctuation out of them', () => {
    expect(extractSmartEmbed('watch https://youtu.be/dQw4w9WgXcQ.')).toMatchObject({
      kind: 'youtube',
      videoId: 'dQw4w9WgXcQ',
      isShorts: false,
    });
    expect(extractSmartEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s')).toMatchObject({
      kind: 'youtube',
      videoId: 'dQw4w9WgXcQ',
    });
  });

  it('returns null for text without a supported link', () => {
    expect(extractSmartEmbed('no links here')).toBeNull();
    expect(extractSmartEmbed('see https://example.org/post/1')).toBeNull();
  });
});
