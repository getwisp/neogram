import {
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoom, MatrixTimelineEvent } from '../types/matrix';
import { formatDateDivider } from '../utils/format';
import { buildGroupedTimeline } from '../utils/grouping';
import { parseSearchQuery, searchRoomTimeline } from '../utils/searchEngine';
import { ErrorBoundary } from './ErrorBoundary';
import { MediaAlbumBubble } from './MediaAlbumBubble';
import { MessageBubble } from './MessageBubble';

interface MessageListProps {
  room: MatrixRoom;
  events: MatrixTimelineEvent[];
  allRoomEvents: MatrixTimelineEvent[];
}

/** How long scrolling must be still before the newest message counts as read */
const READ_ACK_SETTLE_MS = 250;

/** Stands in for a message whose rendering threw, so one bad event cannot blank the conversation */
function UnrenderableMessage({ eventId }: { eventId: string }) {
  return (
    <div className="service-notice msg-render-error" data-event-id={eventId} role="alert">
      Couldn't display this message
    </div>
  );
}

export function MessageList({ room, events, allRoomEvents }: MessageListProps) {
  const currentUserId = useChatStore((s) => s.currentUserId);
  const users = useChatStore((s) => s.users);
  const adapterMode = useChatStore((s) => s.adapterMode);
  const resolvedEvents = useChatStore((s) => s.resolvedEvents);
  const activeThreadRootId = useChatStore((s) => s.activeThreadRootId);
  const inChatSearchOpen = useChatStore((s) => s.inChatSearchOpen);
  const inChatSearchQuery = useChatStore((s) => s.inChatSearchQuery);
  const inChatSearchSenderId = useChatStore((s) => s.inChatSearchSenderId);
  const inChatSearchDate = useChatStore((s) => s.inChatSearchDate);
  const inChatSearchHas = useChatStore((s) => s.inChatSearchHas);
  const inChatSearchFilterOnly = useChatStore((s) => s.inChatSearchFilterOnly);
  const inChatMatchIds = useChatStore((s) => s.inChatMatchIds);
  const inChatMatchIndex = useChatStore((s) => s.inChatMatchIndex);
  const setInChatMatches = useChatStore((s) => s.setInChatMatches);
  const loadMoreMessages = useChatStore((s) => s.loadMoreMessages);
  const markRoomRead = useChatStore((s) => s.markRoomReadUnread);
  const mobileView = useChatStore((s) => s.mobileView);
  const pendingRoomJump = useChatStore((s) => s.pendingRoomJump);

  const deferredQuery = useDeferredValue(inChatSearchQuery);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [unreadWhileScrolledUp, setUnreadWhileScrolledUp] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reachedStartMap, setReachedStartMap] = useState<Record<string, boolean>>({});

  const loadingMoreRef = useRef(false);
  const isAtBottomRef = useRef(true);
  const prevRoomKeyRef = useRef<string>('');
  const prevLastEventIdRef = useRef<string | undefined>(undefined);
  const prevSearchSignatureRef = useRef<string>('');
  const pendingPrependRef = useRef<{
    prevScrollHeight: number;
    prevScrollTop: number;
  } | null>(null);
  const readAckTimerRef = useRef<number | null>(null);
  const lastReadAckRef = useRef('');

  const reachedHistoryStart = Boolean(reachedStartMap[room.roomId]);

  const parsedSearch = useMemo(() => parseSearchQuery(deferredQuery), [deferredQuery]);

  const isInChatFiltering =
    inChatSearchOpen &&
    (parsedSearch.hasActiveFilter ||
      Boolean(inChatSearchSenderId) ||
      Boolean(inChatSearchDate) ||
      Boolean(inChatSearchHas));

  const matchedEvents = useMemo(() => {
    if (!isInChatFiltering) return [];
    return searchRoomTimeline(events, parsedSearch, users, {
      senderId: inChatSearchSenderId,
      dateIso: inChatSearchDate || null,
      has: inChatSearchHas,
    });
  }, [isInChatFiltering, events, parsedSearch, users, inChatSearchSenderId, inChatSearchDate, inChatSearchHas]);

  // Publish newest-first match IDs to the store so ChatHeader displays "1 of N" & Prev/Next controls
  useEffect(() => {
    if (!isInChatFiltering) {
      setInChatMatches([]);
      return;
    }
    const newestFirst = [...matchedEvents].reverse().map((e) => e.eventId);
    setInChatMatches(newestFirst);
  }, [isInChatFiltering, matchedEvents, setInChatMatches]);

  // Auto-scroll smoothly to the newest match when search query or filters change
  const searchSignature = isInChatFiltering
    ? `${room.roomId}|${deferredQuery}|${inChatSearchSenderId ?? ''}|${inChatSearchDate}|${inChatSearchHas ?? ''}`
    : '';
  useEffect(() => {
    if (!searchSignature) {
      prevSearchSignatureRef.current = '';
      return;
    }
    if (prevSearchSignatureRef.current === searchSignature) return;
    prevSearchSignatureRef.current = searchSignature;
    if (matchedEvents.length === 0) return;
    const targetId = matchedEvents[matchedEvents.length - 1].eventId;
    const raf = window.requestAnimationFrame(() => {
      const el = document.querySelector(`[data-event-id="${CSS.escape(targetId)}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [searchSignature, matchedEvents]);

  const activeSearchMatchId =
    isInChatFiltering && inChatMatchIds.length > 0 ? inChatMatchIds[inChatMatchIndex] ?? null : null;

  const matchedEventIdSet = useMemo(() => {
    if (!isInChatFiltering) return null;
    const s = new Set<string>();
    for (const ev of matchedEvents) s.add(ev.eventId);
    return s;
  }, [isInChatFiltering, matchedEvents]);

  const displayedEvents = useMemo(() => {
    if (isInChatFiltering && inChatSearchFilterOnly) return matchedEvents;
    return events;
  }, [isInChatFiltering, inChatSearchFilterOnly, matchedEvents, events]);

  const highlightTerms =
    isInChatFiltering && parsedSearch.highlightTerms.length > 0
      ? parsedSearch.highlightTerms
      : undefined;

  const isGroupLike = room.roomKind === 'group' || room.roomKind === 'space';

  const grouped = useMemo(
    () => buildGroupedTimeline(displayedEvents, currentUserId, isGroupLike),
    [displayedEvents, currentUserId, isGroupLike]
  );

  const eventMap = useMemo(() => {
    const map = new Map<string, MatrixTimelineEvent>();
    for (const ev of allRoomEvents) map.set(ev.eventId, ev);
    return map;
  }, [allRoomEvents]);

  const lastEvent = displayedEvents[displayedEvents.length - 1];
  const lastEventId = lastEvent?.eventId;
  const viewKey = `${room.roomId}|${activeThreadRootId ?? ''}`;

  // Telegram-style read receipts: the room is marked read only while its newest message is really
  // on screen. Opening a room, or arriving in it through a search result or permalink, is not reading.
  const newestMessageIsOnScreen = (el: HTMLDivElement) => {
    const target = lastEventId
      ? el.querySelector(`[data-event-id="${CSS.escape(lastEventId)}"]`)
      : null;
    if (!target) {
      // Hidden and unsupported events have no element: fall back to the scroll position
      return el.scrollHeight - el.scrollTop - el.clientHeight <= 120;
    }
    const viewport = el.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    return rect.top < viewport.bottom && rect.bottom > viewport.top;
  };

  // Threads and filter-only search show a slice of the room rather than its latest messages
  const sliceView = Boolean(activeThreadRootId || (isInChatFiltering && inChatSearchFilterOnly));

  const scheduleReadAck = (delay: number) => {
    if (readAckTimerRef.current !== null) window.clearTimeout(readAckTimerRef.current);
    readAckTimerRef.current = window.setTimeout(() => {
      readAckTimerRef.current = null;
      const el = scrollRef.current;
      // The room was opened for one specific message that is still on its way into view
      if (pendingRoomJump?.roomId === room.roomId) return;
      // A hidden pane (phone chat list, background tab), a thread, a filtered search or a scrolled-past
      // newest message all mean it is not on screen. Seeing it again later counts as reading it again,
      // even after the room was marked unread.
      if (
        !el ||
        !el.clientHeight ||
        document.visibilityState !== 'visible' ||
        sliceView ||
        !newestMessageIsOnScreen(el)
      ) {
        lastReadAckRef.current = '';
        return;
      }
      const ackKey = `${viewKey}|${lastEventId ?? ''}`;
      if (ackKey === lastReadAckRef.current) return;
      lastReadAckRef.current = ackKey;
      void markRoomRead(room.roomId, true);
    }, delay);
  };

  const recheckReadAck = useEffectEvent(() => scheduleReadAck(READ_ACK_SETTLE_MS));

  // A landed jump, a return to the chat pane, leaving a thread or filtered view, or the tab coming
  // back re-checks what is on screen (a hidden pane simply resets, see above)
  useEffect(() => {
    recheckReadAck();
  }, [pendingRoomJump, mobileView, sliceView, recheckReadAck]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') recheckReadAck();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [recheckReadAck]);

  useEffect(
    () => () => {
      if (readAckTimerRef.current !== null) window.clearTimeout(readAckTimerRef.current);
    },
    []
  );

  const triggerLoadMore = useCallback(async () => {
    if (
      adapterMode !== 'live' ||
      (isInChatFiltering && inChatSearchFilterOnly) ||
      activeThreadRootId ||
      loadingMoreRef.current ||
      reachedHistoryStart
    ) {
      return;
    }
    const el = scrollRef.current;
    if (el) {
      pendingPrependRef.current = {
        prevScrollHeight: el.scrollHeight,
        prevScrollTop: el.scrollTop,
      };
    }
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const hasMore = await loadMoreMessages(room.roomId);
      if (!hasMore) {
        setReachedStartMap((prev) => ({ ...prev, [room.roomId]: true }));
        pendingPrependRef.current = null;
      }
    } catch {
      pendingPrependRef.current = null;
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [
    adapterMode,
    isInChatFiltering,
    inChatSearchFilterOnly,
    activeThreadRootId,
    reachedHistoryStart,
    loadMoreMessages,
    room.roomId,
  ]);

  // Preserve exact visual scroll position when older messages are prepended at the top
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const pending = pendingPrependRef.current;
    if (!el || !pending) return;
    const delta = el.scrollHeight - pending.prevScrollHeight;
    if (delta > 0) {
      el.scrollTop = pending.prevScrollTop + delta;
      pendingPrependRef.current = null;
    }
  }, [displayedEvents.length]);

  // Smart scroll-to-bottom: always jump on room/thread switch or own outgoing message;
  // stay put when scrolled up reading older history and increment unread badge instead.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const switchedView = prevRoomKeyRef.current !== viewKey;
    prevRoomKeyRef.current = viewKey;

    if (switchedView) {
      pendingPrependRef.current = null;
      isAtBottomRef.current = true;
      setShowScrollBtn(false);
      setUnreadWhileScrolledUp(0);
      prevLastEventIdRef.current = lastEventId;
      el.scrollTop = el.scrollHeight;
      // Coming back into a view reads its newest message again, even if it was marked unread since
      lastReadAckRef.current = '';
      scheduleReadAck(READ_ACK_SETTLE_MS);
      return;
    }

    if (lastEventId && lastEventId !== prevLastEventIdRef.current) {
      const isMine = lastEvent?.senderId === currentUserId;
      prevLastEventIdRef.current = lastEventId;
      if (isAtBottomRef.current || isMine) {
        el.scrollTop = el.scrollHeight;
        setUnreadWhileScrolledUp(0);
        scheduleReadAck(READ_ACK_SETTLE_MS);
      } else {
        setUnreadWhileScrolledUp((n) => n + 1);
      }
    }
  }, [viewKey, lastEventId, lastEvent?.senderId, currentUserId]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom <= 120;
    isAtBottomRef.current = atBottom;
    setShowScrollBtn(distanceFromBottom > 240);
    if (atBottom) {
      setUnreadWhileScrolledUp(0);
    }
    scheduleReadAck(READ_ACK_SETTLE_MS);

    // Auto-paginate older history as user scrolls near the top
    if (
      el.scrollTop < 180 &&
      adapterMode === 'live' &&
      !(isInChatFiltering && inChatSearchFilterOnly) &&
      !activeThreadRootId &&
      !loadingMoreRef.current &&
      !reachedHistoryStart
    ) {
      void triggerLoadMore();
    }
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    setUnreadWhileScrolledUp(0);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  return (
    <>
      <div className="timeline-scroll" ref={scrollRef} onScroll={handleScroll}>
        <div className="timeline-inner">
          {adapterMode === 'live' && !(isInChatFiltering && inChatSearchFilterOnly) && !activeThreadRootId && (
            loadingMore ? (
              <div className="service-notice timeline-history-pill">
                <Loader2 size={13} className="spin" /> Loading earlier messages…
              </div>
            ) : reachedHistoryStart ? (
              <div className="service-notice timeline-history-pill muted">
                Beginning of chat history
              </div>
            ) : (
              <button
                type="button"
                className="service-notice timeline-history-pill clickable"
                onClick={() => void triggerLoadMore()}
              >
                Load earlier messages
              </button>
            )
          )}
          {grouped.length === 0 ? (
            <div className="service-notice" style={{ marginTop: 40 }}>
              {isInChatFiltering
                ? `No messages matching "${inChatSearchQuery || 'active filters'}"`
                : 'No messages in this view yet. Say hello!'}
            </div>
          ) : (
            grouped.map((item) => {
              if (item.kind === 'date') {
                return (
                  <div key={item.key} className="date-divider">
                    {formatDateDivider(item.ts)}
                  </div>
                );
              }
              if (item.kind === 'album') {
                const firstReplyId = item.events[0]?.replyToEventId;
                const albumHasMatch = Boolean(
                  matchedEventIdSet && item.events.some((ev) => matchedEventIdSet.has(ev.eventId)),
                );
                const isActiveAlbum = Boolean(
                  activeSearchMatchId && item.events.some((ev) => ev.eventId === activeSearchMatchId),
                );
                return (
                  <ErrorBoundary
                    key={item.key}
                    fallback={<UnrenderableMessage eventId={item.events[0]?.eventId ?? ''} />}
                    resetKeys={[item.events[0]?.eventId]}
                  >
                    <MediaAlbumBubble
                      events={item.events}
                      position={item.position}
                      showSenderName={item.showSenderName}
                      showAvatar={item.showAvatar}
                      hasTail={item.hasTail}
                      isGroupLike={isGroupLike}
                      highlightTerms={albumHasMatch ? highlightTerms : undefined}
                      isSearchActiveMatch={isActiveAlbum}
                      replyTarget={
                        firstReplyId
                          ? eventMap.get(firstReplyId) ?? resolvedEvents[firstReplyId]
                          : undefined
                      }
                    />
                  </ErrorBoundary>
                );
              }
              const evMatches = Boolean(matchedEventIdSet?.has(item.event.eventId));
              return (
                <ErrorBoundary
                  key={item.key}
                  fallback={<UnrenderableMessage eventId={item.event.eventId} />}
                  resetKeys={[item.event.eventId]}
                >
                  <MessageBubble
                    event={item.event}
                    position={item.position}
                    showSenderName={item.showSenderName}
                    showAvatar={item.showAvatar}
                    hasTail={item.hasTail}
                    isGroupLike={isGroupLike}
                    highlightTerms={evMatches ? highlightTerms : undefined}
                    isSearchActiveMatch={activeSearchMatchId === item.event.eventId}
                    replyTarget={
                      item.event.replyToEventId
                        ? eventMap.get(item.event.replyToEventId) ??
                          resolvedEvents[item.event.replyToEventId]
                        : undefined
                    }
                  />
                </ErrorBoundary>
              );
            })
          )}
        </div>
      </div>

      {showScrollBtn && (
        <button
          type="button"
          className="scroll-bottom-fab"
          onClick={scrollToBottom}
          aria-label="Scroll to latest messages"
          title="Jump to bottom"
        >
          {unreadWhileScrolledUp > 0 && (
            <span className="scroll-bottom-badge">
              {unreadWhileScrolledUp > 99 ? '99+' : unreadWhileScrolledUp}
            </span>
          )}
          <ChevronDown size={22} />
        </button>
      )}
    </>
  );
}
