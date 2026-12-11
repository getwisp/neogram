import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera,
  EyeOff,
  Loader2,
  RotateCcw,
  SendHorizontal,
  Square,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { readVideoMetadata } from '../services/matrixMedia';
import { formatDuration } from '../utils/format';

const MAX_SECONDS = 60;
const RING_SIZE = 248;
const RING_STROKE = 4;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function VideoNoteRecorderModal() {
  const open = useChatStore((s) => s.videoNoteRecorderOpen);
  const setOpen = useChatStore((s) => s.setVideoNoteRecorderOpen);
  const sendAttachment = useChatStore((s) => s.sendAttachment);
  const showToast = useChatStore((s) => s.showToast);

  const [stage, setStage] = useState<'ready' | 'recording' | 'preview' | 'error'>('ready');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [asSpoiler, setAsSpoiler] = useState(false);
  const [sending, setSending] = useState(false);

  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startTsRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const cleanupPreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setRecordedBlob(null);
  };

  const startCamera = async () => {
    setErrorMsg(null);
    setStage('ready');
    setElapsedSec(0);
    cleanupPreview();

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Camera recording is unavailable in this browser. You can still upload a video as a circular Video Note.');
      setStage('error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 480 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: true,
      });
      streamRef.current = stream;
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
        void liveVideoRef.current.play().catch(() => {});
      }
    } catch {
      setErrorMsg('Camera or microphone permission was denied. You can upload a video clip instead.');
      setStage('error');
    }
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      cleanupPreview();
      setAsSpoiler(false);
      return;
    }
    void startCamera();
    return () => {
      stopCamera();
    };
  }, [open]);

  if (!open) return null;

  const startRecording = () => {
    const stream = streamRef.current;
    if (!stream) return;

    const preferredMimes = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
    const mimeType = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';

    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    chunksRef.current = [];
    startTsRef.current = Date.now();
    setElapsedSec(0);

    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    recorder.onstop = () => {
      const dur = Math.max(1, Math.round((Date.now() - startTsRef.current) / 1000));
      setElapsedSec(dur);
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'video/webm' });
      const url = URL.createObjectURL(blob);
      setRecordedBlob(blob);
      setPreviewUrl(url);
      setStage('preview');
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };

    recorderRef.current = recorder;
    recorder.start(250);
    setStage('recording');

    timerRef.current = window.setInterval(() => {
      const secs = Math.floor((Date.now() - startTsRef.current) / 1000);
      setElapsedSec(secs);
      if (secs >= MAX_SECONDS && recorderRef.current?.state === 'recording') {
        recorderRef.current.stop();
        if (timerRef.current) window.clearInterval(timerRef.current);
      }
    }, 200);
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    }
  };

  const handleFallbackVideoPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    stopCamera();
    cleanupPreview();
    const meta = await readVideoMetadata(file);
    setElapsedSec(meta?.durationSec ?? 5);
    setRecordedBlob(file);
    setPreviewUrl(URL.createObjectURL(file));
    setStage('preview');
  };

  const handleSend = async () => {
    if (!recordedBlob || sending) return;
    setSending(true);
    try {
      const meta = await readVideoMetadata(recordedBlob);
      const mimeType = recordedBlob.type || 'video/webm';
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
      await sendAttachment({
        file: recordedBlob,
        filename: `video-note-${Date.now()}.${ext}`,
        mimeType,
        kind: 'video',
        width: meta?.width ?? 480,
        height: meta?.height ?? 480,
        durationSec: meta?.durationSec || elapsedSec || 1,
        isVideoNote: true,
        spoiler: asSpoiler || undefined,
        thumbnailBlob: meta?.thumbnailBlob,
        thumbnailMimeType: meta?.thumbnailMimeType,
        thumbnailWidth: meta?.thumbnailWidth,
        thumbnailHeight: meta?.thumbnailHeight,
      });
      if (meta?.thumbnailPreviewUrl) URL.revokeObjectURL(meta.thumbnailPreviewUrl);
      setOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send video note');
    } finally {
      setSending(false);
    }
  };

  const progressRatio = Math.min(1, elapsedSec / MAX_SECONDS);
  const dashOffset = RING_CIRCUMFERENCE * (1 - progressRatio);

  return (
    <div
      className="modal-backdrop"
      onClick={() => !sending && setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Record circular video note"
    >
      <div className="modal-card video-note-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Video size={18} color="var(--accent)" />
            Video Note
          </span>
          <button
            type="button"
            className="icon-btn"
            disabled={sending}
            onClick={() => setOpen(false)}
            aria-label="Close video note recorder"
          >
            <X size={19} />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          style={{ display: 'none' }}
          onChange={(e) => void handleFallbackVideoPick(e)}
        />

        <div className="video-note-recorder-body">
          <div className="video-note-recorder-stage">
            <div className="video-note-recorder-circle">
              {stage === 'preview' && previewUrl ? (
                <video
                  src={previewUrl}
                  autoPlay
                  loop
                  playsInline
                  controls={false}
                  className={`video-note-video ${asSpoiler ? 'spoiler-preview-blur' : ''}`}
                />
              ) : stage === 'error' ? (
                <div className="video-note-error-box">
                  <Camera size={28} opacity={0.65} />
                  <span>{errorMsg}</span>
                </div>
              ) : (
                <video
                  ref={liveVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="video-note-video mirrored"
                />
              )}
            </div>

            {stage === 'recording' && (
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
                  stroke="rgba(255,255,255,0.2)"
                  strokeWidth={RING_STROKE}
                />
                <circle
                  cx={RING_SIZE / 2}
                  cy={RING_SIZE / 2}
                  r={RING_RADIUS}
                  fill="none"
                  stroke="var(--danger)"
                  strokeWidth={RING_STROKE}
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={dashOffset}
                  transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
                />
              </svg>
            )}
          </div>

          <div className="video-note-timer-row">
            {stage === 'recording' && <span className="rec-live-dot" />}
            <span>
              {stage === 'recording'
                ? `${formatDuration(elapsedSec)} / 1:00`
                : stage === 'preview'
                ? `Recorded · ${formatDuration(elapsedSec)}`
                : stage === 'error'
                ? 'Camera unavailable'
                : 'Ready to record (max 60s)'}
            </span>
          </div>

          {stage === 'preview' && (
            <button
              type="button"
              className={`attach-option-chip ${asSpoiler ? 'active' : ''}`}
              onClick={() => setAsSpoiler((v) => !v)}
            >
              <EyeOff size={14} />
              <span>{asSpoiler ? 'Sending as Spoiler' : 'Hide with Spoiler'}</span>
            </button>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <button
            type="button"
            className="pill-action-btn"
            disabled={sending || stage === 'recording'}
            onClick={() => fileInputRef.current?.click()}
            title="Pick an existing video file to send as a circular Video Note"
          >
            <Upload size={14} /> Pick Video
          </button>

          <div style={{ display: 'flex', gap: 8 }}>
            {stage === 'ready' && (
              <button type="button" className="pill-action-btn primary" onClick={startRecording}>
                <Camera size={15} /> Record
              </button>
            )}
            {stage === 'recording' && (
              <button type="button" className="pill-action-btn danger" onClick={stopRecording}>
                <Square size={14} fill="currentColor" /> Stop
              </button>
            )}
            {stage === 'preview' && (
              <>
                <button
                  type="button"
                  className="pill-action-btn"
                  disabled={sending}
                  onClick={() => void startCamera()}
                >
                  <RotateCcw size={14} /> Retake
                </button>
                <button
                  type="button"
                  className="pill-action-btn primary"
                  disabled={sending}
                  onClick={() => void handleSend()}
                >
                  {sending ? <Loader2 size={15} className="spin" /> : <SendHorizontal size={15} />}
                  Send
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
