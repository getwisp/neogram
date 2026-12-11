import { useMemo } from 'react';
import { Play } from 'lucide-react';
import { useMatrixMedia } from '../hooks/useMatrixMedia';
import type { MatrixTimelineEvent } from '../types/matrix';
import { blurHashToDataUrl } from '../utils/blurhash';
import { MatrixStickerImage } from './MatrixStickerImage';

interface ReplyThumbnailProps {
  event: MatrixTimelineEvent;
}

/**
 * Compact 34×34 Telegram-style media thumbnail shown inside reply quote headers
 * and the composer reply bar for photo, video, GIF, and sticker replies.
 */
export function ReplyThumbnail({ event }: ReplyThumbnailProps) {
  const isSticker = event.type === 'm.sticker' && Boolean(event.sticker);
  const media = event.content.media;
  const isImage = !isSticker && event.content.msgtype === 'm.image' && Boolean(media);
  const isVideo = !isSticker && event.content.msgtype === 'm.video' && Boolean(media);

  const imageSource = useMemo(() => {
    if (isImage && media) {
      return {
        previewUrl: media.previewUrl,
        mxcUrl: media.mxcUrl,
        encryptedFile: media.encryptedFile,
        mimeType: media.mimeType,
        thumbnail: !media.encryptedFile && !media.isGif,
      };
    }
    if (isVideo && media) {
      if (media.thumbnailPreviewUrl || media.thumbnailMxcUrl || media.thumbnailEncryptedFile) {
        return {
          previewUrl: media.thumbnailPreviewUrl,
          mxcUrl: media.thumbnailMxcUrl,
          encryptedFile: media.thumbnailEncryptedFile,
          mimeType: media.thumbnailMimeType ?? 'image/jpeg',
          thumbnail: !media.thumbnailEncryptedFile,
        };
      }
    }
    return null;
  }, [isImage, isVideo, media]);

  const { url: resolvedThumbUrl } = useMatrixMedia(imageSource);
  const blurhashUrl = useMemo(
    () => (media?.blurhash ? blurHashToDataUrl(media.blurhash) : null),
    [media?.blurhash]
  );

  if (isSticker && event.sticker) {
    return (
      <span className="reply-thumb sticker" aria-hidden="true">
        <MatrixStickerImage
          url={
            event.sticker.url && !event.sticker.mxcUrl && !event.sticker.encryptedFile
              ? event.sticker.url
              : undefined
          }
          mxcUrl={event.sticker.mxcUrl}
          mimeType={event.sticker.info.mimetype}
          alt={event.sticker.body}
          size={64}
        />
      </span>
    );
  }

  if (isImage && media) {
    const src = resolvedThumbUrl ?? blurhashUrl;
    if (!src) return null;
    return (
      <span
        className={`reply-thumb ${media.spoiler ? 'spoiler' : ''}`}
        aria-hidden="true"
      >
        <img src={src} alt="" />
      </span>
    );
  }

  if (isVideo && media) {
    const src = resolvedThumbUrl ?? blurhashUrl;
    return (
      <span
        className={`reply-thumb video ${media.isVideoNote ? 'round' : ''} ${
          media.spoiler ? 'spoiler' : ''
        }`}
        aria-hidden="true"
      >
        {src ? (
          <img src={src} alt="" />
        ) : (
          <span className="reply-thumb-video-bg" />
        )}
        <span className="reply-thumb-play">
          <Play size={11} fill="currentColor" />
        </span>
      </span>
    );
  }

  return null;
}
