import { useEffect, useMemo, useState } from 'react';
import {
  Download,
  ExternalLink,
  GitBranch,
  Hash,
  Loader2,
  Play,
  Sparkles,
  UserRound,
  Users,
} from 'lucide-react';
import { DEMO_ONLY } from '../config/hosting';
import { useMatrixMedia } from '../hooks/useMatrixMedia';
import { useChatStore } from '../store/useChatStore';
import type {
  EventId,
  MatrixRoomPreview,
  MessageLinkPreview,
  RoomId,
  UserId,
} from '../types/matrix';
import { extractSmartEmbed } from '../utils/richEmbeds';
import { Avatar } from './Avatar';

interface LinkPreviewCardProps {
  body: string;
  linkPreviews?: MessageLinkPreview[];
  roomId: RoomId;
}

const FIRST_HTTP_URL_RE = /https?:\/\/[^\s<>()]+/i;

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

function hashColor(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % 7;
}

function BeeperPreviewItem({ preview }: { preview: MessageLinkPreview }) {
  const { url: thumbUrl } = useMatrixMedia(
    preview.imageMxcUrl || preview.imageUrl
      ? {
          mxcUrl: preview.imageMxcUrl,
          previewUrl: preview.imageUrl,
          thumbnail: Boolean(preview.imageMxcUrl),
        }
      : null
  );

  const isWideThumb =
    preview.imageWidth && preview.imageHeight
      ? preview.imageWidth >= preview.imageHeight * 1.15 && preview.imageWidth >= 320
      : false;

  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer"
      className={`link-preview-card ${isWideThumb ? 'wide-thumb' : ''}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="link-preview-body">
        <div className="link-preview-site">
          <span>{preview.siteName || getHostname(preview.url)}</span>
          <ExternalLink size={11} style={{ opacity: 0.7 }} />
        </div>
        {preview.title && <div className="link-preview-title">{preview.title}</div>}
        {preview.description && (
          <div className="link-preview-desc">{preview.description}</div>
        )}
      </div>
      {thumbUrl && (
        <div className={`link-preview-thumb ${isWideThumb ? 'wide' : ''}`}>
          <img src={thumbUrl} alt={preview.title || 'Link preview'} loading="lazy" />
        </div>
      )}
    </a>
  );
}

export function LinkPreviewCard({ body, linkPreviews, roomId }: LinkPreviewCardProps) {
  const adapterMode = useChatStore((s) => s.adapterMode);
  const rooms = useChatStore((s) => s.rooms);
  const users = useChatStore((s) => s.users);
  const openTelegramImport = useChatStore((s) => s.openTelegramImport);
  const openUserProfile = useChatStore((s) => s.openUserProfile);
  const joinRoom = useChatStore((s) => s.joinRoom);
  const selectRoom = useChatStore((s) => s.selectRoom);
  const openRoomAtEvent = useChatStore((s) => s.openRoomAtEvent);
  const fetchUrlPreview = useChatStore((s) => s.fetchUrlPreview);
  const fetchRoomPreview = useChatStore((s) => s.fetchRoomPreview);
  const showToast = useChatStore((s) => s.showToast);

  const [ytPlaying, setYtPlaying] = useState(false);
  const [joiningRoom, setJoiningRoom] = useState(false);
  const [serverUrlPreview, setServerUrlPreview] = useState<MessageLinkPreview | null>(null);
  const [roomPreview, setRoomPreview] = useState<MatrixRoomPreview | null>(null);

  const smartEmbed = useMemo(() => extractSmartEmbed(body), [body]);
  const firstHttpUrl = useMemo(() => {
    const m = FIRST_HTTP_URL_RE.exec(body);
    return m ? m[0].replace(/[.,!?;:]+$/, '') : null;
  }, [body]);

  const hasBridgePreviews = Boolean(linkPreviews && linkPreviews.length > 0);

  // Fetch authenticated homeserver URL preview for regular links (or GitHub links) when no bridge preview exists
  const shouldFetchServerUrlPreview =
    adapterMode === 'live' &&
    Boolean(firstHttpUrl) &&
    !hasBridgePreviews &&
    (!smartEmbed || smartEmbed.kind === 'github');

  useEffect(() => {
    if (!shouldFetchServerUrlPreview || !firstHttpUrl) {
      setServerUrlPreview(null);
      return;
    }
    let cancelled = false;
    void fetchUrlPreview(firstHttpUrl).then((res) => {
      if (!cancelled) setServerUrlPreview(res);
    });
    return () => {
      cancelled = true;
    };
  }, [shouldFetchServerUrlPreview, firstHttpUrl, fetchUrlPreview]);

  // Fetch live Matrix room summary (name, avatar, topic, member count) for matrix.to room links
  const matrixRoomTarget =
    smartEmbed?.kind === 'matrix_to' && smartEmbed.targetKind === 'room'
      ? smartEmbed.targetId
      : null;

  useEffect(() => {
    if (!matrixRoomTarget) {
      setRoomPreview(null);
      return;
    }
    let cancelled = false;
    void fetchRoomPreview(matrixRoomTarget).then((res) => {
      if (!cancelled) setRoomPreview(res);
    });
    return () => {
      cancelled = true;
    };
  }, [matrixRoomTarget, fetchRoomPreview]);

  const effectivePreviews = useMemo(() => {
    if (linkPreviews && linkPreviews.length > 0) return linkPreviews;
    return serverUrlPreview ? [serverUrlPreview] : [];
  }, [linkPreviews, serverUrlPreview]);

  if (effectivePreviews.length === 0 && !smartEmbed) return null;

  // Avoid duplicating a server preview card when we already render an interactive YouTube / TG pack / matrix.to card
  const filteredServerPreviews = effectivePreviews.filter((p) => {
    if (!smartEmbed) return true;
    if (smartEmbed.kind === 'youtube') {
      return !p.url.includes(smartEmbed.videoId);
    }
    if (smartEmbed.kind === 'telegram_pack' || smartEmbed.kind === 'matrix_to') {
      return p.url !== smartEmbed.url;
    }
    return true;
  });

  const matchingYtPreview =
    smartEmbed?.kind === 'youtube'
      ? effectivePreviews.find((p) => p.url.includes(smartEmbed.videoId))
      : undefined;

  const showGithubSmart =
    smartEmbed?.kind === 'github' &&
    !effectivePreviews.some((p) => p.url.toLowerCase().includes('github.com'));

  const existingJoinedRoom =
    smartEmbed?.kind === 'matrix_to' && smartEmbed.targetKind === 'room'
      ? rooms.find(
          (r) =>
            r.roomId === smartEmbed.targetId ||
            r.roomId === roomPreview?.roomId ||
            r.canonicalAlias?.toLowerCase() === smartEmbed.targetId.toLowerCase()
        )
      : undefined;

  return (
    <div className="rich-embeds-stack" onClick={(e) => e.stopPropagation()}>
      {filteredServerPreviews.map((preview) => (
        <BeeperPreviewItem key={preview.url} preview={preview} />
      ))}

      {smartEmbed?.kind === 'youtube' && (
        <div className="yt-embed-card">
          <div className="yt-embed-header">
            <span className="yt-embed-brand">
              YouTube{smartEmbed.isShorts ? ' Shorts' : ''}
            </span>
            <a
              href={smartEmbed.url}
              target="_blank"
              rel="noopener noreferrer"
              className="yt-embed-ext"
              title="Open on YouTube"
            >
              Open <ExternalLink size={11} />
            </a>
          </div>
          {matchingYtPreview?.title && (
            <div className="yt-embed-title">{matchingYtPreview.title}</div>
          )}
          <div className="yt-embed-stage">
            {ytPlaying ? (
              <iframe
                className="yt-embed-iframe"
                src={smartEmbed.embedUrl}
                title={matchingYtPreview?.title || 'YouTube video player'}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : (
              <button
                type="button"
                className="yt-embed-poster-btn"
                onClick={() => setYtPlaying(true)}
                aria-label="Play YouTube video inline"
              >
                <img
                  src={smartEmbed.thumbnailUrl}
                  alt={matchingYtPreview?.title || 'YouTube thumbnail'}
                  loading="lazy"
                />
                <span className="yt-play-pill">
                  <Play size={22} fill="currentColor" style={{ marginLeft: 2 }} />
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {smartEmbed?.kind === 'telegram_pack' && !DEMO_ONLY && (
        <div className="smart-embed-card">
          <div className="smart-embed-icon tg">
            <Sparkles size={18} />
          </div>
          <div className="smart-embed-info">
            <div className="smart-embed-kicker">
              Telegram {smartEmbed.packKind === 'emoji' ? 'Emoji Pack' : 'Sticker Pack'}
            </div>
            <div className="smart-embed-title">{smartEmbed.shortName}</div>
          </div>
          <button
            type="button"
            className="smart-embed-cta"
            onClick={() => openTelegramImport(smartEmbed.url)}
          >
            <Download size={13} /> Import
          </button>
        </div>
      )}

      {smartEmbed?.kind === 'matrix_to' && (
        <div className="smart-embed-card room-preview-embed">
          {smartEmbed.targetKind === 'room' && (existingJoinedRoom || roomPreview) ? (
            <Avatar
              name={existingJoinedRoom?.name || roomPreview?.name || smartEmbed.targetId}
              colorIndex={existingJoinedRoom?.avatarColor ?? hashColor(smartEmbed.targetId)}
              size={40}
              avatarMxcUrl={existingJoinedRoom?.avatarMxcUrl ?? roomPreview?.avatarMxcUrl}
            />
          ) : (
            <div className="smart-embed-icon matrix">
              {smartEmbed.targetKind === 'room' ? <Hash size={18} /> : <UserRound size={18} />}
            </div>
          )}
          <div className="smart-embed-info">
            <div className="smart-embed-kicker">
              {smartEmbed.targetKind === 'room' ? 'Matrix Room' : 'Matrix User'}
              {smartEmbed.targetKind === 'room' &&
                typeof (roomPreview?.numJoinedMembers ?? existingJoinedRoom?.memberIds.length) ===
                  'number' && (
                  <span className="smart-embed-members">
                    <Users size={10} />{' '}
                    {(
                      roomPreview?.numJoinedMembers ??
                      existingJoinedRoom?.subscriberCount ??
                      existingJoinedRoom?.memberIds.length ??
                      0
                    ).toLocaleString()}
                  </span>
                )}
            </div>
            <div className="smart-embed-title">
              {smartEmbed.targetKind === 'user'
                ? users[smartEmbed.targetId as UserId]?.displayName || smartEmbed.targetId
                : existingJoinedRoom?.name || roomPreview?.name || smartEmbed.targetId}
            </div>
            <div className="smart-embed-sub">
              {smartEmbed.targetKind === 'room' && (roomPreview?.topic || existingJoinedRoom?.description)
                ? roomPreview?.topic || existingJoinedRoom?.description
                : smartEmbed.targetId}
            </div>
          </div>
          {smartEmbed.targetKind === 'user' ? (
            <button
              type="button"
              className="smart-embed-cta"
              onClick={() => openUserProfile(smartEmbed.targetId as UserId, roomId)}
            >
              Profile
            </button>
          ) : existingJoinedRoom ? (
            <button
              type="button"
              className="smart-embed-cta"
              onClick={() => {
                if (smartEmbed.eventId) {
                  // The jump holds read receipts until the linked message is in view
                  openRoomAtEvent(existingJoinedRoom.roomId, smartEmbed.eventId as EventId);
                } else {
                  selectRoom(existingJoinedRoom.roomId);
                }
              }}
            >
              Open
            </button>
          ) : (
            <button
              type="button"
              className="smart-embed-cta"
              disabled={joiningRoom}
              onClick={async () => {
                setJoiningRoom(true);
                try {
                  // Permalinks point at one message: the store brings it into view once the room is open
                  await joinRoom(
                    smartEmbed.targetId,
                    smartEmbed.viaServers,
                    smartEmbed.eventId as EventId | undefined,
                  );
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Unable to join room');
                } finally {
                  setJoiningRoom(false);
                }
              }}
            >
              {joiningRoom ? <Loader2 size={13} className="spin" /> : 'Join'}
            </button>
          )}
        </div>
      )}

      {showGithubSmart && smartEmbed?.kind === 'github' && (
        <a
          href={smartEmbed.url}
          target="_blank"
          rel="noopener noreferrer"
          className="smart-embed-card clickable"
        >
          <div className="smart-embed-icon github">
            <GitBranch size={18} />
          </div>
          <div className="smart-embed-info">
            <div className="smart-embed-kicker">
              GitHub
              {smartEmbed.itemRef && (
                <span className="smart-embed-badge">{smartEmbed.itemRef}</span>
              )}
            </div>
            <div className="smart-embed-title">
              {smartEmbed.owner}/{smartEmbed.repo}
            </div>
          </div>
          <ExternalLink size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
        </a>
      )}
    </div>
  );
}
