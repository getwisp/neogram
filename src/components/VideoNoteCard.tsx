import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Loader2, Play, Volume2, VolumeX } from 'lucide-react';
import { useMatrixMedia } from '../hooks/useMatrixMedia';
import type { MessageMedia } from '../types/matrix';
import { formatDuration } from '../utils/format';

interface VideoNoteCardProps {
  media: MessageMedia;
}

const RING_SIZE = 216;
const RING_STROKE = 3.5;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function VideoNoteCard({ media }: VideoNoteCardProps) {
  const [revealed, setRevealed] = useState(!media.spoiler);
  const [soundPlaying, setSoundPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [remainingSec, setRemainingSec] = useState<number>(media.durationSec ?? 0);
  const [loadVideo, setLoadVideo] = useState(
    Boolean(media.previewUrl && !media.mxcUrl && !media.encryptedFile) || !media.spoiler
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);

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

  const { url: posterUrl } = useMatrixMedia(thumbSource);

  const videoSource = useMemo(() => {
    if (!loadVideo) return null;
    return {
      previewUrl:
        media.previewUrl && !media.mxcUrl && !media.encryptedFile ? media.previewUrl : undefined,
      mxcUrl: media.mxcUrl,
      encryptedFile: media.encryptedFile,
      mimeType: media.mimeType,
    };
  }, [loadVideo, media.previewUrl, media.mxcUrl, media.encryptedFile, media.mimeType]);

  const { url: videoUrl, loading } = useMatrixMedia(videoSource);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (!soundPlaying) {
      v.muted = true;
      v.loop = true;
      void v.play().catch(() => {});
    }
  }, [videoUrl, soundPlaying]);

  const handleClick = () => {
    if (!revealed) {
      setRevealed(true);
      setLoadVideo(true);
      return;
    }
    if (!loadVideo) {
      setLoadVideo(true);
      return;
    }
    const v = videoRef.current;
    if (!v) return;

    if (soundPlaying) {
      v.muted = true;
      v.loop = true;
      setSoundPlaying(false);
      setProgress(0);
      setRemainingSec(media.durationSec ?? Math.round(v.duration || 0));
    } else {
      v.currentTime = 0;
      v.muted = false;
      v.loop = false;
      void v.play().then(
        () => setSoundPlaying(true),
        () => {
          v.muted = true;
          setSoundPlaying(false);
        }
      );
    }
  };

  const dashOffset = RING_CIRCUMFERENCE * (1 - progress);

  return (
    <div
      className={`video-note-wrap ${soundPlaying ? 'playing' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        handleClick();
      }}
      role="button"
      tabIndex={0}
      aria-label={
        !revealed
          ? 'Reveal spoiler video message'
          : soundPlaying
          ? 'Mute video message'
          : 'Play video message with sound'
      }
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          handleClick();
        }
      }}
    >
      <div className={`video-note-circle ${!revealed ? 'spoiler-blurred' : ''}`}>
        {videoUrl ? (
          <video
            ref={videoRef}
            src={videoUrl}
            poster={posterUrl ?? undefined}
            autoPlay
            muted={!soundPlaying}
            loop={!soundPlaying}
            playsInline
            className="video-note-video"
            onTimeUpdate={(e) => {
              if (!soundPlaying) return;
              const v = e.currentTarget;
              if (v.duration > 0) {
                setProgress(Math.min(1, v.currentTime / v.duration));
                setRemainingSec(Math.max(0, Math.ceil(v.duration - v.currentTime)));
              }
            }}
            onEnded={() => {
              setSoundPlaying(false);
              setProgress(0);
              setRemainingSec(media.durationSec ?? 0);
            }}
          />
        ) : posterUrl ? (
          <img src={posterUrl} alt={media.name} className="video-note-video" />
        ) : (
          <div className="video-note-fallback">
            {loading ? <Loader2 size={26} className="spin" /> : <Play size={26} />}
          </div>
        )}

        {!revealed && (
          <div className="media-spoiler-veil circular">
            <span className="media-spoiler-pill">
              <Eye size={14} /> Spoiler
            </span>
          </div>
        )}
      </div>

      {/* Circular progress ring (Telegram signature around active Video Note) */}
      {soundPlaying && (
        <svg
          className="video-note-ring"
          width={RING_SIZE}
          height={RING_SIZE}
          viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
          aria-hidden="true"
        >
          <circle
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth={RING_STROKE}
          />
          <circle
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={RING_STROKE}
            strokeLinecap="round"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
            transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
          />
        </svg>
      )}

      {/* Duration + mute state pill */}
      {revealed && (
        <span className="video-note-badge">
          {soundPlaying ? <Volume2 size={11} /> : <VolumeX size={11} />}
          <span>{formatDuration(remainingSec || media.durationSec || 0)}</span>
        </span>
      )}
    </div>
  );
}
