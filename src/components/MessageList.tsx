import {
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { ChevronDown, Loader2 } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoom, MatrixTimelineEvent } from '../types/matrix';
import { formatDateDivider } from '../utils/format';
import { buildGroupedTimeline, type TimelineRenderItem } from '../utils/grouping';
import { parseSearchQuery, searchRoomTimeline } from '../utils/searchEngine';
import {
  DEFAULT_TIMELINE_LAYOUT,
  estimateTimelineItemSize,
  type TimelineLayout,
} from '../utils/timelineItemSize';
import { detectArrivals, type ArrivalState } from '../utils/timelineArrivals';
import { setTimelineRevealer } from '../utils/timelineNavigator';
import { ErrorBoundary } from './ErrorBoundary';
import { MediaAlbumBubble } from './MediaAlbumBubble';
import { MessageBubble } from './MessageBubble';
import { TimelineItemKeyContext, TimelineKeepMountedContext } from './timelineItemContext';

interface MessageListProps {
  room: MatrixRoom;
  events: MatrixTimelineEvent[];
  allRoomEvents: MatrixTimelineEvent[];
}

/** How long scrolling must be still before the newest message counts as read */
const READ_ACK_SETTLE_MS = 250;

/** Space above the first and below the last message, inside the list's own layout */
const LIST_PADDING_TOP = 12;
const LIST_PADDING_BOTTOM = 18;
/** Room above the first message for the "Load earlier messages" pill; a fixed height, so a change of its text moves nothing */
const HISTORY_SLOT_HEIGHT = 40;
/** Within this distance of the end the list counts as scrolled to the newest message */
const AT_BOTTOM_PX = 120;
/** Messages drawn beyond each edge of the screen */
const OVERSCAN = 8;
/** How long a message that just came in stays marked: longer than its slide-in in global.css */
const ARRIVAL_MARK_MS = 700;

/** The list's width and the window's, which the drawn size of photos and videos depends on */
function readTimelineLayout(el: HTMLElement): TimelineLayout {
  const style = getComputedStyle(el);
  const sidePadding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  return { contentWidth: el.clientWidth - sidePadding, viewportWidth: window.innerWidth };
}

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
  // List items asked to stay mounted (something in them plays), with how many asked
  const [keptItemKeys, setKeptItemKeys] = useState<ReadonlyMap<string, number>>(() => new Map());

  const loadingMoreRef = useRef(false);
  const isAtBottomRef = useRef(true);
  const prevRoomKeyRef = useRef<string>('');
  const prevLastEventIdRef = useRef<string | undefined>(undefined);
  const prevSearchSignatureRef = useRef<string>('');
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

  // Where each message, list item and day sits in the list, for jumps and for the sticky date
  const timelineIndex = useMemo(() => {
    const byEventId = new Map<string, number>();
    const byKey = new Map<string, number>();
    // For each item, the date divider of its day
    const dayDividerFor = new Int32Array(grouped.length);
    let divider = -1;
    grouped.forEach((item, index) => {
      byKey.set(item.key, index);
      if (item.kind === 'date') divider = index;
      else if (item.kind === 'album') for (const ev of item.events) byEventId.set(ev.eventId, index);
      else byEventId.set(item.event.eventId, index);
      dayDividerFor[index] = divider;
    });
    return { byEventId, byKey, dayDividerFor };
  }, [grouped]);

  const eventMap = useMemo(() => {
    const map = new Map<string, MatrixTimelineEvent>();
    for (const ev of allRoomEvents) map.set(ev.eventId, ev);
    return map;
  }, [allRoomEvents]);

  const lastEvent = displayedEvents[displayedEvents.length - 1];
  const lastEventId = lastEvent?.eventId;
  const viewKey = `${room.roomId}|${activeThreadRootId ?? ''}`;

  // Messages that come in while the chat is open slide in. Marked before the browser paints them,
  // and unmarked again soon, so scrolling back to one later does not play it again
  const arrivalRef = useRef<ArrivalState | null>(null);
  const [arrivedIds, setArrivedIds] = useState<ReadonlySet<string>>(() => new Set());
  useLayoutEffect(() => {
    const { state, arrived } = detectArrivals(arrivalRef.current, viewKey, events, currentUserId);
    arrivalRef.current = state;
    if (arrived.length === 0) return;
    setArrivedIds((prev) => new Set([...prev, ...arrived]));
    window.setTimeout(() => {
      setArrivedIds((prev) => new Set([...prev].filter((id) => !arrived.includes(id))));
    }, ARRIVAL_MARK_MS);
  }, [viewKey, events, currentUserId]);

  const showsHistoryControls =
    adapterMode === 'live' && !(isInChatFiltering && inChatSearchFilterOnly) && !activeThreadRootId;

  // Besides the messages near the screen, the list keeps drawn the date divider of the day at the
  // top (it sticks there) and whatever is still playing
  const rangeExtractor = (range: Range) => {
    const indexes = new Set(defaultRangeExtractor(range));
    const divider = timelineIndex.dayDividerFor[range.startIndex] ?? -1;
    if (divider >= 0) indexes.add(divider);
    for (const key of keptItemKeys.keys()) {
      const index = timelineIndex.byKey.get(key);
      if (index !== undefined) indexes.add(index);
    }
    return [...indexes].sort((a, b) => a - b);
  };

  // Read once per width rather than for every item, since a guess is asked for every message
  const layoutCacheRef = useRef<{ clientWidth: number; viewportWidth: number; layout: TimelineLayout } | null>(
    null
  );
  const timelineLayout = (): TimelineLayout => {
    const el = scrollRef.current;
    if (!el || el.clientWidth === 0) return DEFAULT_TIMELINE_LAYOUT;
    const cached = layoutCacheRef.current;
    if (cached && cached.clientWidth === el.clientWidth && cached.viewportWidth === window.innerWidth) {
      return cached.layout;
    }
    const layout = readTimelineLayout(el);
    layoutCacheRef.current = { clientWidth: el.clientWidth, viewportWidth: window.innerWidth, layout };
    return layout;
  };

  const virtualizer = useVirtualizer({
    count: grouped.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => estimateTimelineItemSize(grouped[index], timelineLayout()),
    getItemKey: (index) => grouped[index]?.key ?? index,
    overscan: OVERSCAN,
    paddingStart: LIST_PADDING_TOP + (showsHistoryControls ? HISTORY_SLOT_HEIGHT : 0),
    paddingEnd: LIST_PADDING_BOTTOM,
    // Older messages loading in above keep what is on screen in place, and a message growing at
    // the bottom (an image arriving) keeps the newest message in view
    anchorTo: 'end',
    scrollEndThreshold: 8,
    // A chat opens at its newest message. The list writes this offset when it attaches to the
    // chat's scroll element (on a phone, every time a chat opens) and holds it against other writes
    // until read back, so it has to be the end rather than the top.
    initialOffset: (instance) => instance.getTotalSize(),
    rangeExtractor,
  });

  const setKeepMounted = useCallback((itemKey: string, keep: boolean) => {
    setKeptItemKeys((prev) => {
      const next = new Map(prev);
      const count = (next.get(itemKey) ?? 0) + (keep ? 1 : -1);
      if (count > 0) next.set(itemKey, count);
      else next.delete(itemKey);
      return next;
    });
  }, []);

  /** Scrolls to a message of this list; false when the list does not hold it */
  const scrollToEvent = useCallback(
    (
      eventId: string,
      behavior: 'auto' | 'smooth',
      onSettled?: (element: Element | null) => void,
    ): boolean => {
      const index = timelineIndex.byEventId.get(eventId);
      if (index === undefined) return false;
      virtualizer.scrollToIndex(index, {
        align: 'center',
        behavior,
        onSettled: () => {
          if (!onSettled) return;
          // The message is drawn in the render that follows the scroll
          window.requestAnimationFrame(() => {
            onSettled(
              scrollRef.current?.querySelector(`[data-event-id="${CSS.escape(eventId)}"]`) ?? null,
            );
          });
        },
      });
      return true;
    },
    [timelineIndex, virtualizer],
  );

  // Jumps from outside the list (replies, pinned messages, permalinks) reach messages not drawn yet
  useEffect(
    () => setTimelineRevealer((eventId, onSettled) => scrollToEvent(eventId, 'auto', onSettled)),
    [scrollToEvent],
  );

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
      scrollToEvent(targetId, 'smooth');
    });
    return () => window.cancelAnimationFrame(raf);
  }, [searchSignature, matchedEvents, scrollToEvent]);

  // Telegram-style read receipts: the room is marked read only while its newest message is really
  // on screen. Opening a room, or arriving in it through a search result or permalink, is not reading.
  const newestMessageIsOnScreen = (el: HTMLDivElement) => {
    const target = lastEventId
      ? el.querySelector(`[data-event-id="${CSS.escape(lastEventId)}"]`)
      : null;
    if (!target) {
      // Hidden and unsupported events have no element, and a message far from the screen is not
      // drawn: fall back to the scroll position
      return el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM_PX;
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

  // Older messages arrive above what is on screen; the list keeps that in place (anchorTo above)
  const triggerLoadMore = useCallback(async () => {
    if (!showsHistoryControls || loadingMoreRef.current || reachedHistoryStart) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const hasMore = await loadMoreMessages(room.roomId);
      if (!hasMore) {
        setReachedStartMap((prev) => ({ ...prev, [room.roomId]: true }));
      }
    } catch {
      // The pill offers to try again
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [showsHistoryControls, reachedHistoryStart, loadMoreMessages, room.roomId]);

  // Smart scroll-to-bottom: always jump on room/thread switch or own outgoing message;
  // stay put when scrolled up reading older history and increment unread badge instead.
  // Before paint, so a chat never shows its oldest loaded messages for a frame first.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const switchedView = prevRoomKeyRef.current !== viewKey;
    prevRoomKeyRef.current = viewKey;

    if (switchedView) {
      isAtBottomRef.current = true;
      setShowScrollBtn(false);
      setUnreadWhileScrolledUp(0);
      prevLastEventIdRef.current = lastEventId;
      // The list's own command, so heights measured on the way still end at the newest message
      virtualizer.scrollToEnd();
      // Coming back into a view reads its newest message again, even if it was marked unread since
      lastReadAckRef.current = '';
      scheduleReadAck(READ_ACK_SETTLE_MS);
      return;
    }

    if (lastEventId && lastEventId !== prevLastEventIdRef.current) {
      const isMine = lastEvent?.senderId === currentUserId;
      prevLastEventIdRef.current = lastEventId;
      if (isAtBottomRef.current || isMine) {
        virtualizer.scrollToEnd();
        setUnreadWhileScrolledUp(0);
        scheduleReadAck(READ_ACK_SETTLE_MS);
      } else {
        setUnreadWhileScrolledUp((n) => n + 1);
      }
    }
  }, [viewKey, lastEventId, lastEvent?.senderId, currentUserId, virtualizer]);

  // When the list gets shorter or taller (the on-screen keyboard opening or closing, a phone turned)
  // its bottom edge stays where it was in the conversation, so the newest messages move up with the
  // composer instead of disappearing behind the keyboard
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let lastHeight = el.clientHeight;
    const observer = new ResizeObserver(() => {
      const height = el.clientHeight;
      const change = lastHeight - height;
      lastHeight = height;
      if (change === 0 || height === 0) return;
      if (isAtBottomRef.current) virtualizer.scrollToEnd();
      else el.scrollTop += change;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [virtualizer]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom <= AT_BOTTOM_PX;
    isAtBottomRef.current = atBottom;
    setShowScrollBtn(distanceFromBottom > 240);
    if (atBottom) {
      setUnreadWhileScrolledUp(0);
    }
    scheduleReadAck(READ_ACK_SETTLE_MS);

    // Auto-paginate older history as user scrolls near the top
    if (el.scrollTop < 180 && showsHistoryControls && !loadingMoreRef.current && !reachedHistoryStart) {
      void triggerLoadMore();
    }
  };

  const scrollToBottom = () => {
    setUnreadWhileScrolledUp(0);
    // Heights of the messages in between are measured on the way, so the end moves while scrolling
    virtualizer.scrollToEnd({ behavior: 'smooth' });
  };

  const historyControls = showsHistoryControls ? (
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
  ) : null;

  const renderItem = (item: TimelineRenderItem): ReactNode => {
    if (item.kind === 'date') {
      return <div className="date-divider">{formatDateDivider(item.ts)}</div>;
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
  };

  // The drawn items sit in normal flow between spacers that stand in for the rest, so the sticky
  // date divider keeps working. Items are not always next to each other (the kept date divider,
  // something playing), so a spacer goes into each gap.
  const listNodes: ReactNode[] = [];
  let drawnUpTo = 0;
  for (const virtualItem of virtualizer.getVirtualItems()) {
    const item = grouped[virtualItem.index];
    if (!item) continue;
    if (virtualItem.start > drawnUpTo) {
      listNodes.push(
        <div
          key={`gap-${virtualItem.key}`}
          className="timeline-spacer"
          style={{ height: virtualItem.start - drawnUpTo }}
          aria-hidden
        />,
      );
    }
    listNodes.push(
      <div
        key={virtualItem.key}
        ref={virtualizer.measureElement}
        data-index={virtualItem.index}
        className={
          item.kind === 'date'
            ? 'timeline-item is-date'
            : arrivedIds.has(item.kind === 'album' ? item.events[0]?.eventId : item.event.eventId)
              ? 'timeline-item msg-enter'
              : 'timeline-item'
        }
      >
        <TimelineItemKeyContext value={item.key}>{renderItem(item)}</TimelineItemKeyContext>
      </div>,
    );
    drawnUpTo = virtualItem.end;
  }
  const totalSize = virtualizer.getTotalSize();
  if (totalSize > drawnUpTo) {
    listNodes.push(
      <div key="gap-end" className="timeline-spacer" style={{ height: totalSize - drawnUpTo }} aria-hidden />,
    );
  }

  return (
    <>
      <div className="timeline-scroll" ref={scrollRef} onScroll={handleScroll}>
        {grouped.length === 0 ? (
          <div className="timeline-inner timeline-inner-empty">
            {historyControls}
            <div className="service-notice" style={{ marginTop: 40 }}>
              {isInChatFiltering
                ? `No messages matching "${inChatSearchQuery || 'active filters'}"`
                : 'No messages in this view yet. Say hello!'}
            </div>
          </div>
        ) : (
          <div className="timeline-inner">
            {historyControls && <div className="timeline-history-slot">{historyControls}</div>}
            <TimelineKeepMountedContext value={setKeepMounted}>{listNodes}</TimelineKeepMountedContext>
          </div>
        )}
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
