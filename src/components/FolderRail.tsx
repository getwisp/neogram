import type { CSSProperties, MouseEvent } from 'react';
import {
  CircleDot,
  Layers,
  Menu,
  MessageCircle,
  Palette,
  Server,
  User,
  Users,
} from 'lucide-react';
import { getThemeMeta } from '../config/appearance';
import { DEMO_ONLY } from '../config/hosting';
import { useChatStore } from '../store/useChatStore';
import { spaceFolderId, spaceIdOfFolder } from '../types/matrix';
import type { FolderId, MatrixRoom, MatrixSpace, RoomId } from '../types/matrix';
import { Avatar } from './Avatar';

export interface FolderDef {
  id: FolderId;
  label: string;
  icon: typeof MessageCircle;
  /** The joined space behind a dynamic folder */
  space?: MatrixSpace;
  /** Nesting level below the top-level space (0 for top-level spaces and built-in folders) */
  depth: number;
}

/** Deepest nesting drawn in the rail; deeper spaces stay reachable through their parent's folder */
const MAX_SPACE_DEPTH = 3;

/**
 * The built-in folders plus one per joined space. A space nested inside another joined
 * space is listed right below its parent, so the rail mirrors the space hierarchy.
 */
export function getFolders(spaces: MatrixSpace[]): FolderDef[] {
  const folders: FolderDef[] = [
    { id: 'all', label: 'All Chats', icon: MessageCircle, depth: 0 },
    { id: 'dms', label: 'DMs', icon: User, depth: 0 },
    { id: 'groups', label: 'Groups', icon: Users, depth: 0 },
  ];
  const byId = new Map(spaces.map((s) => [s.roomId, s]));
  const placed = new Set<RoomId>();

  const place = (space: MatrixSpace, depth: number) => {
    // Loops are legal in the space graph, so every space is listed at most once
    if (placed.has(space.roomId)) return;
    placed.add(space.roomId);
    folders.push({ id: spaceFolderId(space.roomId), label: space.name, icon: Layers, space, depth });
    if (depth >= MAX_SPACE_DEPTH) return;
    for (const child of space.children) {
      const childSpace = child.isSpace ? byId.get(child.roomId) : undefined;
      if (childSpace) place(childSpace, depth + 1);
    }
  };

  const byName = (a: MatrixSpace, b: MatrixSpace) => a.name.localeCompare(b.name);
  const roots = spaces.filter((s) => !s.parentSpaceIds.some((id) => byId.has(id)));
  for (const space of roots.sort(byName)) place(space, 0);
  // Spaces whose parents only form a loop have no root; surface them at the top level
  for (const space of spaces) place(space, 0);

  folders.push({ id: 'unread', label: 'Unread', icon: CircleDot, depth: 0 });
  return folders;
}

export function matchesFolder(room: MatrixRoom, folder: FolderId): boolean {
  if (room.archived) return false;
  switch (folder) {
    case 'all':
      return true;
    case 'dms':
      return room.roomKind === 'dm' || room.roomKind === 'saved';
    case 'groups':
      return room.roomKind === 'group' || room.roomKind === 'channel' || room.roomKind === 'space';
    case 'unread':
      return room.unreadCount > 0 || Boolean(room.markedUnread);
    default: {
      const spaceId = spaceIdOfFolder(folder);
      return spaceId !== null && (room.spaceIds?.includes(spaceId) ?? false);
    }
  }
}

export function getFolderUnread(rooms: MatrixRoom[], folder: FolderId): { count: number; hasUnmuted: boolean } {
  const matching = rooms.filter((r) => matchesFolder(r, folder) && (r.unreadCount > 0 || Boolean(r.markedUnread)));
  const count = matching.reduce((sum, r) => sum + (r.unreadCount > 0 ? r.unreadCount : 1), 0);
  const hasUnmuted = matching.some((r) => !r.muted);
  return { count, hasUnmuted };
}

export function FolderRail() {
  const rooms = useChatStore((s) => s.rooms);
  const spaces = useChatStore((s) => s.spaces);
  const activeFolder = useChatStore((s) => s.activeFolder);
  const showArchived = useChatStore((s) => s.showArchived);
  const theme = useChatStore((s) => s.theme);
  const session = useChatStore((s) => s.session);
  const setActiveFolder = useChatStore((s) => s.setActiveFolder);
  const setLeftDrawerOpen = useChatStore((s) => s.setLeftDrawerOpen);
  const setAppearanceOpen = useChatStore((s) => s.setAppearanceOpen);
  const setLoginModalOpen = useChatStore((s) => s.setLoginModalOpen);
  const openContextMenu = useChatStore((s) => s.openContextMenu);

  const themeMeta = getThemeMeta(theme);
  const folders = getFolders(spaces);

  const openSpaceMenu = (space: MatrixSpace) => (e: MouseEvent) => {
    e.preventDefault();
    openContextMenu({ kind: 'space', x: e.clientX, y: e.clientY, roomId: space.roomId });
  };

  return (
    <aside className="folder-rail" aria-label="Chat folders">
      <button
        type="button"
        className="rail-menu-btn"
        onClick={() => setLeftDrawerOpen(true)}
        aria-label="Open main menu"
        title="Menu"
      >
        <Menu size={22} />
      </button>

      <nav className="rail-items">
        {folders.map((folder) => {
          const Icon = folder.icon;
          const space = folder.space;
          const isActive = !showArchived && activeFolder === folder.id;
          const { count, hasUnmuted } = getFolderUnread(rooms, folder.id);
          const className = [
            'rail-item',
            isActive ? 'active' : '',
            space ? 'space' : '',
            space && folder.depth > 0 ? 'nested' : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <button
              key={folder.id}
              type="button"
              className={className}
              style={space && folder.depth > 0 ? ({ '--rail-depth': folder.depth } as CSSProperties) : undefined}
              onClick={() => setActiveFolder(folder.id)}
              onContextMenu={space ? openSpaceMenu(space) : undefined}
              aria-pressed={isActive}
              title={space?.canonicalAlias ? `${space.name} · ${space.canonicalAlias}` : folder.label}
            >
              {space ? (
                <Avatar
                  name={space.name}
                  colorIndex={space.avatarColor}
                  size={24}
                  kind="space"
                  avatarMxcUrl={space.avatarMxcUrl}
                />
              ) : (
                <Icon size={21} strokeWidth={isActive ? 2.2 : 1.8} />
              )}
              <span className="rail-item-label">{folder.label}</span>
              {count > 0 && (
                <span className={`rail-badge ${hasUnmuted ? '' : 'muted'}`}>
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="rail-bottom">
        {!DEMO_ONLY && (
          <button
            type="button"
            className={`rail-item ${session ? 'active' : ''}`}
            onClick={() => setLoginModalOpen(true)}
            title={session ? `Signed in: ${session.userId}` : 'Sign in to a Matrix homeserver'}
            aria-label={session ? 'View Matrix session' : 'Sign in to Matrix'}
          >
            <Server size={19} />
            <span className="rail-item-label">{session ? 'Matrix' : 'Sign In'}</span>
          </button>
        )}

        <button
          type="button"
          className="rail-item"
          onClick={() => setAppearanceOpen(true)}
          title={`Themes & Fonts (current: ${themeMeta.name})`}
          aria-label="Open themes and fonts settings"
        >
          <Palette size={20} />
          <span className="rail-item-label">{themeMeta.shortName}</span>
        </button>
      </div>
    </aside>
  );
}
