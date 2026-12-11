import { useMemo } from 'react';
import { Bookmark, Check, CheckCheck, Clock, Layers, Megaphone } from 'lucide-react';
import { useMatrixMedia } from '../hooks/useMatrixMedia';
import type { DeliveryStatus, RoomKind } from '../types/matrix';
import { getAvatarGradient, getInitials } from '../utils/format';

interface AvatarProps {
  name: string;
  colorIndex: number;
  size?: number;
  kind?: RoomKind;
  online?: boolean;
  avatarMxcUrl?: string;
  avatarUrl?: string;
}

export function Avatar({
  name,
  colorIndex,
  size = 48,
  kind,
  online,
  avatarMxcUrl,
  avatarUrl,
}: AvatarProps) {
  const iconSize = Math.round(size * 0.44);
  const fontSize = Math.round(size * 0.36);

  const mediaSource = useMemo(() => {
    if (kind === 'saved') return null;
    if (avatarUrl && !avatarUrl.startsWith('mxc://')) {
      return { previewUrl: avatarUrl };
    }
    const mxc = avatarMxcUrl || (avatarUrl?.startsWith('mxc://') ? avatarUrl : undefined);
    if (!mxc) return null;
    return { mxcUrl: mxc, thumbnail: true };
  }, [kind, avatarMxcUrl, avatarUrl]);

  const { url: resolvedAvatar } = useMatrixMedia(mediaSource);

  const background =
    kind === 'saved'
      ? 'linear-gradient(180deg, #54B4F5 0%, #2481CC 100%)'
      : getAvatarGradient(colorIndex);

  return (
    <div className="avatar-wrap" style={{ width: size, height: size }}>
      <div
        className="avatar"
        style={{
          width: size,
          height: size,
          background,
          fontSize,
        }}
        aria-hidden="true"
      >
        {resolvedAvatar ? (
          <img src={resolvedAvatar} alt={name} className="avatar-img" loading="lazy" />
        ) : kind === 'saved' ? (
          <Bookmark size={iconSize} fill="currentColor" strokeWidth={2} />
        ) : kind === 'space' ? (
          <Layers size={iconSize} strokeWidth={2.2} />
        ) : kind === 'channel' ? (
          <Megaphone size={iconSize} strokeWidth={2.2} />
        ) : (
          getInitials(name)
        )}
      </div>
      {online && <span className="avatar-online-dot" title="Online" />}
    </div>
  );
}

export function DeliveryTicks({ status }: { status?: DeliveryStatus }) {
  if (!status) return null;
  if (status === 'sending') return <Clock size={12} strokeWidth={2.2} aria-label="Sending" />;
  if (status === 'sent') return <Check size={14} strokeWidth={2.4} aria-label="Sent" />;
  return <CheckCheck size={14} strokeWidth={2.4} aria-label="Read" />;
}
