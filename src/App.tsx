import { lazy, Suspense, useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { ArrowLeft, MessageCircle, Upload } from 'lucide-react';
import { PHONE_LAYOUT_QUERY, useChatStore } from './store/useChatStore';
import { readAudioDuration, readImageDimensions, readVideoMetadata } from './services/matrixMedia';
import { getLastEventPreview } from './utils/format';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FolderRail } from './components/FolderRail';
import { ChatList } from './components/ChatList';
import { ChatHeader } from './components/ChatHeader';
import { PinnedBanner } from './components/PinnedBanner';
import { LiveLocationBanner } from './components/LiveLocationBanner';
import { JoinRequestsBar } from './components/JoinRequestsBar';
import { RoomUpgradedBanner } from './components/RoomUpgradedBanner';
import { TopicTabs } from './components/TopicTabs';
import { MessageList } from './components/MessageList';
import { Composer } from './components/Composer';
import { ContextMenu } from './components/ContextMenu';
import { MapMenu } from './components/MapMenu';
import { useMediaQuery } from './hooks/useMediaQuery';
import { useNotifications } from './hooks/useNotifications';
import { useScheduledMessages } from './hooks/useScheduledMessages';
import { consumePendingSsoServer } from './services/sessionStorage';
import { loginWithSsoToken } from './services/matrixAuth';
import { listenForSharedContent } from './services/shareTarget';
import { followNativeKeyboard } from './services/nativeKeyboard';

// Lazy-loaded drawers & modals (fetched only when opened to keep initial load snappy)
const LeftDrawer = lazy(() => import('./components/LeftDrawer').then((m) => ({ default: m.LeftDrawer })));
const InfoDrawer = lazy(() => import('./components/InfoDrawer').then((m) => ({ default: m.InfoDrawer })));
const Lightbox = lazy(() => import('./components/Lightbox').then((m) => ({ default: m.Lightbox })));
const DocumentPreviewModal = lazy(() =>
  import('./components/DocumentPreviewModal').then((m) => ({ default: m.DocumentPreviewModal }))
);
const NewChatModal = lazy(() => import('./components/NewChatModal').then((m) => ({ default: m.NewChatModal })));
const AppearanceModal = lazy(() => import('./components/AppearanceModal').then((m) => ({ default: m.AppearanceModal })));
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
const StorageUsageModal = lazy(() =>
  import('./components/StorageUsageModal').then((m) => ({ default: m.StorageUsageModal })),
);
const LoginModal = lazy(() => import('./components/LoginModal').then((m) => ({ default: m.LoginModal })));
const SecurityModal = lazy(() => import('./components/SecurityModal').then((m) => ({ default: m.SecurityModal })));
const AttachmentConfirmModal = lazy(() => import('./components/AttachmentConfirmModal').then((m) => ({ default: m.AttachmentConfirmModal })));
const StickerPackModal = lazy(() => import('./components/StickerPackModal').then((m) => ({ default: m.StickerPackModal })));
const TelegramStickerImportModal = lazy(() => import('./components/TelegramStickerImportModal').then((m) => ({ default: m.TelegramStickerImportModal })));
const UserProfileModal = lazy(() => import('./components/UserProfileModal').then((m) => ({ default: m.UserProfileModal })));
const VideoNoteRecorderModal = lazy(() => import('./components/VideoNoteRecorderModal').then((m) => ({ default: m.VideoNoteRecorderModal })));
const ShortcutsModal = lazy(() => import('./components/ShortcutsModal').then((m) => ({ default: m.ShortcutsModal })));
const DeleteConfirmModal = lazy(() => import('./components/DeleteConfirmModal').then((m) => ({ default: m.DeleteConfirmModal })));
const ForwardModal = lazy(() => import('./components/ForwardModal').then((m) => ({ default: m.ForwardModal })));
const ShareTargetModal = lazy(() =>
  import('./components/ShareTargetModal').then((m) => ({ default: m.ShareTargetModal })),
);
const EditSpaceModal = lazy(() => import('./components/EditSpaceModal').then((m) => ({ default: m.EditSpaceModal })));
const KnockRoomModal = lazy(() => import('./components/KnockRoomModal').then((m) => ({ default: m.KnockRoomModal })));
const JoinRequestsModal = lazy(() => import('./components/JoinRequestsModal').then((m) => ({ default: m.JoinRequestsModal })));
const UpgradeRoomModal = lazy(() => import('./components/UpgradeRoomModal').then((m) => ({ default: m.UpgradeRoomModal })));
const JoinRoomModal = lazy(() => import('./components/JoinRoomModal').then((m) => ({ default: m.JoinRoomModal })));

/** One dialog that fails to render must not take the chat or the other dialogs down with it */
function DialogGuard({ children }: { children: ReactNode }) {
  const showToast = useChatStore((s) => s.showToast);
  return (
    <ErrorBoundary fallback={null} onError={() => showToast("This window couldn't be opened")}>
      {children}
    </ErrorBoundary>
  );
}

const panelToastAt = new Map<string, number>();

/**
 * Same idea for a part of the chat pane (the header, the banners, the message input). It retries
 * whenever its inputs change, so a pane recovers on its own once the offending data is gone.
 */
function PanelGuard({
  label,
  resetKeys,
  fallback = null,
  children,
}: {
  label: string;
  resetKeys: readonly unknown[];
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const showToast = useChatStore((s) => s.showToast);
  return (
    <ErrorBoundary
      fallback={fallback}
      resetKeys={resetKeys}
      onError={() => {
        // A persistently broken pane is retried on every update: say so once in a while, not each time
        const now = Date.now();
        if (now - (panelToastAt.get(label) ?? 0) < 5_000) return;
        panelToastAt.set(label, now);
        showToast(`${label} couldn't be displayed`);
      }}
    >
      {children}
    </ErrorBoundary>
  );
}

/** Inline fallback for a conversation whose rendering threw */
function ConversationError({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <div className="conversation-error" role="alert">
      <p>Neogram couldn't display this conversation.</p>
      <pre className="app-crash-detail">{error.message}</pre>
      <button type="button" className="pill-action-btn" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

/** iOS and iPadOS, whose web view has a back swipe of its own (iPadOS reports itself as a Mac) */
function isAppleTouchDevice(): boolean {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function App() {
  const rooms = useChatStore((s) => s.rooms);
  const timelines = useChatStore((s) => s.timelines);
  const resolvedEvents = useChatStore((s) => s.resolvedEvents);
  const activeRoomId = useChatStore((s) => s.activeRoomId);
  const activeThreadRootId = useChatStore((s) => s.activeThreadRootId);
  const activeTopicByRoom = useChatStore((s) => s.activeTopicByRoom);
  const activeSavedTag = useChatStore((s) => s.activeSavedTag);
  const mobileView = useChatStore((s) => s.mobileView);
  const mobileNav = useChatStore((s) => s.mobileNav);
  // On a phone the chat list takes the whole screen. The chat behind it is unmounted rather than
  // hidden, so a voice message, audio file or video playing in it stops when the user goes back
  const onPhone = useMediaQuery(PHONE_LAYOUT_QUERY);
  const chatOnScreen = !(onPhone && mobileView === 'list');
  const toast = useChatStore((s) => s.toast);

  const leftDrawerOpen = useChatStore((s) => s.leftDrawerOpen);
  const infoDrawerOpen = useChatStore((s) => s.infoDrawerOpen);
  const lightbox = useChatStore((s) => s.lightbox);
  const previewingFile = useChatStore((s) => s.previewingFile);
  const newChatOpen = useChatStore((s) => s.newChatOpen);
  const appearanceOpen = useChatStore((s) => s.appearanceOpen);
  const storageUsageOpen = useChatStore((s) => s.storageUsageOpen);
  const settingsOpen = useChatStore((s) => s.settingsOpen);
  const loginModalOpen = useChatStore((s) => s.loginModalOpen);
  const securityModalOpen = useChatStore((s) => s.securityModalOpen);
  const pendingAttachmentsCount = useChatStore((s) => s.pendingAttachments.length);
  const inspectingPack = useChatStore((s) => s.inspectingPack);
  const telegramImportOpen = useChatStore((s) => s.telegramImportOpen);
  const viewingUserId = useChatStore((s) => s.viewingUserId);
  const videoNoteRecorderOpen = useChatStore((s) => s.videoNoteRecorderOpen);
  const shortcutsOpen = useChatStore((s) => s.shortcutsOpen);
  const pendingDelete = useChatStore((s) => s.pendingDelete);
  const pendingForward = useChatStore((s) => s.pendingForward);
  const addToSpaceTarget = useChatStore((s) => s.addToSpaceTarget);
  const knockTarget = useChatStore((s) => s.knockTarget);
  const joinRequestRoomId = useChatStore((s) => s.joinRequestRoomId);
  const upgradeTargetId = useChatStore((s) => s.upgradeTargetId);
  const roomLinkTarget = useChatStore((s) => s.roomLinkTarget);
  // Content shared from another app waits for a chat to be picked, and for sign-in first if needed
  const shareAwaitsChat = useChatStore((s) => Boolean(s.incomingShare && !s.incomingShare.targetRoomId));

  useNotifications();

  // In the Android app, content shared to Neogram from other apps (src/services/shareTarget.ts)
  useEffect(() => listenForSharedContent(), []);
  // Messages written earlier and set to go out at a time (src/hooks/useScheduledMessages.ts)
  useScheduledMessages();
  // In the apps: no form bar above the iOS keyboard, and the page knows when the keyboard is up
  useEffect(() => followNativeKeyboard(), []);

  const setInChatSearchOpen = useChatStore((s) => s.setInChatSearchOpen);
  const focusGlobalSearch = useChatStore((s) => s.focusGlobalSearch);
  const openThread = useChatStore((s) => s.openThread);
  const clearSelection = useChatStore((s) => s.clearSelection);
  const setLeftDrawerOpen = useChatStore((s) => s.setLeftDrawerOpen);
  const setNewChatOpen = useChatStore((s) => s.setNewChatOpen);
  const setAppearanceOpen = useChatStore((s) => s.setAppearanceOpen);
  const setLoginModalOpen = useChatStore((s) => s.setLoginModalOpen);
  const setSecurityModalOpen = useChatStore((s) => s.setSecurityModalOpen);
  const setInspectingPack = useChatStore((s) => s.setInspectingPack);
  const closeTelegramImport = useChatStore((s) => s.closeTelegramImport);
  const closeUserProfile = useChatStore((s) => s.closeUserProfile);
  const setVideoNoteRecorderOpen = useChatStore((s) => s.setVideoNoteRecorderOpen);
  const setShortcutsOpen = useChatStore((s) => s.setShortcutsOpen);
  const setAddToSpaceTarget = useChatStore((s) => s.setAddToSpaceTarget);
  const setRoomLinkTarget = useChatStore((s) => s.setRoomLinkTarget);
  const setMobileView = useChatStore((s) => s.setMobileView);
  const setSession = useChatStore((s) => s.setSession);
  const stageAttachments = useChatStore((s) => s.stageAttachments);
  const clearPendingAttachments = useChatStore((s) => s.clearPendingAttachments);
  const showToast = useChatStore((s) => s.showToast);

  const [dragOver, setDragOver] = useState(false);

  const activeRoom = useMemo(
    () => rooms.find((r) => r.roomId === activeRoomId) ?? rooms[0] ?? null,
    [rooms, activeRoomId]
  );

  const allRoomEvents = useMemo(
    () => (activeRoom ? timelines[activeRoom.roomId] ?? [] : []),
    [activeRoom, timelines]
  );

  const activeThreadRoot = useMemo(() => {
    if (!activeThreadRootId) return null;
    return (
      allRoomEvents.find((e) => e.eventId === activeThreadRootId) ??
      resolvedEvents[activeThreadRootId] ??
      null
    );
  }, [activeThreadRootId, allRoomEvents, resolvedEvents]);

  const activeThreadReplies = useMemo(() => {
    if (!activeThreadRootId) return [];
    return allRoomEvents.filter((e) => e.threadRootId === activeThreadRootId);
  }, [activeThreadRootId, allRoomEvents]);

  const visibleEvents = useMemo(() => {
    if (!activeRoom) return [];
    if (activeThreadRootId) {
      return [...(activeThreadRoot ? [activeThreadRoot] : []), ...activeThreadReplies];
    }
    let list = allRoomEvents;
    if (activeRoom.topics && activeRoom.topics.length > 0) {
      const topicId = activeTopicByRoom[activeRoom.roomId] ?? activeRoom.topics[0].id;
      list = list.filter((e) => !e.topicId || e.topicId === topicId);
    }
    if (activeRoom.roomKind === 'saved' && activeSavedTag) {
      list = list.filter((e) => e.tags?.includes(activeSavedTag));
    }
    return list;
  }, [
    activeRoom,
    activeThreadRootId,
    activeThreadRoot,
    activeThreadReplies,
    allRoomEvents,
    activeTopicByRoom,
    activeSavedTag,
  ]);

  // Complete Matrix SSO callback if returning with ?loginToken=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const loginToken = params.get('loginToken');
    if (!loginToken) return;

    // Strip the single-use token from the browser URL immediately
    params.delete('loginToken');
    const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);

    const pending = consumePendingSsoServer();
    if (!pending) return;

    void loginWithSsoToken({
      baseUrl: pending.baseUrl,
      serverName: pending.serverName,
      token: loginToken,
    })
      .then((session) => {
        setSession(session);
        setLoginModalOpen(true);
      })
      .catch((err: unknown) => {
        showToast(err instanceof Error ? err.message : 'Matrix SSO sign-in failed');
      });
  }, [setSession, setLoginModalOpen, showToast]);

  // On a phone an open chat gets its own history entry, so the iOS swipe-back gesture and the
  // Android back button return to the chat list instead of leaving the app
  useEffect(() => {
    if (mobileView !== 'chat' || !window.matchMedia(PHONE_LAYOUT_QUERY).matches) return;
    window.history.pushState({ neogramChat: true }, '');
    // On an iPhone or iPad the back swipe slides the chat away by itself; the list must not slide again
    const onPopState = () => setMobileView('list', isAppleTouchDevice() ? 'none' : 'pop');
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      // The chat was left another way (the back arrow in its header): drop the entry made for it
      if ((window.history.state as { neogramChat?: boolean } | null)?.neogramChat) window.history.back();
    };
  }, [mobileView, setMobileView]);

  // Global keyboard shortcuts (Cmd/Ctrl+K for global search, Cmd/Ctrl+F for in-chat search, Esc to dismiss overlays)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        focusGlobalSearch();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setInChatSearchOpen(true);
      } else if (e.key === 'Escape') {
        setInChatSearchOpen(false);
        openThread(null);
        clearSelection();
        setLeftDrawerOpen(false);
        setNewChatOpen(false);
        setAppearanceOpen(false);
        setLoginModalOpen(false);
        setSecurityModalOpen(false);
        setInspectingPack(null);
        closeTelegramImport();
        closeUserProfile();
        setVideoNoteRecorderOpen(false);
        setShortcutsOpen(false);
        setAddToSpaceTarget(null);
        setRoomLinkTarget(null);
        clearPendingAttachments();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearSelection, focusGlobalSearch, openThread, setInChatSearchOpen, setLeftDrawerOpen, setNewChatOpen, setAppearanceOpen, setLoginModalOpen, setSecurityModalOpen, setInspectingPack, closeTelegramImport, closeUserProfile, setVideoNoteRecorderOpen, setShortcutsOpen, setAddToSpaceTarget, setRoomLinkTarget, clearPendingAttachments]);

  const handleDragOver = (e: DragEvent<HTMLElement>) => {
    if (!activeRoom || activeRoom.readOnly || activeRoom.tombstone) return;
    if (e.dataTransfer?.types.includes('Files')) {
      e.preventDefault();
      if (!dragOver) setDragOver(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    if (e.currentTarget === e.target) {
      setDragOver(false);
    }
  };

  const handleDrop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (!activeRoom || activeRoom.readOnly || activeRoom.tombstone) return;
    const files = Array.from(e.dataTransfer?.files ?? []).slice(0, 10);
    if (files.length === 0) return;

    const staged = await Promise.all(
      files.map(async (file, idx) => {
        const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name);
        const isAudio =
          !isVideo &&
          (file.type.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|opus|flac|aac)$/i.test(file.name));
        const isImage = !isVideo && !isAudio && file.type.startsWith('image/');
        const dims = isImage ? await readImageDimensions(file) : null;
        const vidMeta = isVideo ? await readVideoMetadata(file) : null;
        const audioDur = isAudio ? await readAudioDuration(file) : undefined;
        return {
          id: `drop_${Date.now()}_${idx}`,
          file,
          filename: file.name,
          mimeType:
            file.type ||
            (isVideo
              ? 'video/mp4'
              : isAudio
              ? 'audio/mpeg'
              : isImage
              ? 'image/png'
              : 'application/octet-stream'),
          kind: (isVideo ? 'video' : isAudio ? 'audio' : isImage ? 'image' : 'file') as
            | 'image'
            | 'video'
            | 'audio'
            | 'file',
          isVoice: isAudio ? false : undefined,
          previewUrl: isImage || isVideo || isAudio ? URL.createObjectURL(file) : undefined,
          width: vidMeta?.width ?? dims?.width,
          height: vidMeta?.height ?? dims?.height,
          durationSec: vidMeta?.durationSec ?? audioDur,
          thumbnailBlob: vidMeta?.thumbnailBlob,
          thumbnailMimeType: vidMeta?.thumbnailMimeType,
          thumbnailWidth: vidMeta?.thumbnailWidth,
          thumbnailHeight: vidMeta?.thumbnailHeight,
          thumbnailPreviewUrl: vidMeta?.thumbnailPreviewUrl,
        };
      })
    );
    stageAttachments(staged);
  };

  return (
    <div className={`app-shell mobile-${mobileView} nav-${mobileNav}`}>
      <FolderRail />
      <ChatList />

      <main
        className="chat-main"
        aria-label="Active conversation"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(e) => void handleDrop(e)}
      >
        {dragOver && activeRoom && (
          <div className="drop-overlay">
            <div className="drop-overlay-card">
              <Upload size={30} color="var(--accent)" />
              <div style={{ fontWeight: 700, fontSize: 16 }}>
                Drop files to send to {activeRoom.name}
              </div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                {activeRoom.encrypted
                  ? 'Encrypted locally with AES-256-CTR before upload'
                  : 'Uploaded directly to Matrix homeserver'}
              </div>
            </div>
          </div>
        )}
        {activeRoom && chatOnScreen ? (
          <>
            <PanelGuard label="The chat header" resetKeys={[activeRoom]}>
              <ChatHeader room={activeRoom} />
            </PanelGuard>
            {activeThreadRootId ? (
              <PanelGuard label="The thread bar" resetKeys={[activeRoom, activeThreadRootId]}>
                <div className="thread-focus-bar" role="region" aria-label="Thread replies">
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 32, height: 32 }}
                    onClick={() => openThread(null)}
                    aria-label="Back to chat"
                    title="Back to chat (Esc)"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <MessageCircle size={16} color="var(--accent)" style={{ flexShrink: 0 }} />
                  <div className="thread-focus-meta">
                    <div className="thread-focus-title">
                      Replies{' '}
                      <span className="thread-focus-count">({activeThreadReplies.length})</span>
                    </div>
                    {activeThreadRoot && (
                      <div className="thread-focus-snippet">
                        {getLastEventPreview(activeThreadRoot)}
                      </div>
                    )}
                  </div>
                </div>
              </PanelGuard>
            ) : (
              <PanelGuard label="The chat banners" resetKeys={[activeRoom, allRoomEvents]}>
                <JoinRequestsBar room={activeRoom} />
                <RoomUpgradedBanner room={activeRoom} />
                <LiveLocationBanner room={activeRoom} events={allRoomEvents} />
                <PinnedBanner room={activeRoom} events={allRoomEvents} />
                <TopicTabs room={activeRoom} allRoomEvents={allRoomEvents} />
              </PanelGuard>
            )}
            <ErrorBoundary
              fallback={(error, retry) => <ConversationError error={error} retry={retry} />}
              resetKeys={[activeRoom.roomId, visibleEvents]}
            >
              <MessageList
                room={activeRoom}
                events={visibleEvents}
                allRoomEvents={allRoomEvents}
              />
            </ErrorBoundary>
            <PanelGuard label="The message input" resetKeys={[activeRoom.roomId, visibleEvents]}>
              <Composer room={activeRoom} events={visibleEvents} />
            </PanelGuard>
          </>
        ) : (
          <div className="service-notice" style={{ margin: 'auto' }}>
            Select a chat to start messaging
          </div>
        )}
      </main>

      <Suspense fallback={null}>
        {activeRoom && infoDrawerOpen && (
          <DialogGuard>
            <InfoDrawer room={activeRoom} events={allRoomEvents} />
          </DialogGuard>
        )}
        {leftDrawerOpen && (
          <DialogGuard>
            <LeftDrawer />
          </DialogGuard>
        )}
        {lightbox && (
          <DialogGuard>
            <Lightbox />
          </DialogGuard>
        )}
        {previewingFile && (
          <DialogGuard>
            <DocumentPreviewModal />
          </DialogGuard>
        )}
        {newChatOpen && (
          <DialogGuard>
            <NewChatModal />
          </DialogGuard>
        )}
        {/* Before the dialogs it opens, so they show on top of it */}
        {settingsOpen && (
          <DialogGuard>
            <SettingsModal />
          </DialogGuard>
        )}
        {appearanceOpen && (
          <DialogGuard>
            <AppearanceModal />
          </DialogGuard>
        )}
        {storageUsageOpen && (
          <DialogGuard>
            <StorageUsageModal />
          </DialogGuard>
        )}
        {loginModalOpen && (
          <DialogGuard>
            <LoginModal />
          </DialogGuard>
        )}
        {securityModalOpen && (
          <DialogGuard>
            <SecurityModal />
          </DialogGuard>
        )}
        {pendingAttachmentsCount > 0 && (
          <DialogGuard>
            <AttachmentConfirmModal />
          </DialogGuard>
        )}
        {inspectingPack && (
          <DialogGuard>
            <StickerPackModal />
          </DialogGuard>
        )}
        {telegramImportOpen && (
          <DialogGuard>
            <TelegramStickerImportModal />
          </DialogGuard>
        )}
        {viewingUserId && (
          <DialogGuard>
            <UserProfileModal />
          </DialogGuard>
        )}
        {videoNoteRecorderOpen && (
          <DialogGuard>
            <VideoNoteRecorderModal />
          </DialogGuard>
        )}
        {shortcutsOpen && (
          <DialogGuard>
            <ShortcutsModal />
          </DialogGuard>
        )}
        {pendingDelete && (
          <DialogGuard>
            <DeleteConfirmModal />
          </DialogGuard>
        )}
        {pendingForward && (
          <DialogGuard>
            <ForwardModal />
          </DialogGuard>
        )}
        {shareAwaitsChat && !loginModalOpen && (
          <DialogGuard>
            <ShareTargetModal />
          </DialogGuard>
        )}
        {addToSpaceTarget && (
          <DialogGuard>
            <EditSpaceModal />
          </DialogGuard>
        )}
        {knockTarget && (
          <DialogGuard>
            <KnockRoomModal />
          </DialogGuard>
        )}
        {joinRequestRoomId && (
          <DialogGuard>
            <JoinRequestsModal />
          </DialogGuard>
        )}
        {upgradeTargetId && (
          <DialogGuard>
            <UpgradeRoomModal />
          </DialogGuard>
        )}
        {roomLinkTarget && (
          <DialogGuard>
            <JoinRoomModal />
          </DialogGuard>
        )}
      </Suspense>
      <ContextMenu />
      <MapMenu />

      {toast && (
        <div className="toast-pill" role="status" aria-live="polite">
          {toast.message}
        </div>
      )}
    </div>
  );
}
export default App;
