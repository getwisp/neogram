import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowUpCircle, Loader2, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { Avatar } from './Avatar';

/**
 * Moves a room to a newer room version (`POST /rooms/{roomId}/upgrade`). The server copies the
 * room's settings into a new room and tombstones this one; people are not moved by the server,
 * so they can be invited here (the same step Element offers).
 */
export function UpgradeRoomModal() {
  const roomId = useChatStore((s) => s.upgradeTargetId);
  const setUpgradeTargetId = useChatStore((s) => s.setUpgradeTargetId);
  const rooms = useChatStore((s) => s.rooms);
  const currentUserId = useChatStore((s) => s.currentUserId);
  const adapterMode = useChatStore((s) => s.adapterMode);
  const roomVersions = useChatStore((s) => s.roomVersions);
  const loadRoomVersions = useChatStore((s) => s.loadRoomVersions);
  const upgradeRoom = useChatStore((s) => s.upgradeRoom);
  const inviteUser = useChatStore((s) => s.inviteUser);
  const showToast = useChatStore((s) => s.showToast);

  const [targetVersion, setTargetVersion] = useState('');
  const [inviteMembers, setInviteMembers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);

  const room = roomId ? rooms.find((r) => r.roomId === roomId) : undefined;
  const currentVersion = room?.roomVersion ?? '';

  useEffect(() => {
    if (!roomId) return;
    setTargetVersion('');
    setInviteMembers(true);
    setProgress(null);
    void loadRoomVersions();
  }, [roomId, loadRoomVersions]);

  // Prefer versions newer than the current one; a downgrade stays possible when none are listed
  const candidates = useMemo(() => {
    const list = roomVersions?.available ?? [];
    const currentNum = Number(currentVersion);
    const newer = Number.isFinite(currentNum) && currentVersion !== ''
      ? list.filter((v) => {
          const vn = Number(v.version);
          return v.version !== currentVersion && Number.isFinite(vn) && vn > currentNum;
        })
      : [];
    return newer.length > 0 ? newer : list.filter((v) => v.version !== currentVersion);
  }, [roomVersions, currentVersion]);

  useEffect(() => {
    if (candidates.length === 0) return;
    if (candidates.some((v) => v.version === targetVersion)) return;
    setTargetVersion((candidates.find((v) => v.stable) ?? candidates[0]).version);
  }, [candidates, targetVersion]);

  useEffect(() => {
    if (!roomId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        setUpgradeTargetId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [roomId, busy, setUpgradeTargetId]);

  if (!roomId || !room) return null;

  const memberIds = room.memberIds.filter((id) => id !== currentUserId);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !targetVersion.trim()) return;
    setBusy(true);
    setProgress('Creating upgraded room…');
    try {
      const newVersion = targetVersion.trim();
      const replacementRoomId = await upgradeRoom(room.roomId, newVersion);
      if (!replacementRoomId) return;
      if (inviteMembers && adapterMode === 'live' && memberIds.length > 0) {
        // One failed invite must not stop the rest
        let invited = 0;
        for (const [index, member] of memberIds.entries()) {
          setProgress(`Inviting members (${index + 1}/${memberIds.length})…`);
          try {
            await inviteUser(replacementRoomId, member);
            invited += 1;
          } catch {
            // Reported through the summary toast below
          }
        }
        showToast(`Invited ${invited} of ${memberIds.length} members to the new room`);
      }
      setUpgradeTargetId(null);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const close = () => {
    if (!busy) setUpgradeTargetId(null);
  };

  return (
    <div
      className="modal-backdrop"
      onClick={close}
      role="dialog"
      aria-modal="true"
      aria-label="Upgrade room"
    >
      <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="modal-header">
          <span>Upgrade Room</span>
          <button type="button" className="icon-btn" disabled={busy} onClick={close} aria-label="Close">
            <X size={19} />
          </button>
        </div>

        <div className="modal-body">
          <div className="knock-target">
            <Avatar
              name={room.name}
              colorIndex={room.avatarColor}
              size={46}
              kind={room.roomKind}
              avatarMxcUrl={room.avatarMxcUrl}
            />
            <div className="knock-target-body">
              <div className="knock-target-name">{room.name}</div>
              <div className="knock-target-sub">
                {currentVersion ? `Currently on room version ${currentVersion}` : 'Current room version unknown'}
              </div>
            </div>
          </div>

          {candidates.length > 0 ? (
            <div className="modal-field">
              <label htmlFor="upgrade-target-version">New room version</label>
              <select
                id="upgrade-target-version"
                className="modal-input"
                value={targetVersion}
                onChange={(e) => setTargetVersion(e.target.value)}
                disabled={busy}
              >
                {candidates.map((v) => (
                  <option key={v.version} value={v.version}>
                    {v.version}
                    {v.stable ? ' · stable' : ' · unstable'}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="modal-field">
              <label htmlFor="upgrade-target-version">New room version</label>
              <input
                id="upgrade-target-version"
                className="modal-input"
                placeholder="e.g. 11"
                value={targetVersion}
                onChange={(e) => setTargetVersion(e.target.value.replace(/[^0-9a-z.]/gi, ''))}
                disabled={busy}
              />
            </div>
          )}

          <div className="upgrade-warning">
            <ArrowUpCircle size={16} />
            <span>
              Upgrading creates a new room with this room's name, topic and settings. The chat
              history stays here; this room becomes read-only and shows everyone the way to the new
              one.
            </span>
          </div>

          {adapterMode === 'live' && (
            <label className="upgrade-invite-toggle">
              <input
                type="checkbox"
                checked={inviteMembers}
                onChange={(e) => setInviteMembers(e.target.checked)}
                disabled={busy}
              />
              <span>
                {memberIds.length > 0
                  ? `Invite all ${memberIds.length} members to the new room`
                  : 'Invite members to the new room'}
              </span>
            </label>
          )}

          {progress && (
            <div className="space-preview-status">
              <Loader2 size={14} className="spin" />
              <span>{progress}</span>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="pill-action-btn" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            type="submit"
            className="pill-action-btn primary"
            disabled={busy || targetVersion.trim().length === 0}
          >
            {busy && <Loader2 size={14} className="spin" />}
            Upgrade{targetVersion ? ` to v${targetVersion}` : ''}
          </button>
        </div>
      </form>
    </div>
  );
}
