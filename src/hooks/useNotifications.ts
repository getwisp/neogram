import { useEffect, useRef } from 'react';
import { useChatStore } from '../store/useChatStore';
import { getLastEventPreview } from '../utils/format';
import { playNotificationChime, showDesktopNotification } from '../services/notifications';

const BASE_DOCUMENT_TITLE = 'Neogram — Matrix Messenger';

/**
 * Manages:
 * 1. Dynamic browser tab title with total unread count: `(3) Neogram`
 * 2. Native desktop notifications + gentle Web Audio chime for new incoming messages
 *    in unmuted rooms (suppressed during initial sync so signing in never floods alerts).
 */
export function useNotifications() {
  const rooms = useChatStore((s) => s.rooms);
  const timelines = useChatStore((s) => s.timelines);
  const users = useChatStore((s) => s.users);
  const currentUserId = useChatStore((s) => s.currentUserId);
  const activeRoomId = useChatStore((s) => s.activeRoomId);
  const adapterMode = useChatStore((s) => s.adapterMode);
  const syncState = useChatStore((s) => s.syncState);
  const notificationPrefs = useChatStore((s) => s.notificationPrefs);
  const selectRoom = useChatStore((s) => s.selectRoom);

  const seededRef = useRef(false);
  const modeKeyRef = useRef('');
  const lastSeenTsByRoomRef = useRef<Record<string, number>>({});
  const lastChimeTsRef = useRef(0);

  // 1. Live unread count in browser tab title
  useEffect(() => {
    let totalUnread = 0;
    for (const r of rooms) {
      if (r.archived || r.muted) continue;
      if (r.unreadCount > 0) {
        totalUnread += r.unreadCount;
      } else if (r.markedUnread) {
        totalUnread += 1;
      }
    }
    document.title = totalUnread > 0 ? `(${totalUnread}) Neogram` : BASE_DOCUMENT_TITLE;
    return () => {
      document.title = BASE_DOCUMENT_TITLE;
    };
  }, [rooms]);

  // 2. Incoming message desktop notifications + chime
  useEffect(() => {
    const modeKey = `${adapterMode}|${currentUserId}`;
    if (modeKeyRef.current !== modeKey) {
      modeKeyRef.current = modeKey;
      seededRef.current = false;
      lastSeenTsByRoomRef.current = {};
    }

    // In Live Mode, wait until initial sync finishes before arming live alerts
    if (adapterMode === 'live' && syncState !== 'synced') {
      return;
    }

    const roomEntries = Object.entries(timelines);
    if (roomEntries.length === 0) return;

    // First armed pass: record current high-water timestamps without firing historical alerts
    if (!seededRef.current) {
      const baseline: Record<string, number> = {};
      for (const [roomId, events] of roomEntries) {
        const last = events[events.length - 1];
        baseline[roomId] = last?.originServerTs ?? Date.now();
      }
      lastSeenTsByRoomRef.current = baseline;
      seededRef.current = true;
      return;
    }

    const roomById = new Map(rooms.map((r) => [r.roomId, r]));
    const isTabHidden = typeof document !== 'undefined' && document.hidden;
    let shouldChime = false;

    for (const [roomId, events] of roomEntries) {
      if (events.length === 0) continue;
      const prevTs = lastSeenTsByRoomRef.current[roomId];
      const latestTs = events[events.length - 1].originServerTs;

      if (prevTs === undefined) {
        // Newly joined/discovered room — baseline without flooding
        lastSeenTsByRoomRef.current[roomId] = latestTs;
        continue;
      }
      if (latestTs <= prevTs) continue;

      lastSeenTsByRoomRef.current[roomId] = latestTs;

      const room = roomById.get(roomId as typeof rooms[number]['roomId']);
      if (!room || room.muted || room.archived || room.roomKind === 'saved') continue;

      const newIncoming = events.filter(
        (ev) =>
          ev.originServerTs > prevTs &&
          ev.senderId !== currentUserId &&
          !ev.isSystemNotice &&
          !ev.redacted
      );
      if (newIncoming.length === 0) continue;

      const isActiveAndVisible = !isTabHidden && roomId === activeRoomId;
      if (isActiveAndVisible) continue;

      shouldChime = true;

      if (notificationPrefs.desktopEnabled) {
        const latest = newIncoming[newIncoming.length - 1];
        const senderName =
          users[latest.senderId]?.displayName ??
          latest.senderId.split(':')[0].replace(/^@/, '');
        const title =
          room.roomKind === 'dm' ? senderName : `${senderName} · ${room.name}`;
        const body = notificationPrefs.showPreview
          ? getLastEventPreview(latest)
          : newIncoming.length === 1
          ? 'New message'
          : `${newIncoming.length} new messages`;

        showDesktopNotification({
          title,
          body,
          tag: `neogram-${roomId}`,
          onClick: () => selectRoom(room.roomId),
        });
      }
    }

    if (shouldChime && notificationPrefs.soundEnabled) {
      const now = Date.now();
      if (now - lastChimeTsRef.current > 900) {
        lastChimeTsRef.current = now;
        playNotificationChime();
      }
    }
  }, [
    adapterMode,
    syncState,
    currentUserId,
    rooms,
    timelines,
    users,
    activeRoomId,
    notificationPrefs,
    selectRoom,
  ]);
}
