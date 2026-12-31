import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Film } from 'lucide-react';
import { useMatrixMedia, useMediaDownloadProgress } from '../hooks/useMatrixMedia';
import { streamableMediaUrls } from '../services/matrixMedia';
import { useChatStore } from '../store/useChatStore';
import type { MessageMedia } from '../types/matrix';
import { formatBytes } from '../utils/format';

interface LightboxVideoProps {
  media: MessageMedia;
  /** The poster image, shown while the video loads; empty when there is none */
  poster: string;
  style?: CSSProperties;
  /** Told the playable address once the video has loaded, for the viewer's download button */
  onLoaded: (url: string | null) => void;
}

const RING_RADIUS = 22;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/**
 * A video in the full-screen viewer (Lightbox.tsx). Matrix media sits behind the account's access
 * token. A video that needs no decryption is played from the homeserver itself, so the browser starts
 * it and seeks without waiting for all of it (src/services/matrixMedia.ts); an encrypted one has to be
 * decrypted as a whole and is downloaded first, the poster showing a ring and "12.0 MB of 48.0 MB".
 * Either way it then plays with the browser's controls.
 */
export function LightboxVideo({ media, poster, style, onLoaded }: LightboxVideoProps) {
  const session = useChatStore((s) => s.session);
  const source = useMemo(
    () => ({
      previewUrl: media.previewUrl && !media.mxcUrl && !media.encryptedFile ? media.previewUrl : undefined,
      mxcUrl: media.mxcUrl,
      encryptedFile: media.encryptedFile,
      mimeType: media.mimeType,
    }),
    [media.previewUrl, media.mxcUrl, media.encryptedFile, media.mimeType]
  );

  // An encrypted video has no address to stream from, and without a session there is no token to put
  // in one, so those take the download path below
  const streamUrls = useMemo(() => {
    if (media.encryptedFile || !media.mxcUrl || !session) return [];
    return streamableMediaUrls({ baseUrl: session.baseUrl, accessToken: session.accessToken, mxcUrl: media.mxcUrl });
  }, [media.encryptedFile, media.mxcUrl, session]);
  const [streamIndex, setStreamIndex] = useState(0);
  const [streamFailed, setStreamFailed] = useState(false);
  const streamUrl = streamFailed ? null : streamUrls[streamIndex] ?? null;

  // Nothing to download while the browser plays it straight from the homeserver
  const { url, loading, error } = useMatrixMedia(streamUrl ? null : source);
  const progress = useMediaDownloadProgress(media.encryptedFile?.url ?? media.mxcUrl, loading);

  useEffect(() => {
    onLoaded(streamUrl ?? url);
  }, [streamUrl, url, onLoaded]);

  if (streamUrl) {
    return (
      <video
        key={streamUrl}
        className="lightbox-video"
        src={streamUrl}
        poster={poster || undefined}
        controls
        autoPlay
        playsInline
        style={style}
        // A homeserver that will not serve this address, or a token it will not take in a query: the
        // older address is tried next, and then the video is downloaded as it always was
        onError={() => {
          if (streamIndex + 1 < streamUrls.length) setStreamIndex(streamIndex + 1);
          else setStreamFailed(true);
        }}
      />
    );
  }

  if (url) {
    return (
      <video
        key={url}
        className="lightbox-video"
        src={url}
        poster={poster || undefined}
        controls
        autoPlay
        playsInline
        style={style}
      />
    );
  }

  const total = progress?.total ?? media.sizeBytes;
  const fraction = progress && total ? Math.min(1, progress.loaded / total) : 0;
  const aspectRatio = media.width && media.height ? `${media.width} / ${media.height}` : '16 / 9';

  return (
    <div className="lightbox-video-loading" style={{ aspectRatio, ...style }}>
      {poster ? (
        <img src={poster} alt="" aria-hidden="true" className="lightbox-video-poster" draggable={false} />
      ) : (
        <Film size={40} className="lightbox-video-placeholder" aria-hidden="true" />
      )}
      <div className="lightbox-video-status" role="status">
        {error ? (
          <span>Could not load the video</span>
        ) : (
          <>
            <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
              <circle cx="28" cy="28" r={RING_RADIUS} className="lightbox-ring-track" />
              <circle
                cx="28"
                cy="28"
                r={RING_RADIUS}
                className={`lightbox-ring-fill${progress ? '' : ' waiting'}`}
                strokeDasharray={RING_LENGTH}
                strokeDashoffset={RING_LENGTH * (1 - (progress ? fraction : 0.25))}
              />
            </svg>
            <span>
              {progress
                ? total
                  ? `${formatBytes(progress.loaded)} of ${formatBytes(total)}`
                  : formatBytes(progress.loaded)
                : media.sizeBytes
                ? `Loading ${formatBytes(media.sizeBytes)}`
                : 'Loading'}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
