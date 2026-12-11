import { useState } from 'react';
import { Pin, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoom, MatrixTimelineEvent } from '../types/matrix';
import { getLastEventPreview } from '../utils/format';

interface PinnedBannerProps {
  room: MatrixRoom;
  events: MatrixTimelineEvent[];
}

export function PinnedBanner({ room, events }: PinnedBannerProps) {
  const [index, setIndex] = useState(0);
  const jumpToEvent = useChatStore((s) => s.jumpToEvent);
  const setActiveTopic = useChatStore((s) => s.setActiveTopic);
  const togglePinEvent = useChatStore((s) => s.togglePinEvent);

  const pinnedEvents = room.pinnedEventIds
    .map((id) => events.find((e) => e.eventId === id))
    .filter((e): e is MatrixTimelineEvent => Boolean(e));

  if (pinnedEvents.length === 0) return null;

  const safeIdx = index % pinnedEvents.length;
  const activePin = pinnedEvents[safeIdx];

  const handleClick = () => {
    if (activePin.topicId) {
      setActiveTopic(room.roomId, activePin.topicId);
    }
    window.setTimeout(() => jumpToEvent(activePin.eventId), 40);
    if (pinnedEvents.length > 1) {
      setIndex((i) => (i + 1) % pinnedEvents.length);
    }
  };

  return (
    <div
      className="pinned-banner"
      onClick={handleClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') handleClick();
      }}
      title="Jump to pinned message"
    >
      <div className="pinned-bars" aria-hidden="true">
        {pinnedEvents.map((ev, i) => (
          <span key={ev.eventId} className={`pinned-bar-seg ${i === safeIdx ? 'active' : ''}`} />
        ))}
      </div>

      <div className="pinned-content">
        <div className="pinned-label">
          Pinned Message{pinnedEvents.length > 1 ? ` #${safeIdx + 1} of ${pinnedEvents.length}` : ''}
        </div>
        <div className="pinned-snippet">{getLastEventPreview(activePin)}</div>
      </div>

      <Pin size={15} color="var(--text-muted)" style={{ flexShrink: 0 }} />
      <button
        type="button"
        className="icon-btn"
        style={{ width: 28, height: 28 }}
        onClick={(e) => {
          e.stopPropagation();
          void togglePinEvent(room.roomId, activePin.eventId);
        }}
        aria-label="Unpin message"
        title="Unpin"
      >
        <X size={15} />
      </button>
    </div>
  );
}
