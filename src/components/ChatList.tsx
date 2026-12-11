import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Check,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Loader2,
  Lock,
  Mail,
  Menu,
  Mic,
  MoreHorizontal,
  Music,
  Pencil,
  Plus,
  Search,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useChatStore, type GlobalSearchTab } from '../store/useChatStore';
import { spaceFolderId, spaceIdOfFolder } from '../types/matrix';
import type {
  DirectoryUserResult,
  MatrixRoom,
  MatrixRoomPreview,
  MatrixSpace,
  MatrixSpaceRoomPreview,
  MatrixTimelineEvent,
  RoomId,
} from '../types/matrix';
import { formatBytes, formatChatListTime, getLastEventPreview } from '../utils/format';
import {
  buildMatchSnippet,
  parseSearchQuery,
  searchGlobal,
  splitHighlightSegments,
} from '../utils/searchEngine';
import { ChatListItem } from './ChatListItem';
import { getFolders, getFolderUnread, matchesFolder } from './FolderRail';
import { Avatar } from './Avatar';

const SEARCH_TABS: { id: GlobalSearchTab; label: string }[] = [
  { id: 'chats', label: 'Chats' },
  { id: 'messages', label: 'Messages' },
  { id: 'media', label: 'Media' },
  { id: 'files', label: 'Files' },
  { id: 'links', label: 'Links' },
];

const QUICK_SEARCH_OPERATORS = [
  { label: 'has:link', desc: 'Links' },
  { label: 'has:media', desc: 'Media' },
  { label: 'has:file', desc: 'Files' },
  { label: 'has:poll', desc: 'Polls' },
];

const RESULT_PAGE_SIZE = 50;

function HighlightedText({ text, terms }: { text: string; terms: string[] }) {
  const segments = splitHighlightSegments(text, terms);
  return (
    <>
      {segments.map((seg, i) =>
        seg.match ? (
          <mark key={i} className="search-highlight">
            {seg.text}
          </mark>
        ) : (
          seg.text
        ),
      )}
    </>
  );
}

function describeSpaceRoom(preview: MatrixSpaceRoomPreview): string {
  if (preview.roomType === 'm.space') return 'Space';
  const members =
    preview.numJoinedMembers !== undefined ? `${preview.numJoinedMembers.toLocaleString()} members` : null;
  switch (preview.joinRule) {
    case 'invite':
      return members ? `Invite only · ${members}` : 'Invite only';
    case 'knock':
    case 'knock_restricted':
      return 'Knock to join';
    case 'restricted':
      return members ? `Space members · ${members}` : 'Joinable for space members';
    case 'public':
      return members ? `Public · ${members}` : 'Public room';
    default:
      return members ?? 'Room';
  }
}

function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function ChatList() {
  const currentUserId = useChatStore((s) => s.currentUserId);
  const rooms = useChatStore((s) => s.rooms);
  const invites = useChatStore((s) => s.invites);
  const spaces = useChatStore((s) => s.spaces);
  const spaceRoomPreviews = useChatStore((s) => s.spaceRoomPreviews);
  const joiningSpaceRoomId = useChatStore((s) => s.joiningSpaceRoomId);
  const timelines = useChatStore((s) => s.timelines);
  const users = useChatStore((s) => s.users);
  const adapterMode = useChatStore((s) => s.adapterMode);
  const syncState = useChatStore((s) => s.syncState);
  const syncError = useChatStore((s) => s.syncError);
  const activeFolder = useChatStore((s) => s.activeFolder);
  const activeRoomId = useChatStore((s) => s.activeRoomId);
  const showArchived = useChatStore((s) => s.showArchived);
  const globalSearchQuery = useChatStore((s) => s.globalSearchQuery);
  const globalSearchTab = useChatStore((s) => s.globalSearchTab);
  const globalSearchFocusNonce = useChatStore((s) => s.globalSearchFocusNonce);
  const recentSearches = useChatStore((s) => s.recentSearches);

  const setActiveFolder = useChatStore((s) => s.setActiveFolder);
  const setShowArchived = useChatStore((s) => s.setShowArchived);
  const setLeftDrawerOpen = useChatStore((s) => s.setLeftDrawerOpen);
  const setGlobalSearchQuery = useChatStore((s) => s.setGlobalSearchQuery);
  const setGlobalSearchTab = useChatStore((s) => s.setGlobalSearchTab);
  const addRecentSearch = useChatStore((s) => s.addRecentSearch);
  const removeRecentSearch = useChatStore((s) => s.removeRecentSearch);
  const clearRecentSearches = useChatStore((s) => s.clearRecentSearches);
  const setNewChatOpen = useChatStore((s) => s.setNewChatOpen);
  const setNewChatSpaceId = useChatStore((s) => s.setNewChatSpaceId);
  const selectRoom = useChatStore((s) => s.selectRoom);
  const createRoom = useChatStore((s) => s.createRoom);
  const joinRoom = useChatStore((s) => s.joinRoom);
  const acceptInvite = useChatStore((s) => s.acceptInvite);
  const declineInvite = useChatStore((s) => s.declineInvite);
  const cancelKnock = useChatStore((s) => s.cancelKnock);
  const approveKnock = useChatStore((s) => s.approveKnock);
  const declineKnock = useChatStore((s) => s.declineKnock);
  const setKnockTarget = useChatStore((s) => s.setKnockTarget);
  const setJoinRequestRoomId = useChatStore((s) => s.setJoinRequestRoomId);
  const joinSpaceRoom = useChatStore((s) => s.joinSpaceRoom);
  const loadSpaceRooms = useChatStore((s) => s.loadSpaceRooms);
  const openContextMenu = useChatStore((s) => s.openContextMenu);
  const jumpToEvent = useChatStore((s) => s.jumpToEvent);
  const searchServerMessages = useChatStore((s) => s.searchServerMessages);
  const searchDirectory = useChatStore((s) => s.searchDirectory);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeResultIdx, setActiveResultIdx] = useState(0);
  const [displayLimit, setDisplayLimit] = useState(RESULT_PAGE_SIZE);
  const [busyInviteId, setBusyInviteId] = useState<string | null>(null);
  const [busyKnockId, setBusyKnockId] = useState<string | null>(null);
  const [joiningDirRoomId, setJoiningDirRoomId] = useState<string | null>(null);
  const [startingDmUserId, setStartingDmUserId] = useState<string | null>(null);

  // Remote Matrix server search & directory results (debounced)
  const [dirResults, setDirResults] = useState<{
    users: DirectoryUserResult[];
    rooms: MatrixRoomPreview[];
    loading: boolean;
  }>({ users: [], rooms: [], loading: false });
  const [serverMsgState, setServerMsgState] = useState<{
    events: MatrixTimelineEvent[];
    nextBatch?: string;
    loading: boolean;
    loadingMore: boolean;
  }>({ events: [], loading: false, loadingMore: false });

  // O(1) room lookup map and cached latest event per room
  const roomById = useMemo(() => {
    const m = new Map<RoomId, MatrixRoom>();
    for (const r of rooms) m.set(r.roomId, r);
    return m;
  }, [rooms]);

  const lastEventByRoom = useMemo(() => {
    const m = new Map<RoomId, MatrixTimelineEvent>();
    for (const [rid, list] of Object.entries(timelines)) {
      if (!list || list.length === 0) continue;
      let latest = list[list.length - 1];
      for (let i = list.length - 2; i >= Math.max(0, list.length - 8); i--) {
        if (list[i].originServerTs > latest.originServerTs) latest = list[i];
      }
      m.set(rid as RoomId, latest);
    }
    return m;
  }, [timelines]);

  const getLastEvent = (roomId: RoomId) => lastEventByRoom.get(roomId);

  const archivedRooms = useMemo(() => rooms.filter((r) => r.archived), [rooms]);
  const folders = useMemo(() => getFolders(spaces), [spaces]);

  const activeSpaceId = showArchived ? null : spaceIdOfFolder(activeFolder);
  const activeSpace = useMemo(
    () => (activeSpaceId ? spaces.find((s) => s.roomId === activeSpaceId) ?? null : null),
    [activeSpaceId, spaces],
  );
  // A nested space opens its own folder instead of repeating its rooms inside the parent
  const nestedSpaces = useMemo(
    () =>
      activeSpace
        ? activeSpace.children
            .filter((child) => child.isSpace)
            .map((child) => spaces.find((s) => s.roomId === child.roomId))
            .filter((s): s is MatrixSpace => Boolean(s))
        : [],
    [activeSpace, spaces],
  );
  const spacePreview = activeSpace ? spaceRoomPreviews[activeSpace.roomId] : undefined;
  const joinableRooms = useMemo(
    () =>
      spacePreview?.rooms.filter(
        (preview) =>
          !rooms.some((r) => r.roomId === preview.roomId) && !invites.some((i) => i.roomId === preview.roomId),
      ) ?? [],
    [spacePreview, rooms, invites],
  );
  const visibleInvites = useMemo(
    () => (activeSpace ? invites.filter((inv) => inv.spaceIds?.includes(activeSpace.roomId)) : invites),
    [activeSpace, invites],
  );
  // Rooms with people waiting to be let in that this user may accept or turn away
  const joinRequestRooms = useMemo(
    () =>
      rooms
        .filter((room) => !activeSpace || room.spaceIds?.includes(activeSpace.roomId))
        .map((room) => ({
          room,
          requests: (room.knockRequests ?? []).filter((k) => k.canApprove || k.canDecline),
        }))
        .filter(({ requests }) => requests.length > 0),
    [rooms, activeSpace],
  );
  const joinRequestCount = joinRequestRooms.reduce((sum, { requests }) => sum + requests.length, 0);
  const sentKnocks = visibleInvites.filter((inv) => inv.isKnock);

  const sortedRooms = useMemo(() => {
    const filtered = showArchived
      ? archivedRooms
      : rooms.filter((r) => matchesFolder(r, activeFolder));

    return [...filtered].sort((a, b) => {
      if (!showArchived) {
        if (a.pinnedOrder !== null && b.pinnedOrder !== null) {
          return a.pinnedOrder - b.pinnedOrder;
        }
        if (a.pinnedOrder !== null) return -1;
        if (b.pinnedOrder !== null) return 1;
      }
      const tsA = getLastEvent(a.roomId)?.originServerTs ?? 0;
      const tsB = getLastEvent(b.roomId)?.originServerTs ?? 0;
      return tsB - tsA;
    });
  }, [rooms, archivedRooms, activeFolder, showArchived, timelines]);

  const deferredSearchQuery = useDeferredValue(globalSearchQuery);
  const parsedSearch = useMemo(() => parseSearchQuery(deferredSearchQuery), [deferredSearchQuery]);
  const isSearching = parsedSearch.hasActiveFilter;

  // Focus search input when Cmd/Ctrl+K is triggered
  useEffect(() => {
    if (globalSearchFocusNonce === 0) return;
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [globalSearchFocusNonce]);

  // Reset pagination & keyboard cursor when query or tab changes
  useEffect(() => {
    setDisplayLimit(RESULT_PAGE_SIZE);
    setActiveResultIdx(0);
  }, [deferredSearchQuery, globalSearchTab]);

  // Fast indexed local search (reuses per-room WeakMap inverted index!)
  const searchResults = useMemo(() => {
    if (!isSearching) return null;
    return searchGlobal({
      parsed: parsedSearch,
      rooms,
      spaces,
      timelines,
      users,
      currentUserId,
    });
  }, [isSearching, parsedSearch, rooms, spaces, timelines, users, currentUserId]);

  // Auto-switch to Messages tab when user types message-only filters like `from:` / `has:` / `after:`
  useEffect(() => {
    if (!isSearching) return;
    if (
      globalSearchTab === 'chats' &&
      (parsedSearch.fromFilter || parsedSearch.hasFilters.length > 0 || parsedSearch.afterTs !== undefined)
    ) {
      if (parsedSearch.hasFilters.includes('link')) setGlobalSearchTab('links');
      else if (parsedSearch.hasFilters.includes('file')) setGlobalSearchTab('files');
      else if (parsedSearch.hasFilters.includes('media') || parsedSearch.hasFilters.includes('image') || parsedSearch.hasFilters.includes('video')) {
        setGlobalSearchTab('media');
      } else {
        setGlobalSearchTab('messages');
      }
    }
  }, [isSearching, parsedSearch, globalSearchTab, setGlobalSearchTab]);

  // Debounced remote directory search (People & Public Rooms) + server-side `/search` (Live Mode)
  useEffect(() => {
    const term = parsedSearch.serverSearchTerm;
    if (!isSearching || term.length < 2) {
      setDirResults({ users: [], rooms: [], loading: false });
      setServerMsgState({ events: [], loading: false, loadingMore: false });
      return;
    }

    let cancelled = false;
    const shouldQueryDir = !parsedSearch.fromFilter && !parsedSearch.inRoomFilter && parsedSearch.hasFilters.length === 0;
    const shouldQueryServerMsgs = adapterMode === 'live';

    if (shouldQueryDir) {
      setDirResults((prev) => ({ ...prev, loading: true }));
    } else {
      setDirResults({ users: [], rooms: [], loading: false });
    }
    if (shouldQueryServerMsgs) {
      setServerMsgState({ events: [], loading: true, loadingMore: false });
    } else {
      setServerMsgState({ events: [], loading: false, loadingMore: false });
    }

    const timer = window.setTimeout(() => {
      if (shouldQueryDir) {
        void searchDirectory(term)
          .then((res) => {
            if (!cancelled) setDirResults({ users: res.users, rooms: res.rooms, loading: false });
          })
          .catch(() => {
            if (!cancelled) setDirResults({ users: [], rooms: [], loading: false });
          });
      }
      if (shouldQueryServerMsgs) {
        void searchServerMessages({ term, limit: 25 })
          .then((res) => {
            if (!cancelled) {
              setServerMsgState({
                events: res.events,
                nextBatch: res.nextBatch,
                loading: false,
                loadingMore: false,
              });
            }
          })
          .catch(() => {
            if (!cancelled) {
              setServerMsgState({ events: [], loading: false, loadingMore: false });
            }
          });
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isSearching, parsedSearch.serverSearchTerm, parsedSearch.fromFilter, parsedSearch.inRoomFilter, parsedSearch.hasFilters.length, adapterMode, searchDirectory, searchServerMessages]);

  // Merge local indexed messages with server-side `/search` hits (deduplicated by eventId)
  const mergedMessages = useMemo(() => {
    const local = searchResults?.messages ?? [];
    if (serverMsgState.events.length === 0) {
      return local.map((item) => ({ event: item.event, fromServer: false }));
    }
    const seen = new Set<string>(local.map((m) => m.event.eventId));
    const combined: { event: MatrixTimelineEvent; fromServer: boolean }[] = local.map((m) => ({
      event: m.event,
      fromServer: false,
    }));
    for (const ev of serverMsgState.events) {
      if (seen.has(ev.eventId) || !roomById.has(ev.roomId)) continue;
      seen.add(ev.eventId);
      combined.push({ event: ev, fromServer: true });
    }
    combined.sort((a, b) => b.event.originServerTs - a.event.originServerTs);
    return combined;
  }, [searchResults?.messages, serverMsgState.events, roomById]);

  const tabCounts = useMemo(() => {
    if (!searchResults) return { chats: 0, messages: 0, media: 0, files: 0, links: 0 };
    return {
      chats: searchResults.chats.length + dirResults.users.length + dirResults.rooms.length,
      messages: mergedMessages.length,
      media: searchResults.media.length,
      files: searchResults.files.length,
      links: searchResults.links.length,
    };
  }, [searchResults, dirResults.users.length, dirResults.rooms.length, mergedMessages.length]);

  const handleLoadMoreServerMessages = async () => {
    if (!serverMsgState.nextBatch || serverMsgState.loadingMore || !parsedSearch.serverSearchTerm) return;
    setServerMsgState((prev) => ({ ...prev, loadingMore: true }));
    try {
      const res = await searchServerMessages({
        term: parsedSearch.serverSearchTerm,
        nextBatch: serverMsgState.nextBatch,
        limit: 25,
      });
      setServerMsgState((prev) => {
        const seen = new Set(prev.events.map((e) => e.eventId));
        const nextEvents = [...prev.events];
        for (const ev of res.events) {
          if (!seen.has(ev.eventId)) {
            seen.add(ev.eventId);
            nextEvents.push(ev);
          }
        }
        return {
          events: nextEvents,
          nextBatch: res.nextBatch,
          loading: false,
          loadingMore: false,
        };
      });
    } catch {
      setServerMsgState((prev) => ({ ...prev, loadingMore: false }));
    }
  };

  const openMatchedEvent = (ev: MatrixTimelineEvent) => {
    const room = roomById.get(ev.roomId);
    if (!room) return;
    addRecentSearch(globalSearchQuery);
    selectRoom(room.roomId, ev.topicId);
    setGlobalSearchQuery('');
    setSearchFocused(false);
    window.setTimeout(() => jumpToEvent(ev.eventId), 80);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (globalSearchQuery) {
        setGlobalSearchQuery('');
      } else {
        setSearchFocused(false);
        searchInputRef.current?.blur();
      }
      return;
    }
    if (!isSearching || !searchResults) return;

    const currentLen =
      globalSearchTab === 'chats'
        ? searchResults.chats.length
        : globalSearchTab === 'messages'
        ? Math.min(mergedMessages.length, displayLimit)
        : globalSearchTab === 'media'
        ? Math.min(searchResults.media.length, displayLimit)
        : globalSearchTab === 'files'
        ? Math.min(searchResults.files.length, displayLimit)
        : Math.min(searchResults.links.length, displayLimit);

    if (e.key === 'ArrowDown' && currentLen > 0) {
      e.preventDefault();
      setActiveResultIdx((i) => (i + 1) % currentLen);
    } else if (e.key === 'ArrowUp' && currentLen > 0) {
      e.preventDefault();
      setActiveResultIdx((i) => (i - 1 + currentLen) % currentLen);
    } else if (e.key === 'Enter' && currentLen > 0) {
      e.preventDefault();
      const idx = Math.min(activeResultIdx, currentLen - 1);
      if (globalSearchTab === 'chats') {
        const hit = searchResults.chats[idx];
        if (hit) {
          addRecentSearch(globalSearchQuery);
          if (hit.kind === 'room' && hit.room) {
            selectRoom(hit.room.roomId);
          } else if (hit.kind === 'space' && hit.space) {
            setActiveFolder(spaceFolderId(hit.space.roomId));
          }
          setGlobalSearchQuery('');
          setSearchFocused(false);
        }
      } else if (globalSearchTab === 'messages') {
        const hit = mergedMessages[idx];
        if (hit) openMatchedEvent(hit.event);
      } else if (globalSearchTab === 'media') {
        const hit = searchResults.media[idx];
        if (hit) openMatchedEvent(hit.event);
      } else if (globalSearchTab === 'files') {
        const hit = searchResults.files[idx];
        if (hit) openMatchedEvent(hit.event);
      } else if (globalSearchTab === 'links') {
        const hit = searchResults.links[idx];
        if (hit) openMatchedEvent(hit.event);
      }
    }
  };

  return (
    <section className="chat-list-col" aria-label="Chats">
      <div className="chat-list-header">
        <button
          type="button"
          className="mobile-menu-trigger"
          onClick={() => setLeftDrawerOpen(true)}
          aria-label="Open menu"
        >
          <Menu size={21} />
        </button>

        <div className="search-pill">
          <Search size={16} className="search-pill-icon" />
          <input
            ref={searchInputRef}
            id="global-chat-search"
            name="global-chat-search"
            type="text"
            value={globalSearchQuery}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => window.setTimeout(() => setSearchFocused(false), 160)}
            onChange={(e) => setGlobalSearchQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search chats, messages… (⌘K)"
            aria-label="Search chats and messages"
          />
          {globalSearchQuery && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => {
                setGlobalSearchQuery('');
                searchInputRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {/* Quick recent searches & operator suggestions when search input is focused and empty */}
      {searchFocused && !isSearching && (
        <div className="recent-search-panel">
          {recentSearches.length > 0 && (
            <div className="recent-search-block">
              <div className="recent-search-header">
                <span>Recent searches</span>
                <button
                  type="button"
                  className="recent-search-clear"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={clearRecentSearches}
                >
                  Clear
                </button>
              </div>
              <div className="recent-search-chips">
                {recentSearches.map((item) => (
                  <span key={item} className="recent-search-chip">
                    <button
                      type="button"
                      className="recent-search-chip-label"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setGlobalSearchQuery(item)}
                    >
                      <Clock size={11} />
                      <span>{item}</span>
                    </button>
                    <button
                      type="button"
                      className="recent-search-chip-x"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => removeRecentSearch(item)}
                      aria-label={`Remove ${item}`}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="recent-search-block">
            <div className="recent-search-header">
              <span>Quick filters</span>
            </div>
            <div className="recent-search-chips">
              {QUICK_SEARCH_OPERATORS.map((op) => (
                <button
                  key={op.label}
                  type="button"
                  className="search-filter-chip"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setGlobalSearchQuery(`${op.label} `);
                    searchInputRef.current?.focus();
                  }}
                >
                  {op.desc}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Live Matrix sync status bar (Telegram-style Updating/Connecting banner) */}
      {adapterMode === 'live' && syncState !== 'synced' && (
        <div
          style={{
            padding: '6px 14px',
            fontSize: 12.5,
            fontWeight: 600,
            color: syncState === 'error' ? 'var(--danger)' : 'var(--accent)',
            background: syncState === 'error' ? 'rgba(229, 57, 53, 0.1)' : 'var(--accent-soft)',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
          role="status"
        >
          {syncState === 'connecting' && 'Connecting & initializing Rust E2EE…'}
          {syncState === 'syncing' && 'Syncing Matrix rooms…'}
          {syncState === 'reconnecting' && 'Reconnecting to homeserver…'}
          {syncState === 'error' && `Sync error: ${syncError ?? 'Check connection'}`}
        </div>
      )}

      {/* Horizontal folder tabs for tablet/mobile where vertical rail hides */}
      {!isSearching && !showArchived && (
        <div className="mobile-folder-tabs" role="tablist" aria-label="Chat folders">
          {folders.map((folder) => {
            const isActive = activeFolder === folder.id;
            const { count } = getFolderUnread(rooms, folder.id);
            const space = folder.space;
            const className = [
              'folder-tab-btn',
              isActive ? 'active' : '',
              space && folder.depth > 0 ? 'nested' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <button
                key={folder.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={className}
                onClick={() => setActiveFolder(folder.id)}
              >
                {space ? (
                  <Avatar
                    name={space.name}
                    colorIndex={space.avatarColor}
                    size={18}
                    kind="space"
                    avatarMxcUrl={space.avatarMxcUrl}
                  />
                ) : (
                  <folder.icon size={15} />
                )}
                <span>{folder.label}</span>
                {count > 0 && <span className="folder-tab-pill">{count}</span>}
              </button>
            );
          })}
        </div>
      )}

      {/* Search mode tabs with live result counts */}
      {isSearching && (
        <div className="search-tabs" role="tablist">
          {SEARCH_TABS.map((t) => {
            const count = tabCounts[t.id];
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={globalSearchTab === t.id}
                className={`search-tab ${globalSearchTab === t.id ? 'active' : ''}`}
                onClick={() => setGlobalSearchTab(t.id)}
              >
                <span>{t.label}</span>
                {count > 0 && (
                  <span className="search-tab-count">{count > 99 ? '99+' : count}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="chat-list-scroll">
        {isSearching && searchResults ? (
          <>
            {globalSearchTab === 'chats' && (
              <>
                {searchResults.chats.length === 0 &&
                dirResults.users.length === 0 &&
                dirResults.rooms.length === 0 &&
                !dirResults.loading ? (
                  <EmptyState text={`No chats matching "${globalSearchQuery}"`} />
                ) : (
                  <>
                    {searchResults.chats.map((hit, idx) => {
                      const isKbActive = idx === activeResultIdx;
                      if (hit.kind === 'space' && hit.space) {
                        const sp = hit.space;
                        return (
                          <button
                            key={`sp-${sp.roomId}`}
                            type="button"
                            className={`chat-row ${isKbActive ? 'kb-active' : ''}`}
                            onClick={() => {
                              addRecentSearch(globalSearchQuery);
                              setActiveFolder(spaceFolderId(sp.roomId));
                              setGlobalSearchQuery('');
                              setSearchFocused(false);
                            }}
                          >
                            <Avatar
                              name={sp.name}
                              colorIndex={sp.avatarColor}
                              size={42}
                              kind="space"
                              avatarMxcUrl={sp.avatarMxcUrl}
                            />
                            <div className="chat-row-body">
                              <div className="chat-row-top">
                                <span className="chat-row-title">
                                  <HighlightedText text={sp.name} terms={parsedSearch.highlightTerms} />
                                </span>
                                <span className="search-kind-badge">Space</span>
                              </div>
                              <div className="chat-row-preview">
                                {sp.topic?.trim() || countLabel(sp.children.length, 'room')}
                              </div>
                            </div>
                          </button>
                        );
                      }
                      if (hit.kind === 'room' && hit.room) {
                        const room = hit.room;
                        return (
                          <div
                            key={room.roomId}
                            className={isKbActive ? 'search-row-kb-wrap' : undefined}
                            onClick={() => {
                              addRecentSearch(globalSearchQuery);
                              setGlobalSearchQuery('');
                              setSearchFocused(false);
                            }}
                          >
                            <ChatListItem
                              room={room}
                              lastEvent={getLastEvent(room.roomId)}
                              active={room.roomId === activeRoomId}
                            />
                          </div>
                        );
                      }
                      return null;
                    })}

                    {/* Matrix User Directory results (start a DM) */}
                    {dirResults.users.length > 0 && (
                      <>
                        <div className="space-list-label">People on Matrix</div>
                        {dirResults.users.map((u) => {
                          const busy = startingDmUserId === u.userId;
                          return (
                            <div key={u.userId} className="space-join-row">
                              <Avatar
                                name={u.displayName}
                                colorIndex={u.avatarColor}
                                size={40}
                                avatarMxcUrl={u.avatarMxcUrl}
                              />
                              <div className="chat-row-body">
                                <div className="chat-row-title">
                                  <HighlightedText text={u.displayName} terms={parsedSearch.highlightTerms} />
                                </div>
                                <div className="chat-row-preview">{u.userId}</div>
                              </div>
                              <button
                                type="button"
                                className="invite-btn accept"
                                disabled={busy}
                                onClick={async () => {
                                  setStartingDmUserId(u.userId);
                                  try {
                                    addRecentSearch(globalSearchQuery);
                                    await createRoom({
                                      name: u.displayName,
                                      roomKind: 'dm',
                                      encrypted: true,
                                      handleOrAlias: u.userId,
                                    });
                                    setGlobalSearchQuery('');
                                  } finally {
                                    setStartingDmUserId(null);
                                  }
                                }}
                              >
                                {busy ? <Loader2 size={13} className="spin" /> : 'Message'}
                              </button>
                            </div>
                          );
                        })}
                      </>
                    )}

                    {/* Matrix Public Rooms Directory */}
                    {dirResults.rooms.length > 0 && (
                      <>
                        <div className="space-list-label">Public Matrix Rooms</div>
                        {dirResults.rooms.map((pr) => {
                          const busy = joiningDirRoomId === pr.roomId;
                          return (
                            <div key={pr.roomId} className="space-join-row">
                              <Avatar
                                name={pr.name}
                                colorIndex={Math.abs(pr.roomId.length * 7) % 7}
                                size={40}
                                kind={pr.roomType === 'm.space' ? 'space' : 'group'}
                                avatarMxcUrl={pr.avatarMxcUrl}
                              />
                              <div className="chat-row-body">
                                <div className="chat-row-title">
                                  <HighlightedText text={pr.name} terms={parsedSearch.highlightTerms} />
                                </div>
                                <div className="chat-row-preview">
                                  {pr.canonicalAlias ?? pr.topic ?? ''}
                                  {pr.numJoinedMembers !== undefined
                                    ? ` · ${pr.numJoinedMembers.toLocaleString()} members`
                                    : ''}
                                </div>
                              </div>
                              <button
                                type="button"
                                className="invite-btn accept"
                                disabled={busy}
                                onClick={async () => {
                                  setJoiningDirRoomId(pr.roomId);
                                  try {
                                    addRecentSearch(globalSearchQuery);
                                    await joinRoom(pr.canonicalAlias ?? pr.roomId);
                                    setGlobalSearchQuery('');
                                  } finally {
                                    setJoiningDirRoomId(null);
                                  }
                                }}
                              >
                                {busy ? <Loader2 size={13} className="spin" /> : 'Join'}
                              </button>
                            </div>
                          );
                        })}
                      </>
                    )}

                    {dirResults.loading && (
                      <div className="space-preview-status">
                        <Loader2 size={13} className="spin" />
                        <span>Searching Matrix directory…</span>
                      </div>
                    )}
                  </>
                )}
              </>
            )}

            {globalSearchTab === 'messages' &&
              (mergedMessages.length === 0 && !serverMsgState.loading ? (
                <EmptyState text={`No messages matching "${globalSearchQuery}"`} />
              ) : (
                <>
                  {mergedMessages.slice(0, displayLimit).map(({ event: ev, fromServer }, idx) => {
                    const room = roomById.get(ev.roomId);
                    if (!room) return null;
                    const senderName =
                      users[ev.senderId]?.displayName.split(' ')[0] ??
                      ev.senderId.split(':')[0].replace(/^@/, '');
                    const rawText = ev.content.body || getLastEventPreview(ev);
                    const snippet = buildMatchSnippet(rawText, parsedSearch.highlightTerms, 108);
                    return (
                      <button
                        key={ev.eventId}
                        type="button"
                        className={`chat-row ${idx === activeResultIdx ? 'kb-active' : ''}`}
                        onClick={() => openMatchedEvent(ev)}
                      >
                        <Avatar
                          name={room.name}
                          colorIndex={room.avatarColor}
                          size={42}
                          kind={room.roomKind}
                          avatarMxcUrl={room.avatarMxcUrl}
                        />
                        <div className="chat-row-body">
                          <div className="chat-row-top">
                            <span className="chat-row-title">{room.name}</span>
                            <span className="chat-row-meta">
                              {fromServer && <span className="search-kind-badge">Server</span>}
                              {formatChatListTime(ev.originServerTs)}
                            </span>
                          </div>
                          <div className="chat-row-preview">
                            <span className="preview-sender">{senderName}: </span>
                            {snippet.map((seg, i) =>
                              seg.match ? (
                                <mark key={i} className="search-highlight">
                                  {seg.text}
                                </mark>
                              ) : (
                                seg.text
                              ),
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}

                  {mergedMessages.length > displayLimit && (
                    <button
                      type="button"
                      className="search-load-more-btn"
                      onClick={() => setDisplayLimit((n) => n + RESULT_PAGE_SIZE)}
                    >
                      Show more ({mergedMessages.length - displayLimit} remaining)
                    </button>
                  )}

                  {serverMsgState.loading && (
                    <div className="space-preview-status">
                      <Loader2 size={13} className="spin" />
                      <span>Searching server history…</span>
                    </div>
                  )}

                  {!serverMsgState.loading && serverMsgState.nextBatch && (
                    <button
                      type="button"
                      className="search-load-more-btn"
                      disabled={serverMsgState.loadingMore}
                      onClick={() => void handleLoadMoreServerMessages()}
                    >
                      {serverMsgState.loadingMore ? (
                        <>
                          <Loader2 size={13} className="spin" /> Loading older server matches…
                        </>
                      ) : (
                        <>
                          <Globe size={13} /> Load more from Matrix server
                        </>
                      )}
                    </button>
                  )}
                </>
              ))}

            {globalSearchTab === 'media' &&
              (searchResults.media.length === 0 ? (
                <EmptyState text="No matching photos, videos, or audio" />
              ) : (
                <>
                  {searchResults.media.slice(0, displayLimit).map(({ event: ev }, idx) => {
                    const room = roomById.get(ev.roomId);
                    if (!room) return null;
                    const media = ev.content.media;
                    const isVideo = ev.content.msgtype === 'm.video';
                    const isVoice = ev.content.msgtype === 'm.audio' && media?.isVoice;
                    const isAudio = ev.content.msgtype === 'm.audio' && !media?.isVoice;
                    const thumbUrl = media?.previewUrl || media?.thumbnailPreviewUrl;
                    return (
                      <button
                        key={ev.eventId}
                        type="button"
                        className={`chat-row ${idx === activeResultIdx ? 'kb-active' : ''}`}
                        onClick={() => openMatchedEvent(ev)}
                      >
                        {thumbUrl && !isVoice && !isAudio ? (
                          <img
                            src={thumbUrl}
                            alt=""
                            className="search-media-thumb"
                            loading="lazy"
                          />
                        ) : (
                          <div className="archived-avatar" style={{ width: 42, height: 42 }}>
                            {isVideo ? (
                              <Film size={18} />
                            ) : isVoice ? (
                              <Mic size={18} />
                            ) : isAudio ? (
                              <Music size={18} />
                            ) : (
                              <ImageIcon size={18} />
                            )}
                          </div>
                        )}
                        <div className="chat-row-body">
                          <div className="chat-row-top">
                            <span className="chat-row-title">
                              <HighlightedText
                                text={media?.name || (isVoice ? 'Voice message' : 'Media')}
                                terms={parsedSearch.highlightTerms}
                              />
                            </span>
                            <span className="chat-row-meta">{formatChatListTime(ev.originServerTs)}</span>
                          </div>
                          <div className="chat-row-preview">
                            {ev.content.body ? (
                              <HighlightedText
                                text={`${room.name} · ${ev.content.body}`}
                                terms={parsedSearch.highlightTerms}
                              />
                            ) : (
                              `in ${room.name}`
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                  {searchResults.media.length > displayLimit && (
                    <button
                      type="button"
                      className="search-load-more-btn"
                      onClick={() => setDisplayLimit((n) => n + RESULT_PAGE_SIZE)}
                    >
                      Show more ({searchResults.media.length - displayLimit} remaining)
                    </button>
                  )}
                </>
              ))}

            {globalSearchTab === 'files' &&
              (searchResults.files.length === 0 ? (
                <EmptyState text="No matching files or documents" />
              ) : (
                <>
                  {searchResults.files.slice(0, displayLimit).map(({ event: ev }, idx) => {
                    const room = roomById.get(ev.roomId);
                    if (!room) return null;
                    const media = ev.content.media;
                    return (
                      <button
                        key={ev.eventId}
                        type="button"
                        className={`chat-row ${idx === activeResultIdx ? 'kb-active' : ''}`}
                        onClick={() => openMatchedEvent(ev)}
                      >
                        <div className="archived-avatar" style={{ width: 42, height: 42 }}>
                          <FileText size={18} />
                        </div>
                        <div className="chat-row-body">
                          <div className="chat-row-top">
                            <span className="chat-row-title">
                              <HighlightedText
                                text={media?.name ?? ev.content.body ?? 'Document'}
                                terms={parsedSearch.highlightTerms}
                              />
                            </span>
                            <span className="chat-row-meta">{formatChatListTime(ev.originServerTs)}</span>
                          </div>
                          <div className="chat-row-preview">
                            {media?.sizeBytes ? `${formatBytes(media.sizeBytes)} · ` : ''}
                            {room.name}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                  {searchResults.files.length > displayLimit && (
                    <button
                      type="button"
                      className="search-load-more-btn"
                      onClick={() => setDisplayLimit((n) => n + RESULT_PAGE_SIZE)}
                    >
                      Show more ({searchResults.files.length - displayLimit} remaining)
                    </button>
                  )}
                </>
              ))}

            {globalSearchTab === 'links' &&
              (searchResults.links.length === 0 ? (
                <EmptyState text="No matching links" />
              ) : (
                <>
                  {searchResults.links.slice(0, displayLimit).map(({ event: ev, urls }, idx) => {
                    const room = roomById.get(ev.roomId);
                    const url = urls[0] ?? ev.content.linkPreviews?.[0]?.url;
                    if (!room || !url) return null;
                    const previewTitle = ev.content.linkPreviews?.[0]?.title;
                    return (
                      <button
                        key={ev.eventId}
                        type="button"
                        className={`chat-row ${idx === activeResultIdx ? 'kb-active' : ''}`}
                        onClick={() => openMatchedEvent(ev)}
                      >
                        <div className="archived-avatar" style={{ width: 42, height: 42 }}>
                          <ExternalLink size={17} />
                        </div>
                        <div className="chat-row-body">
                          <div className="chat-row-top">
                            <span
                              className="chat-row-title"
                              style={{ color: 'var(--accent)', fontSize: 13.5 }}
                            >
                              <HighlightedText
                                text={previewTitle || url}
                                terms={parsedSearch.highlightTerms}
                              />
                            </span>
                            <span className="chat-row-meta">{formatChatListTime(ev.originServerTs)}</span>
                          </div>
                          <div className="chat-row-preview">
                            {room.name} · <HighlightedText text={url} terms={parsedSearch.highlightTerms} />
                          </div>
                        </div>
                      </button>
                    );
                  })}
                  {searchResults.links.length > displayLimit && (
                    <button
                      type="button"
                      className="search-load-more-btn"
                      onClick={() => setDisplayLimit((n) => n + RESULT_PAGE_SIZE)}
                    >
                      Show more ({searchResults.links.length - displayLimit} remaining)
                    </button>
                  )}
                </>
              ))}
          </>
        ) : (
          <>
            {activeSpace && (
              <div className="space-header">
                <Avatar
                  name={activeSpace.name}
                  colorIndex={activeSpace.avatarColor}
                  size={42}
                  kind="space"
                  avatarMxcUrl={activeSpace.avatarMxcUrl}
                />
                <div className="space-header-body">
                  <div className="space-header-title">{activeSpace.name}</div>
                  <div className="space-header-sub">
                    {activeSpace.topic?.trim() || countLabel(activeSpace.children.length, 'room')}
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn space-header-menu"
                  aria-label="Space options"
                  title="Space options"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    openContextMenu({
                      kind: 'space',
                      x: rect.right,
                      y: rect.bottom + 4,
                      roomId: activeSpace.roomId,
                    });
                  }}
                >
                  <MoreHorizontal size={18} />
                </button>
              </div>
            )}

            {nestedSpaces.map((nested) => {
              const nestedFolder = spaceFolderId(nested.roomId);
              const chatCount =
                rooms.filter((r) => matchesFolder(r, nestedFolder)).length +
                nested.children.filter((child) => child.isSpace).length;
              return (
                <button
                  key={nested.roomId}
                  type="button"
                  className="chat-row space-nested-row"
                  onClick={() => setActiveFolder(nestedFolder)}
                  title="Open space"
                >
                  <Avatar
                    name={nested.name}
                    colorIndex={nested.avatarColor}
                    size={42}
                    kind="space"
                    avatarMxcUrl={nested.avatarMxcUrl}
                  />
                  <div className="chat-row-body">
                    <div className="chat-row-title">{nested.name}</div>
                    <div className="chat-row-preview">{nested.topic?.trim() || countLabel(chatCount, 'chat')}</div>
                  </div>
                  <ChevronRight size={16} className="space-nested-chevron" />
                </button>
              );
            })}

            {!showArchived && joinRequestRooms.length > 0 && (
              <div className="invites-section" aria-label="Join requests">
                <div className="invites-section-header">
                  <UserPlus size={13} color="var(--accent)" />
                  <span>Join Requests ({joinRequestCount})</span>
                </div>
                {joinRequestRooms.map(({ room, requests }) => {
                  const first = requests[0];
                  if (requests.length === 1) {
                    const busy = busyKnockId !== null;
                    return (
                      <div key={room.roomId} className="invite-card">
                        <Avatar
                          name={first.displayName}
                          colorIndex={first.avatarColor}
                          size={40}
                          avatarMxcUrl={first.avatarMxcUrl}
                        />
                        <div className="invite-card-body">
                          <div className="invite-card-title">
                            <span>{first.displayName}</span>
                          </div>
                          <div className="invite-card-sub">
                            wants to join {room.name}
                            {first.reason ? ` · “${first.reason}”` : ''}
                          </div>
                          <div className="invite-card-actions">
                            <button
                              type="button"
                              className="invite-btn accept"
                              disabled={!first.canApprove || busy}
                              onClick={async () => {
                                setBusyKnockId(first.userId);
                                try {
                                  await approveKnock(room.roomId, first.userId);
                                } finally {
                                  setBusyKnockId(null);
                                }
                              }}
                            >
                              <Check size={13} strokeWidth={2.8} /> Accept
                            </button>
                            <button
                              type="button"
                              className="invite-btn decline"
                              disabled={!first.canDecline || busy}
                              onClick={async () => {
                                setBusyKnockId(first.userId);
                                try {
                                  await declineKnock(room.roomId, first.userId);
                                } finally {
                                  setBusyKnockId(null);
                                }
                              }}
                            >
                              <X size={13} strokeWidth={2.5} /> Decline
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div key={room.roomId} className="invite-card">
                      <Avatar
                        name={room.name}
                        colorIndex={room.avatarColor}
                        size={40}
                        kind={room.roomKind}
                        avatarMxcUrl={room.avatarMxcUrl}
                      />
                      <div className="invite-card-body">
                        <div className="invite-card-title">
                          <span>{requests.length} people want to join</span>
                        </div>
                        <div className="invite-card-sub">{room.name}</div>
                        <div className="invite-card-actions">
                          <button
                            type="button"
                            className="invite-btn accept"
                            onClick={() => setJoinRequestRoomId(room.roomId)}
                          >
                            <Users size={13} strokeWidth={2.6} /> Review
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!showArchived && visibleInvites.length > 0 && (
              <div className="invites-section" aria-label="Pending room invites">
                <div className="invites-section-header">
                  <Mail size={13} color="var(--accent)" />
                  <span>
                    {sentKnocks.length > 0
                      ? `Requests & Invites (${visibleInvites.length})`
                      : `Pending Invites (${visibleInvites.length})`}
                  </span>
                </div>
                {visibleInvites.map((inv) => {
                  const busy = busyInviteId === inv.roomId;
                  return (
                    <div key={inv.roomId} className="invite-card">
                      <Avatar
                        name={inv.name}
                        colorIndex={inv.avatarColor}
                        size={40}
                        kind={inv.isSpace ? 'space' : inv.isDirect ? 'dm' : 'group'}
                        avatarMxcUrl={inv.avatarMxcUrl}
                      />
                      <div className="invite-card-body">
                        <div className="invite-card-title">
                          <span>{inv.name}</span>
                          {inv.encrypted && <Lock size={11} color="var(--success)" />}
                        </div>
                        <div className="invite-card-sub">
                          {inv.isKnock
                            ? `Join request sent${inv.reason ? ` · ${inv.reason}` : ''}`
                            : inv.isSpace
                            ? 'Space invite'
                            : inv.inviterName
                            ? `Invited by ${inv.inviterName}`
                            : inv.isDirect
                            ? 'Direct Message invite'
                            : 'Room invite'}
                        </div>
                        <div className="invite-card-actions">
                          {inv.isKnock ? (
                            <button
                              type="button"
                              className="invite-btn decline"
                              disabled={busy}
                              onClick={async () => {
                                setBusyInviteId(inv.roomId);
                                try {
                                  await cancelKnock(inv.roomId);
                                } finally {
                                  setBusyInviteId(null);
                                }
                              }}
                            >
                              <X size={13} strokeWidth={2.5} /> Cancel Request
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="invite-btn accept"
                                disabled={busy}
                                onClick={async () => {
                                  setBusyInviteId(inv.roomId);
                                  try {
                                    await acceptInvite(inv.roomId);
                                  } finally {
                                    setBusyInviteId(null);
                                  }
                                }}
                              >
                                <Check size={13} strokeWidth={2.8} /> Accept
                              </button>
                              <button
                                type="button"
                                className="invite-btn decline"
                                disabled={busy}
                                onClick={async () => {
                                  setBusyInviteId(inv.roomId);
                                  try {
                                    await declineInvite(inv.roomId);
                                  } finally {
                                    setBusyInviteId(null);
                                  }
                                }}
                              >
                                <X size={13} strokeWidth={2.5} /> Decline
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {showArchived ? (
              <div className="archived-header-bar">
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setShowArchived(false)}
                  aria-label="Back to chats"
                >
                  <ArrowLeft size={19} />
                </button>
                <span>Archived Chats</span>
              </div>
            ) : (
              activeFolder === 'all' &&
              archivedRooms.length > 0 && (
                <button
                  type="button"
                  className="archived-row"
                  onClick={() => setShowArchived(true)}
                >
                  <div className="archived-avatar">
                    <Archive size={20} />
                  </div>
                  <div className="chat-row-body">
                    <div className="chat-row-title">Archived Chats</div>
                    <div className="chat-row-preview">
                      {archivedRooms.map((r) => r.name).join(', ')}
                    </div>
                  </div>
                </button>
              )
            )}

            {sortedRooms.length === 0 &&
            nestedSpaces.length === 0 &&
            joinableRooms.length === 0 &&
            spacePreview?.status !== 'loading' ? (
              <EmptyState
                text={
                  activeSpace
                    ? 'No joined chats in this space yet'
                    : activeFolder === 'unread'
                    ? 'All caught up — no unread chats!'
                    : showArchived
                    ? 'No archived chats'
                    : 'No chats in this folder'
                }
              />
            ) : (
              sortedRooms.map((room) => (
                <ChatListItem
                  key={room.roomId}
                  room={room}
                  lastEvent={getLastEvent(room.roomId)}
                  active={room.roomId === activeRoomId}
                />
              ))
            )}

            {spacePreview?.status === 'loading' && (
              <div className="space-preview-status">
                <Loader2 size={14} className="spin" />
                <span>Looking for more rooms…</span>
              </div>
            )}

            {spacePreview?.status === 'error' && (
              <div className="space-preview-status error">
                <span>Couldn't load the rooms of this space</span>
                <button
                  type="button"
                  className="invite-btn accept"
                  onClick={() => {
                    if (activeSpace) void loadSpaceRooms(activeSpace.roomId);
                  }}
                >
                  Retry
                </button>
              </div>
            )}

            {joinableRooms.length > 0 && <div className="space-list-label">Other rooms in this space</div>}
            {joinableRooms.map((preview) => {
              const busy = joiningSpaceRoomId === preview.roomId;
              // Knock rooms cannot be joined directly; the user asks first and a member lets them in
              const needsKnock = preview.joinRule === 'knock' || preview.joinRule === 'knock_restricted';
              return (
                <div key={preview.roomId} className="space-join-row">
                  <Avatar
                    name={preview.name}
                    colorIndex={preview.avatarColor}
                    size={40}
                    kind={preview.roomType === 'm.space' ? 'space' : 'group'}
                    avatarMxcUrl={preview.avatarMxcUrl}
                  />
                  <div className="chat-row-body">
                    <div className="chat-row-title">{preview.name}</div>
                    <div className="chat-row-preview">{describeSpaceRoom(preview)}</div>
                  </div>
                  <button
                    type="button"
                    className="invite-btn accept"
                    disabled={busy}
                    onClick={() => {
                      if (!activeSpace) return;
                      if (needsKnock) {
                        setKnockTarget({
                          roomId: preview.roomId,
                          name: preview.name,
                          avatarColor: preview.avatarColor,
                          avatarMxcUrl: preview.avatarMxcUrl,
                          viaServers: preview.via,
                        });
                      } else {
                        void joinSpaceRoom(activeSpace.roomId, preview.roomId);
                      }
                    }}
                  >
                    {busy ? <Loader2 size={13} className="spin" /> : <Plus size={13} strokeWidth={2.8} />}
                    {busy ? 'Joining' : needsKnock ? 'Knock' : 'Join'}
                  </button>
                </div>
              );
            })}
          </>
        )}
      </div>

      <button
        type="button"
        className="compose-fab"
        onClick={() => {
          // Started inside a space, the new chat becomes part of it (when allowed to add rooms)
          setNewChatSpaceId(activeSpace?.canEditChildren ? activeSpace.roomId : null);
          setNewChatOpen(true);
        }}
        aria-label="New message or group"
        title="New Chat"
      >
        <Pencil size={21} />
      </button>
    </section>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div
      style={{
        padding: '44px 20px',
        textAlign: 'center',
        color: 'var(--text-secondary)',
        fontSize: 14,
      }}
    >
      {text}
    </div>
  );
}
