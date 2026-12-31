// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { lastSharedChat, rememberSharedChat } from './shareTargetMemory';

afterEach(() => {
  rememberSharedChat(null);
  globalThis.localStorage.clear();
});

// The chat a share from another app goes to, kept so the next share can open it without asking
describe('shareTargetMemory', () => {
  it('remembers the chat and hands it back', () => {
    expect(lastSharedChat()).toBeNull();
    rememberSharedChat('!hq:example.org');
    expect(lastSharedChat()).toBe('!hq:example.org');
  });

  it('replaces it when another chat is picked', () => {
    rememberSharedChat('!hq:example.org');
    rememberSharedChat('!anna:example.org');
    expect(lastSharedChat()).toBe('!anna:example.org');
  });

  it('forgets it when there is nothing to remember', () => {
    rememberSharedChat('!hq:example.org');
    rememberSharedChat(null);
    expect(lastSharedChat()).toBeNull();
  });
});
