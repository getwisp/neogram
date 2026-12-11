import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, Music, Pause, Play } from 'lucide-react';
import { triggerBlobDownload, useMatrixMedia } from '../hooks/useMatrixMedia';
import type { MessageMedia } from '../types/matrix';
import { formatBytes, formatDuration } from '../utils/format';

interface AudioTrackCardProps {
  media: MessageMedia;
}

function formatTrackTitle(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || name;
}

export function AudioTrackCard({ media }: AudioTrackCardProps) {
  const [loadRequested, setLoadRequested] = useState(
    Boolean(media.previewUrl && !media.mxcUrl && !media.encryptedFile)
  );
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [realDuration, setRealDuration] = useState<number>(media.durationSec ?? 0);
  const [pendingPlay, setPendingPlay] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const demoTimerRef = useRef<number | null>(null);

  const audioSource = useMemo(() => {
    if (!loadRequested) return null;
    if (!media.previewUrl && !media.mxcUrl && !media.encryptedFile) return null;
    return {
      previewUrl:
        media.previewUrl && !media.mxcUrl && !media.encryptedFile ? media.previewUrl : undefined,
      mxcUrl: media.mxcUrl,
      encryptedFile: media.encryptedFile,
      mimeType: media.mimeType,
    };
  }, [loadRequested, media.previewUrl, media.mxcUrl, media.encryptedFile, media.mimeType]);

  const { url: audioUrl, loading } = useMatrixMedia(audioSource);
  const hasRealAudio = Boolean(audioUrl);

  useEffect(() => {
    return () => {
      if (demoTimerRef.current) window.clearInterval(demoTimerRef.current);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  // Auto-start playback once requested audio blob finishes downloading / decrypting
  useEffect(() => {
    if (!pendingPlay || !audioUrl) return;
    setPendingPlay(false);
    startAudioElement(audioUrl);
  }, [pendingPlay, audioUrl]);

  // Simulated fallback playback for demo audio tracks without raw bytes
  useEffect(() => {
    if (hasRealAudio) return;
    if (!playing) {
      if (demoTimerRef.current) window.clearInterval(demoTimerRef.current);
      return;
    }
    const stepMs = 150;
    const totalMs = Math.max(media.durationSec ?? 30, 8) * 1000;
    demoTimerRef.current = window.setInterval(() => {
      setProgress((prev) => {
        const next = prev + stepMs / totalMs;
        if (next >= 1) {
          setPlaying(false);
          return 0;
        }
        return next;
      });
    }, stepMs);

    return () => {
      if (demoTimerRef.current) window.clearInterval(demoTimerRef.current);
    };
  }, [playing, hasRealAudio, media.durationSec]);

  const startAudioElement = (srcUrl: string) => {
    if (!audioRef.current) {
      const audio = new Audio(srcUrl);
      audio.addEventListener('loadedmetadata', () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setRealDuration(Math.round(audio.duration));
        }
      });
      audio.addEventListener('timeupdate', () => {
        if (audio.duration > 0) {
          setProgress(audio.currentTime / audio.duration);
        }
      });
      audio.addEventListener('ended', () => {
        setPlaying(false);
        setProgress(0);
      });
      audioRef.current = audio;
    }
    void audioRef.current.play().then(
      () => setPlaying(true),
      () => setPlaying(false)
    );
  };

  const togglePlay = () => {
    if (audioUrl) {
      if (playing && audioRef.current) {
        audioRef.current.pause();
        setPlaying(false);
      } else {
        startAudioElement(audioUrl);
      }
      return;
    }
    if (media.mxcUrl || media.encryptedFile) {
      setLoadRequested(true);
      setPendingPlay(true);
      return;
    }
    // Demo fallback track
    setPlaying((p) => !p);
  };

  const totalDur = realDuration || media.durationSec || 0;
  const elapsed = Math.round(progress * totalDur);
  const title = formatTrackTitle(media.name);
  const subtitleParts = [
    media.artist,
    media.sizeBytes ? formatBytes(media.sizeBytes) : null,
    media.encryptedFile ? 'E2EE' : null,
  ].filter(Boolean);

  return (
    <div className="audio-track-card" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="audio-track-play"
        onClick={togglePlay}
        aria-label={playing ? `Pause ${title}` : `Play ${title}`}
      >
        {loading ? (
          <Loader2 size={18} className="spin" />
        ) : playing ? (
          <Pause size={18} fill="currentColor" />
        ) : (
          <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />
        )}
      </button>

      <div className="audio-track-body">
        <div className="audio-track-header">
          <Music size={12} className="audio-track-icon" />
          <span className="audio-track-title" title={media.name}>
            {title}
          </span>
        </div>

        <div
          className="audio-track-scrubber"
          role="slider"
          aria-label="Audio track progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          tabIndex={0}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            setProgress(ratio);
            if (
              audioRef.current &&
              Number.isFinite(audioRef.current.duration) &&
              audioRef.current.duration > 0
            ) {
              audioRef.current.currentTime = ratio * audioRef.current.duration;
            }
          }}
        >
          <div className="audio-track-scrubber-fill" style={{ width: `${progress * 100}%` }} />
          <span className="audio-track-scrubber-thumb" style={{ left: `${progress * 100}%` }} />
        </div>

        <div className="audio-track-meta">
          <span className="audio-track-time">
            {totalDur > 0
              ? playing || progress > 0
                ? `${formatDuration(elapsed)} / ${formatDuration(totalDur)}`
                : formatDuration(totalDur)
              : 'Audio'}
          </span>
          {subtitleParts.length > 0 && (
            <span className="audio-track-sub">{subtitleParts.join(' · ')}</span>
          )}
        </div>
      </div>

      {audioUrl && (
        <button
          type="button"
          className="icon-btn audio-track-dl"
          title={`Download ${media.name}`}
          aria-label={`Download ${media.name}`}
          onClick={() => triggerBlobDownload(audioUrl, media.name)}
        >
          <Download size={15} />
        </button>
      )}
    </div>
  );
}
