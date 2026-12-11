import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Cable,
  Calendar,
  ChevronDown,
  ChevronUp,
  Copy,
  Forward,
  History,
  ListFilter,
  Loader2,
  Lock,
  PanelRight,
  Phone,
  Search,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoom, MatrixTimelineEvent } from '../types/matrix';
import { findDmPeerId } from '../utils/bridgedAccounts';
import { formatChatListTime, getRoomSubtitle } from '../utils/format';
import {
  buildMatchSnippet,
  parseSearchQuery,
  type SearchHasFilter,
} from '../utils/searchEngine';
import { Avatar } from './Avatar';

interface ChatHeaderProps {
  room: MatrixRoom;
}

const QUICK_HAS_FILTERS: { id: SearchHasFilter; label: string }[] = [
  { id: 'media', label: 'Media' },
  { id: 'file', label: 'Files' },
  { id: 'link', label: 'Links' },
  { id: 'poll', label: 'Polls' },
  { id: 'voice', label: 'Voice' },
];

export function ChatHeader({ room }: ChatHeaderProps) {
  const currentUserId = useChatStore((s) => s.currentUserId);
  const adapterMode = useChatStore((s) => s.adapterMode);
  const users = useChatStore((s) => s.users);
  const timelines = useChatStore((s) => s.timelines);
  const infoDrawerOpen = useChatStore((s) => s.infoDrawerOpen);
  const inChatSearchOpen = useChatStore((s) => s.inChatSearchOpen);
  const inChatSearchQuery = useChatStore((s) => s.inChatSearchQuery);
  const inChatSearchSenderId = useChatStore((s) => s.inChatSearchSenderId);
  const inChatSearchDate = useChatStore((s) => s.inChatSearchDate);
  const inChatSearchHas = useChatStore((s) => s.inChatSearchHas);
  const inChatSearchFilterOnly = useChatStore((s) => s.inChatSearchFilterOnly);
  const inChatSearchFocusNonce = useChatStore((s) => s.inChatSearchFocusNonce);
  const inChatMatchIds = useChatStore((s) => s.inChatMatchIds);
  const inChatMatchIndex = useChatStore((s) => s.inChatMatchIndex);
  const selectedEventIds = useChatStore((s) => s.selectedEventIds);

  const setMobileView = useChatStore((s) => s.setMobileView);
  const setInfoDrawerOpen = useChatStore((s) => s.setInfoDrawerOpen);
  const openUserProfile = useChatStore((s) => s.openUserProfile);
  const setInChatSearchOpen = useChatStore((s) => s.setInChatSearchOpen);
  const setInChatSearchQuery = useChatStore((s) => s.setInChatSearchQuery);
  const setInChatSearchSenderId = useChatStore((s) => s.setInChatSearchSenderId);
  const setInChatSearchDate = useChatStore((s) => s.setInChatSearchDate);
  const setInChatSearchHas = useChatStore((s) => s.setInChatSearchHas);
  const setInChatSearchFilterOnly = useChatStore((s) => s.setInChatSearchFilterOnly);
  const stepInChatMatch = useChatStore((s) => s.stepInChatMatch);
  const clearInChatSearchFilters = useChatStore((s) => s.clearInChatSearchFilters);
  const loadMoreMessages = useChatStore((s) => s.loadMoreMessages);
  const searchServerMessages = useChatStore((s) => s.searchServerMessages);
  const jumpToEvent = useChatStore((s) => s.jumpToEvent);
  const clearSelection = useChatStore((s) => s.clearSelection);
  const requestDeleteMessages = useChatStore((s) => s.requestDeleteMessages);
  const openForwardModal = useChatStore((s) => s.openForwardModal);
  const showToast = useChatStore((s) => s.showToast);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const [senderMenuOpen, setSenderMenuOpen] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [serverHits, setServerHits] = useState<MatrixTimelineEvent[]>([]);
  const [serverSearching, setServerSearching] = useState(false);
  const [serverPanelOpen, setServerPanelOpen] = useState(false);

  const subtitle = getRoomSubtitle(room, users, currentUserId);
  const peerId = findDmPeerId(room, currentUserId);
  const peer = peerId ? users[peerId] : undefined;
  const peerOnline = peer?.presence === 'online';
  const isSelecting = selectedEventIds.length > 0;

  const parsedQuery = useMemo(() => parseSearchQuery(inChatSearchQuery), [inChatSearchQuery]);
  const hasActiveCriteria =
    parsedQuery.hasActiveFilter ||
    Boolean(inChatSearchSenderId) ||
    Boolean(inChatSearchDate) ||
    Boolean(inChatSearchHas);

  // Re-focus and select query whenever Cmd/Ctrl+F is pressed
  useEffect(() => {
    if (!inChatSearchOpen) return;
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [inChatSearchOpen, inChatSearchFocusNonce]);

  // Close sender picker when search bar closes or room changes
  useEffect(() => {
    setSenderMenuOpen(false);
    setServerHits([]);
    setServerPanelOpen(false);
  }, [inChatSearchOpen, room.roomId]);

  // Live unencrypted rooms: supplement local search with Matrix server `/search` for older unloaded history
  useEffect(() => {
    const term = parsedQuery.serverSearchTerm;
    if (
      !inChatSearchOpen ||
      adapterMode !== 'live' ||
      room.encrypted ||
      term.length < 2
    ) {
      setServerHits([]);
      setServerSearching(false);
      return;
    }

    let cancelled = false;
    setServerSearching(true);
    const timer = window.setTimeout(() => {
      void searchServerMessages({ term, roomId: room.roomId, limit: 20 })
        .then((res) => {
          if (cancelled) return;
          const loadedIds = new Set((timelines[room.roomId] ?? []).map((e) => e.eventId));
          const extra = res.events.filter((e) => !loadedIds.has(e.eventId));
          setServerHits(extra);
        })
        .catch(() => {
          if (!cancelled) setServerHits([]);
        })
        .finally(() => {
          if (!cancelled) setServerSearching(false);
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inChatSearchOpen, adapterMode, room.encrypted, room.roomId, parsedQuery.serverSearchTerm, searchServerMessages, timelines]);

  const roomMembers = useMemo(() => {
    const seen = new Set<string>(room.memberIds);
    for (const ev of timelines[room.roomId] ?? []) {
      seen.add(ev.senderId);
    }
    return Array.from(seen)
      .map((uid) => ({
        userId: uid as typeof currentUserId,
        displayName: users[uid as typeof currentUserId]?.displayName ?? uid.split(':')[0].replace(/^@/, ''),
        avatarColor: users[uid as typeof currentUserId]?.avatarColor ?? 0,
        avatarMxcUrl: users[uid as typeof currentUserId]?.avatarMxcUrl,
        avatarUrl: users[uid as typeof currentUserId]?.avatarUrl,
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [room.memberIds, room.roomId, timelines, users]);

  const handleLoadEarlierHistory = async () => {
    if (loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      let loadedBatches = 0;
      for (let i = 0; i < 5; i++) {
        const hasMore = await loadMoreMessages(room.roomId);
        loadedBatches++;
        if (!hasMore) {
          showToast('Reached the beginning of chat history');
          break;
        }
      }
      if (loadedBatches === 5) {
        showToast('Loaded earlier messages — search results updated');
      }
    } finally {
      setLoadingEarlier(false);
    }
  };

  const handleCopySelected = () => {
    const events = (timelines[room.roomId] ?? []).filter((e) => selectedEventIds.includes(e.eventId));
    const text = events.map((e) => e.content.body).join('\n');
    void navigator.clipboard?.writeText(text);
    clearSelection();
    showToast(`Copied ${events.length} message${events.length > 1 ? 's' : ''}`);
  };

  const selectedSender = inChatSearchSenderId ? users[inChatSearchSenderId] : undefined;

  return (
    <>
      <header className="chat-header">
        {isSelecting ? (
          <div className="selection-bar">
            <div className="selection-bar-left">
              <button
                type="button"
                className="icon-btn"
                onClick={clearSelection}
                aria-label="Cancel selection"
              >
                <X size={20} />
              </button>
              <span>
                {selectedEventIds.length} selected
              </span>
            </div>
            <div className="selection-bar-actions">
              <button
                type="button"
                className="pill-action-btn"
                onClick={() => openForwardModal(room.roomId, selectedEventIds)}
                title="Forward selected messages to any chat"
              >
                <Forward size={15} /> Forward
              </button>
              <button type="button" className="pill-action-btn" onClick={handleCopySelected}>
                <Copy size={15} /> Copy
              </button>
              <button
                type="button"
                className="pill-action-btn danger"
                onClick={() => requestDeleteMessages(room.roomId, selectedEventIds)}
              >
                <Trash2 size={15} /> Delete
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="chat-header-left">
              <button
                type="button"
                className="mobile-back-btn"
                onClick={() => setMobileView('list')}
                aria-label="Back to chat list"
              >
                <ArrowLeft size={20} />
              </button>

              <button
                type="button"
                className="chat-header-identity"
                onClick={() => {
                  if (peerId) {
                    openUserProfile(peerId, room.roomId);
                  } else {
                    setInfoDrawerOpen(!infoDrawerOpen);
                  }
                }}
                aria-label={peerId ? `Open ${room.name}'s profile` : 'Open chat details'}
              >
                <Avatar
                  name={room.name}
                  colorIndex={room.avatarColor}
                  size={40}
                  kind={room.roomKind}
                  online={peerOnline}
                  avatarMxcUrl={room.avatarMxcUrl}
                />
                <div style={{ minWidth: 0 }}>
                  <div className="chat-header-title-row">
                    <span className="chat-header-name">{room.name}</span>
                    {peer?.bridged ? (
                      <span
                        className="header-bridge-pill"
                        title={`Bridged ${peer.bridged.protocolName} DM (not a native Matrix account)`}
                      >
                        <Cable size={11} /> {peer.bridged.protocolName}
                      </span>
                    ) : (
                      room.roomKind !== 'dm' &&
                      room.bridgeInfo && (
                        <span
                          className="header-bridge-pill"
                          title={`Bridged ${room.bridgeInfo.protocolName} group${
                            room.bridgeInfo.channelName ? ` · ${room.bridgeInfo.channelName}` : ''
                          }`}
                        >
                          <Cable size={11} /> Bridged · {room.bridgeInfo.protocolName}
                        </span>
                      )
                    )}
                    {room.encrypted && (
                      <span
                        className="e2ee-badge"
                        title={
                          room.encryptionVerified
                            ? 'End-to-end encrypted & cross-signed verified (Matrix Megolm)'
                            : 'End-to-end encrypted (Matrix Megolm)'
                        }
                      >
                        <Lock size={13} strokeWidth={2.4} />
                      </span>
                    )}
                  </div>
                  <div className={`chat-header-sub ${subtitle.accent ? 'accent' : ''}`}>
                    {subtitle.text}
                  </div>
                </div>
              </button>
            </div>

            <div className="chat-header-actions">
              <button
                type="button"
                className={`icon-btn ${inChatSearchOpen ? 'active' : ''}`}
                onClick={() => setInChatSearchOpen(!inChatSearchOpen)}
                aria-label="Search in conversation"
                title="Search in chat (⌘F)"
              >
                <Search size={19} />
              </button>

              {room.roomKind !== 'saved' && room.roomKind !== 'channel' && (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => showToast('MatrixRTC / Element Call integration planned for Milestone 3')}
                  aria-label="Start voice call"
                  title="Voice / Video Call"
                >
                  <Phone size={19} />
                </button>
              )}

              <button
                type="button"
                className={`icon-btn ${infoDrawerOpen ? 'active' : ''}`}
                onClick={() => setInfoDrawerOpen(!infoDrawerOpen)}
                aria-label="Toggle info sidebar"
                title="Chat Info"
              >
                <PanelRight size={19} />
              </button>
            </div>
          </>
        )}
      </header>

      {inChatSearchOpen && (
        <div className="inchat-search-wrap" role="search" aria-label={`Search in ${room.name}`}>
          <div className="inchat-search-bar">
            <div className="search-pill" style={{ height: 34, flex: 1 }}>
              <Search size={15} className="search-pill-icon" />
              <input
                ref={searchInputRef}
                type="text"
                value={inChatSearchQuery}
                onChange={(e) => setInChatSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setInChatSearchOpen(false);
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    stepInChatMatch(e.shiftKey ? -1 : 1);
                  }
                }}
                placeholder={`Search in ${room.name} (from:, has:, "phrase")…`}
                autoFocus
              />
              {hasActiveCriteria && (
                <button
                  type="button"
                  className="search-clear-btn"
                  onClick={clearInChatSearchFilters}
                  aria-label="Clear search query and filters"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {hasActiveCriteria && (
              <div className="inchat-match-nav">
                <span className="inchat-match-count" aria-live="polite">
                  {inChatMatchIds.length > 0
                    ? `${inChatMatchIndex + 1} / ${inChatMatchIds.length}`
                    : '0 matches'}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 28, height: 28 }}
                  disabled={inChatMatchIds.length === 0}
                  onClick={() => stepInChatMatch(1)}
                  title="Older match (Enter)"
                  aria-label="Previous older match"
                >
                  <ChevronUp size={16} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 28, height: 28 }}
                  disabled={inChatMatchIds.length === 0}
                  onClick={() => stepInChatMatch(-1)}
                  title="Newer match (Shift+Enter)"
                  aria-label="Next newer match"
                >
                  <ChevronDown size={16} />
                </button>
              </div>
            )}

            {/* Filter by member (useful in groups/spaces) */}
            {roomMembers.length > 1 && (
              <div className="inchat-sender-wrap">
                <button
                  type="button"
                  className={`icon-btn ${inChatSearchSenderId || senderMenuOpen ? 'active' : ''}`}
                  style={{ width: 32, height: 32 }}
                  onClick={() => setSenderMenuOpen((o) => !o)}
                  title="Filter by sender"
                  aria-label="Filter by sender"
                  aria-expanded={senderMenuOpen}
                >
                  <UserIcon size={16} />
                </button>
                {senderMenuOpen && (
                  <div className="inchat-sender-popover" role="menu">
                    <div className="inchat-sender-popover-title">Messages from</div>
                    {inChatSearchSenderId && (
                      <button
                        type="button"
                        className="inchat-sender-item clear"
                        onClick={() => {
                          setInChatSearchSenderId(null);
                          setSenderMenuOpen(false);
                        }}
                      >
                        Everyone
                      </button>
                    )}
                    {roomMembers.map((m) => (
                      <button
                        key={m.userId}
                        type="button"
                        className={`inchat-sender-item ${inChatSearchSenderId === m.userId ? 'active' : ''}`}
                        onClick={() => {
                          setInChatSearchSenderId(inChatSearchSenderId === m.userId ? null : m.userId);
                          setSenderMenuOpen(false);
                        }}
                      >
                        <Avatar
                          name={m.displayName}
                          colorIndex={m.avatarColor}
                          size={24}
                          avatarMxcUrl={m.avatarMxcUrl}
                          avatarUrl={m.avatarUrl}
                        />
                        <span>{m.displayName}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Filter by date */}
            <div className="inchat-date-wrap">
              <button
                type="button"
                className={`icon-btn ${inChatSearchDate ? 'active' : ''}`}
                style={{ width: 32, height: 32 }}
                onClick={() => {
                  const el = dateInputRef.current;
                  if (!el) return;
                  if (typeof el.showPicker === 'function') {
                    el.showPicker();
                  } else {
                    el.focus();
                    el.click();
                  }
                }}
                title="Jump to or filter by date"
                aria-label="Filter by date"
              >
                <Calendar size={16} />
              </button>
              <input
                ref={dateInputRef}
                type="date"
                className="inchat-date-hidden"
                value={inChatSearchDate}
                onChange={(e) => setInChatSearchDate(e.target.value)}
                aria-label="Pick search date"
              />
            </div>

            {/* Toggle jump-in-context vs filter-only view */}
            <button
              type="button"
              className={`icon-btn ${inChatSearchFilterOnly ? 'active' : ''}`}
              style={{ width: 32, height: 32 }}
              onClick={() => setInChatSearchFilterOnly(!inChatSearchFilterOnly)}
              title={
                inChatSearchFilterOnly
                  ? 'Showing matches only — click to show full chat context'
                  : 'Show only matching messages'
              }
              aria-label="Toggle filter-only view"
              aria-pressed={inChatSearchFilterOnly}
            >
              <ListFilter size={16} />
            </button>

            <button
              type="button"
              className="icon-btn"
              style={{ width: 32, height: 32 }}
              onClick={() => setInChatSearchOpen(false)}
              aria-label="Close in-chat search"
              title="Close (Esc)"
            >
              <X size={17} />
            </button>
          </div>

          {/* Compact filter chips & live history controls */}
          <div className="inchat-filter-row">
            {inChatSearchSenderId && (
              <button
                type="button"
                className="search-filter-chip active"
                onClick={() => setInChatSearchSenderId(null)}
              >
                From: {selectedSender?.displayName ?? inChatSearchSenderId} <X size={11} />
              </button>
            )}
            {inChatSearchDate && (
              <button
                type="button"
                className="search-filter-chip active"
                onClick={() => setInChatSearchDate('')}
              >
                Date: {inChatSearchDate} <X size={11} />
              </button>
            )}
            {QUICK_HAS_FILTERS.map((f) => {
              const active = inChatSearchHas === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  className={`search-filter-chip ${active ? 'active' : ''}`}
                  onClick={() => setInChatSearchHas(active ? null : f.id)}
                >
                  {f.label}
                </button>
              );
            })}

            {adapterMode === 'live' && (
              <button
                type="button"
                className="search-filter-chip history-btn"
                disabled={loadingEarlier}
                onClick={() => void handleLoadEarlierHistory()}
                title={
                  room.encrypted
                    ? 'Decrypt and load earlier history batches into local search'
                    : 'Load earlier history batches into this room'
                }
              >
                {loadingEarlier ? <Loader2 size={11} className="spin" /> : <History size={11} />}
                {loadingEarlier ? 'Loading…' : 'Search earlier'}
              </button>
            )}

            {adapterMode === 'live' && !room.encrypted && (serverSearching || serverHits.length > 0) && (
              <button
                type="button"
                className={`search-filter-chip ${serverPanelOpen ? 'active' : ''}`}
                onClick={() => setServerPanelOpen((o) => !o)}
              >
                {serverSearching ? (
                  <>
                    <Loader2 size={11} className="spin" /> Checking server…
                  </>
                ) : (
                  <>+{serverHits.length} older on server</>
                )}
              </button>
            )}
          </div>

          {serverPanelOpen && serverHits.length > 0 && (
            <div className="inchat-server-hits">
              {serverHits.map((ev) => {
                const senderName =
                  users[ev.senderId]?.displayName ?? ev.senderId.split(':')[0].replace(/^@/, '');
                const segments = buildMatchSnippet(ev.content.body, parsedQuery.highlightTerms, 110);
                return (
                  <button
                    key={ev.eventId}
                    type="button"
                    className="inchat-server-hit-row"
                    onClick={() => {
                      setServerPanelOpen(false);
                      jumpToEvent(ev.eventId);
                    }}
                  >
                    <div className="inchat-server-hit-meta">
                      <strong>{senderName}</strong>
                      <span>{formatChatListTime(ev.originServerTs)}</span>
                    </div>
                    <div className="inchat-server-hit-body">
                      {segments.map((seg, i) =>
                        seg.match ? (
                          <mark key={i} className="search-highlight">
                            {seg.text}
                          </mark>
                        ) : (
                          seg.text
                        ),
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </>
  );
}
