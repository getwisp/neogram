import { useEffect, useState } from 'react';
import { Radio, Square } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoom, MatrixTimelineEvent } from '../types/matrix';

interface LiveLocationBannerProps {
  room: MatrixRoom;
  events: MatrixTimelineEvent[];
}

export function LiveLocationBanner({ room, events }: LiveLocationBannerProps) {
  const currentUserId = useChatStore((s) => s.currentUserId);
  const users = useChatStore((s) => s.users);
  const jumpToEvent = useChatStore((s) => s.jumpToEvent);
  const stopLiveLocation = useChatStore((s) => s.stopLiveLocation);

  const [, setTick] = useState(0);
  const nowTs = Date.now();

  const activeLiveEvents = events.filter((ev) => {
    const loc = ev.content.location;
    if (!loc?.isLive || loc.ended) return false;
    if (loc.expiresAt && loc.expiresAt <= nowTs) return false;
    return true;
  });

  useEffect(() => {
    if (activeLiveEvents.length === 0) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 5_000);
    return () => window.clearInterval(id);
  }, [activeLiveEvents.length]);

  if (activeLiveEvents.length === 0) return null;

  const primary = activeLiveEvents[activeLiveEvents.length - 1];
  const iAmSharing = activeLiveEvents.some((e) => e.senderId === currentUserId);
  const sharerNames = activeLiveEvents.map((e) =>
    e.senderId === currentUserId ? 'You' : users[e.senderId]?.displayName.split(' ')[0] ?? e.senderId
  );

  const minsLeft = primary.content.location?.expiresAt
    ? Math.max(1, Math.ceil((primary.content.location.expiresAt - nowTs) / 60_000))
    : null;

  return (
    <div
      className="live-location-banner"
      role="button"
      tabIndex={0}
      onClick={() => jumpToEvent(primary.eventId)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') jumpToEvent(primary.eventId);
      }}
      title="Jump to live location map"
    >
      <span className="live-banner-pulse" aria-hidden="true">
        <Radio size={15} />
      </span>

      <div className="pinned-content">
        <div className="live-banner-title">
          Live Location · {sharerNames.join(', ')}
        </div>
        <div className="pinned-snippet">
          {minsLeft !== null
            ? `Active · ${minsLeft >= 60 ? `${Math.floor(minsLeft / 60)}h ${minsLeft % 60}m` : `${minsLeft}m`} remaining`
            : 'Updating in real time'}
        </div>
      </div>

      {iAmSharing && (
        <button
          type="button"
          className="location-stop-btn"
          onClick={(e) => {
            e.stopPropagation();
            void stopLiveLocation(room.roomId);
          }}
        >
          <Square size={10} fill="currentColor" /> Stop
        </button>
      )}
    </div>
  );
}
