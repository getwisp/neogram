import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  setIncomingShare: vi.fn(),
  showToast: vi.fn(),
  listener: undefined as ((event: unknown) => void) | undefined,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
    convertFileSrc: (uri: string) => uri.replace('file://', 'capacitor://localhost/_capacitor_file_'),
  },
}));
vi.mock('@capgo/capacitor-share-target', () => ({
  CapacitorShareTarget: {
    addListener: vi.fn(async (_name: string, listener: (event: unknown) => void) => {
      mocks.listener = listener;
      return { remove: vi.fn() };
    }),
  },
}));
vi.mock('../store/useChatStore', () => ({
  useChatStore: { getState: () => ({ setIncomingShare: mocks.setIncomingShare, showToast: mocks.showToast }) },
}));
// The chat the last share went to, which the modal opens instead of asking
vi.mock('./shareTargetMemory', () => ({
  lastSharedChat: () => '!hq:example.org',
  rememberSharedChat: vi.fn(),
}));

const { listenForSharedContent } = await import('./shareTarget');

const answer = (status: number) => ({
  ok: status >= 200 && status < 300,
  status,
  blob: async () => new Blob(['data']),
});

async function share(name: string, mimeType: string) {
  listenForSharedContent();
  await vi.waitFor(() => expect(mocks.listener).toBeDefined());
  mocks.listener?.({ title: '', texts: [], files: [{ uri: `file:///group/${name}`, name, mimeType }] });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listener = undefined;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('shareTarget', () => {
  // Capacitor on iOS sends video and audio files without an HTTP status
  it('takes a shared video that comes without an HTTP status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(0)));
    await share('clip.mov', 'video/quicktime');

    await vi.waitFor(() => expect(mocks.setIncomingShare).toHaveBeenCalled());
    const { files } = mocks.setIncomingShare.mock.calls[0][0] as { files: File[] };
    expect(files.map((f) => [f.name, f.type])).toEqual([['clip.mov', 'video/quicktime']]);
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('says so when a shared file cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(404)));
    await share('gone.jpg', 'image/jpeg');

    await vi.waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith('Some shared files could not be read'));
    expect(mocks.setIncomingShare).not.toHaveBeenCalled();
  });

  it('passes on the chat the last share went to, so the picker can be skipped', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200)));
    await share('photo.jpg', 'image/jpeg');

    await vi.waitFor(() => expect(mocks.setIncomingShare).toHaveBeenCalled());
    const shared = mocks.setIncomingShare.mock.calls[0][0] as { preferredRoomId?: string };
    expect(shared.preferredRoomId).toBe('!hq:example.org');
  });
});
