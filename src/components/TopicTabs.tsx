import { Hash } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoom, MatrixTimelineEvent } from '../types/matrix';

interface TopicTabsProps {
  room: MatrixRoom;
  allRoomEvents: MatrixTimelineEvent[];
}

export function TopicTabs({ room, allRoomEvents }: TopicTabsProps) {
  const activeTopicByRoom = useChatStore((s) => s.activeTopicByRoom);
  const setActiveTopic = useChatStore((s) => s.setActiveTopic);
  const activeSavedTag = useChatStore((s) => s.activeSavedTag);
  const setActiveSavedTag = useChatStore((s) => s.setActiveSavedTag);

  // Telegram June 2025 Topic Tabs for forum/space groups
  if (room.topics && room.topics.length > 0) {
    const activeTopicId = activeTopicByRoom[room.roomId] ?? room.topics[0].id;
    return (
      <div className="subbar-strip" role="tablist" aria-label="Room topics">
        {room.topics.map((topic) => {
          const isActive = topic.id === activeTopicId;
          return (
            <button
              key={topic.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`topic-tab ${isActive ? 'active' : ''}`}
              onClick={() => setActiveTopic(room.roomId, topic.id)}
            >
              <span aria-hidden="true">{topic.icon}</span>
              <span>{topic.name}</span>
              {topic.unreadCount > 0 && !isActive && (
                <span className="topic-tab-count">{topic.unreadCount}</span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  // Telegram Saved Messages 2.0 tag filter pills
  if (room.roomKind === 'saved') {
    const tagCounts = new Map<string, number>();
    for (const ev of allRoomEvents) {
      for (const tag of ev.tags ?? []) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }
    const tags = Array.from(tagCounts.entries());
    if (tags.length === 0) return null;

    return (
      <div className="subbar-strip" role="tablist" aria-label="Saved message tags">
        <button
          type="button"
          role="tab"
          aria-selected={activeSavedTag === null}
          className={`topic-tab ${activeSavedTag === null ? 'active' : ''}`}
          onClick={() => setActiveSavedTag(null)}
        >
          All Notes
        </button>
        {tags.map(([tag, count]) => {
          const isActive = activeSavedTag === tag;
          return (
            <button
              key={tag}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`topic-tab ${isActive ? 'active' : ''}`}
              onClick={() => setActiveSavedTag(isActive ? null : tag)}
            >
              <Hash size={13} />
              <span>{tag.replace(/^#/, '')}</span>
              <span style={{ opacity: 0.72, fontSize: 12 }}>{count}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return null;
}
