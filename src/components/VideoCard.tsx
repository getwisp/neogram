import { useMemo, useRef, useState } from 'react';
import { Download, Eye, Film, Loader2, Pause, Play } from 'lucide-react';
import { triggerBlobDownload, useMatrixMedia } from '../hooks/useMatrixMedia';
import type { MessageMedia } from '../types/matrix';
import { blurHashToDataUrl } from '../utils/blurhash';
import { formatBytes, formatDuration } from '../utils/format';

interface VideoCardProps {
  media: MessageMedia;
}

export function VideoCard({ media }: VideoCardProps) {
  const isGif = Boolean(media.isGif);
  const [revealed, setRevealed] = useState(!media.spoiler);
  const [playRequested, setPlayRequested] = useState(isGif && !media.spoiler);
  const [gifPaused, setGifPaused] = useState(false);
  const gifVideoRef = useRef<HTMLVideoElement | null>(null);

  // Always load the small poster thumbnail immediately (if present)
  const thumbSource = useMemo(() => {
    if (media.thumbnailPreviewUrl) {
      return { previewUrl: media.thumbnailPreviewUrl, mimeType: media.thumbnailMimeType };
    }
    if (media.thumbnailMxcUrl || media.thumbnailEncryptedFile) {
      return {
        mxcUrl: media.thumbnailMxcUrl,
        encryptedFile: media.thumbnailEncryptedFile,
        mimeType: media.thumbnailMimeType || 'image/jpeg',
        thumbnail: !media.thumbnailEncryptedFile,
      };
    }
    return null;
  }, [
    media.thumbnailPreviewUrl,
    media.thumbnailMxcUrl,
    media.thumbnailEncryptedFile,
    media.thumbnailMimeType,
  ]);

  const { url: resolvedPosterUrl } = useMatrixMedia(thumbSource);
  const blurhashUrl = useMemo(() => blurHashToDataUrl(media.blurhash), [media.blurhash]);
  const posterUrl = resolvedPosterUrl ?? blurhashUrl;

  // Download / decrypt the full video payload on tap (or immediately for GIFs / local blobs)
  const shouldLoadVideo =
    (playRequested && revealed) ||
    (isGif && revealed) ||
    Boolean(media.previewUrl && !media.mxcUrl && !media.encryptedFile);

  const videoSource = useMemo(() => {
    if (!shouldLoadVideo) return null;
    return {
      previewUrl:
        media.previewUrl && !media.mxcUrl && !media.encryptedFile ? media.previewUrl : undefined,
      mxcUrl: media.mxcUrl,
      encryptedFile: media.encryptedFile,
      mimeType: media.mimeType,
    };
  }, [shouldLoadVideo, media.previewUrl, media.mxcUrl, media.encryptedFile, media.mimeType]);

  const { url: videoUrl, loading: loadingVideo, error: videoError } = useMatrixMedia(videoSource);

  const aspectRatio =
    media.width && media.height
      ? Math.max(0.65, Math.min(2.1, media.width / media.height))
      : 16 / 9;

  const badgeParts = [
    media.durationSec ? formatDuration(media.durationSec) : null,
    media.sizeBytes ? formatBytes(media.sizeBytes) : null,
  ].filter(Boolean);

  const toggleGifPlay = () => {
    const v = gifVideoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().then(
        () => setGifPaused(false),
        () => {}
      );
    } else {
      v.pause();
      setGifPaused(true);
    }
  };

  return (
    <div
      className="video-card"
      style={{ aspectRatio: `${aspectRatio}` }}
      onClick={(e) => e.stopPropagation()}
    >
      {!revealed ? (
        <button
          type="button"
          className="video-poster-btn spoiler-blurred"
          onClick={() => {
            setRevealed(true);
            if (isGif) setPlayRequested(true);
          }}
          aria-label="Reveal spoiler video"
        >
          {posterUrl ? (
            <img src={posterUrl} alt={media.name} className="video-poster-img" />
          ) : videoUrl ? (
            <video src={videoUrl} preload="metadata" muted playsInline className="video-poster-img" />
          ) : (
            <div className="video-poster-fallback">
              <Film size={32} opacity={0.65} />
              <span>{media.name}</span>
            </div>
          )}
          <div className="media-spoiler-veil">
            <span className="media-spoiler-pill">
              <Eye size={14} /> {isGif ? 'Spoiler GIF' : 'Spoiler Video'}
            </span>
          </div>
        </button>
      ) : isGif && videoUrl ? (
        <div
          className="gif-video-wrap"
          role="button"
          tabIndex={0}
          onClick={toggleGifPlay}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleGifPlay();
            }
          }}
          aria-label={gifPaused ? 'Play GIF' : 'Pause GIF'}
        >
          <video
            ref={gifVideoRef}
            src={videoUrl}
            poster={posterUrl ?? undefined}
            autoPlay
            loop
            muted
            playsInline
            className="video-player"
          />
          <span className="gif-corner-badge">
            {gifPaused ? <Play size={10} fill="currentColor" /> : <Pause size={10} fill="currentColor" />}
            GIF
          </span>
          <button
            type="button"
            className="video-download-btn"
            title={`Download ${media.name}`}
            aria-label={`Download ${media.name}`}
            onClick={(e) => {
              e.stopPropagation();
              triggerBlobDownload(videoUrl, media.name);
            }}
          >
            <Download size={14} />
          </button>
        </div>
      ) : playRequested && videoUrl ? (
        <>
          <video
            src={videoUrl}
            poster={posterUrl ?? undefined}
            controls
            autoPlay
            playsInline
            className="video-player"
          />
          <button
            type="button"
            className="video-download-btn"
            title={`Download ${media.name}`}
            aria-label={`Download ${media.name}`}
            onClick={() => triggerBlobDownload(videoUrl, media.name)}
          >
            <Download size={14} />
          </button>
        </>
      ) : (
        <button
          type="button"
          className="video-poster-btn"
          onClick={() => setPlayRequested(true)}
          aria-label={`Play video ${media.name}`}
        >
          {posterUrl ? (
            <img src={posterUrl} alt={media.name} className="video-poster-img" />
          ) : videoUrl ? (
            <video src={videoUrl} preload="metadata" muted playsInline className="video-poster-img" />
          ) : (
            <div className="video-poster-fallback">
              <Film size={32} opacity={0.65} />
              <span>{media.name}</span>
            </div>
          )}

          {isGif ? (
            <span className="gif-corner-badge">GIF</span>
          ) : (
            badgeParts.length > 0 && (
              <span className="video-meta-badge">{badgeParts.join(' · ')}</span>
            )
          )}

          <span className="video-play-circle">
            {loadingVideo ? (
              <Loader2 size={24} className="spin" />
            ) : (
              <Play size={24} fill="currentColor" style={{ marginLeft: 2 }} />
            )}
          </span>

          {videoError && (
            <span className="video-error-pill">Failed to load video · tap to retry</span>
          )}
        </button>
      )}
    </div>
  );
}
