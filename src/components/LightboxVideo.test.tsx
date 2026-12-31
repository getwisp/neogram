// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { endMediaProgress, reportMediaProgress } from '../services/mediaProgress';
import { useChatStore } from '../store/useChatStore';
import type { MessageMedia } from '../types/matrix';
import { LightboxVideo } from './LightboxVideo';

const MXC = 'mxc://example.org/clip';
const MB = 1024 * 1024;

const media: MessageMedia = {
  kind: 'video',
  name: 'clip.mp4',
  mimeType: 'video/mp4',
  sizeBytes: 48 * MB,
  width: 1280,
  height: 720,
  mxcUrl: MXC,
};

/** Lets the test decide when the download finishes */
function holdDownload() {
  let finish: (url: string) => void = () => {};
  const pending = new Promise<string>((resolve) => {
    finish = resolve;
  });
  useChatStore.setState({ resolveMediaUrl: vi.fn(() => pending) });
  return (url: string) => act(async () => finish(url));
}

afterEach(() => {
  cleanup();
  useChatStore.setState({ session: null });
  endMediaProgress(MXC);
});

describe('LightboxVideo', () => {
  it('shows how much of the video has arrived, then plays it', async () => {
    const finish = holdDownload();
    const onLoaded = vi.fn();
    render(<LightboxVideo media={media} poster="" onLoaded={onLoaded} />);

    // Before the first bytes: the size it is going to load
    expect(screen.getByRole('status').textContent).toContain('Loading 48.0 MB');

    act(() => reportMediaProgress(MXC, { loaded: 12 * MB, total: 48 * MB }));
    expect(screen.getByRole('status').textContent).toContain('12.0 MB of 48.0 MB');

    await finish('blob:clip');
    const video = document.querySelector('video');
    expect(video?.getAttribute('src')).toBe('blob:clip');
    expect(screen.queryByRole('status')).toBeNull();
    expect(onLoaded).toHaveBeenLastCalledWith('blob:clip');
  });

  it('says so when the video cannot be loaded', async () => {
    useChatStore.setState({ resolveMediaUrl: vi.fn(() => Promise.reject(new Error('HTTP 404'))) });
    render(<LightboxVideo media={media} poster="" onLoaded={() => {}} />);
    await act(async () => {});
    expect(screen.getByRole('status').textContent).toContain('Could not load the video');
  });

  // A video that needs no decryption is playable where it lies, so the browser streams it: no
  // download, no ring, and seeking works before the whole file is here
  it('plays an unencrypted video from the homeserver without downloading it first', () => {
    useChatStore.setState({
      session: {
        userId: '@me:example.org',
        deviceId: 'DEVICE',
        accessToken: 'token',
        baseUrl: 'https://matrix.example.org',
      } as never,
    });

    render(<LightboxVideo media={media} poster="" onLoaded={() => {}} />);

    const video = document.querySelector('video');
    expect(video?.getAttribute('src')).toContain('/_matrix/client/v1/media/download/example.org/clip');
    expect(video?.getAttribute('src')).toContain('access_token=token');
    expect(screen.queryByRole('status')).toBeNull();
  });
});
