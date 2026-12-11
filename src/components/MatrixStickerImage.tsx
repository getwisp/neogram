import { lazy, Suspense, useMemo } from 'react';
import { useMatrixMedia } from '../hooks/useMatrixMedia';
import { getCachedBlobMime } from '../services/matrixMedia';

const LottieStickerPlayer = lazy(() =>
  import('./LottieStickerPlayer').then((m) => ({ default: m.LottieStickerPlayer }))
);

interface MatrixStickerImageProps {
  url?: string;
  mxcUrl?: string;
  mimeType?: string;
  alt: string;
  size?: number;
  className?: string;
}

export function isVideoStickerMime(mimeType?: string, url?: string): boolean {
  const m = mimeType?.toLowerCase() ?? '';
  if (m.startsWith('video/')) return true;
  if (url) {
    const lower = url.toLowerCase();
    if (lower.startsWith('data:video/') || /\.(webm|mp4)(?:$|\?)/i.test(lower)) return true;
  }
  return false;
}

export function isTgsStickerMime(mimeType?: string, url?: string): boolean {
  const m = mimeType?.toLowerCase() ?? '';
  if (
    m === 'application/x-tgsticker' ||
    m === 'application/gzip' ||
    m === 'application/x-gzip' ||
    m.includes('tgsticker') ||
    m.includes('lottie')
  ) {
    return true;
  }
  if (url) {
    const lower = url.toLowerCase();
    if (
      lower.startsWith('data:application/x-tgsticker') ||
      lower.startsWith('data:application/gzip') ||
      lower.startsWith('data:application/x-gzip') ||
      /\.tgs(?:$|\?)/i.test(lower)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Renders a sticker or custom emote from either an inline data:/blob:/https: URL or an
 * authenticated Matrix v1.11+ `mxc://` URI. Supports static images, animated WebP/GIF,
 * Telegram WebM/MP4 video stickers, and Telegram `.tgs` Lottie vector stickers.
 */
export function MatrixStickerImage({
  url,
  mxcUrl,
  mimeType,
  alt,
  className,
}: MatrixStickerImageProps) {
  const source = useMemo(() => {
    if (url && !url.startsWith('mxc://')) {
      return { previewUrl: url, mimeType };
    }
    const resolvedMxc = mxcUrl || (url?.startsWith('mxc://') ? url : undefined);
    if (!resolvedMxc) return null;
    return {
      mxcUrl: resolvedMxc,
      mimeType,
      // Always download full sticker payload so animated WebP, GIF, WebM, and TGS are never flattened to static PNG thumbnails
      thumbnail: false,
    };
  }, [url, mxcUrl, mimeType]);

  const { url: resolvedUrl } = useMatrixMedia(source);
  const detectedMime = getCachedBlobMime(resolvedUrl) ?? mimeType;

  if (!resolvedUrl) {
    return (
      <span className="sticker-img-placeholder" aria-hidden="true">
        🎨
      </span>
    );
  }

  if (isVideoStickerMime(detectedMime, resolvedUrl) || isVideoStickerMime(mimeType, url)) {
    return (
      <video
        src={resolvedUrl}
        className={className}
        autoPlay
        loop
        muted
        playsInline
        disablePictureInPicture
        aria-label={alt}
      />
    );
  }

  if (isTgsStickerMime(detectedMime, resolvedUrl) || isTgsStickerMime(mimeType, url)) {
    return (
      <Suspense fallback={<span className="sticker-img-placeholder" aria-hidden="true">✨</span>}>
        <LottieStickerPlayer src={resolvedUrl} alt={alt} className={className} />
      </Suspense>
    );
  }

  return <img src={resolvedUrl} alt={alt} className={className} loading="lazy" />;
}
