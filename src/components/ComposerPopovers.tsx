import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  ContactRound,
  Loader2,
  MapPin,
  Navigation,
  Plus,
  Radio,
  Trash2,
  X,
} from 'lucide-react';
import { getDevicePosition, locationFailureText } from '../services/deviceLocation';
import { useChatStore } from '../store/useChatStore';
import type { MatrixRoom, UserId } from '../types/matrix';
import { parseGeoUri } from '../utils/location';
import { LocationCard } from './LocationCard';

export type ComposerPopoverKind = 'location' | 'poll' | 'contact' | 'checklist';

interface ComposerPopoversProps {
  kind: ComposerPopoverKind;
  room: MatrixRoom;
  onClose: () => void;
}

export function ComposerPopovers({ kind, room, onClose }: ComposerPopoversProps) {
  const currentUserId = useChatStore((s) => s.currentUserId);
  const users = useChatStore((s) => s.users);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const startLiveLocation = useChatStore((s) => s.startLiveLocation);
  const createPoll = useChatStore((s) => s.createPoll);
  const showToast = useChatStore((s) => s.showToast);

  // Location state
  const [locMode, setLocMode] = useState<'static' | 'live'>('static');
  const [locDurationMs, setLocDurationMs] = useState<number>(15 * 60_000);
  const [locCoordsInput, setLocCoordsInput] = useState('');
  const [locLabel, setLocLabel] = useState('');
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const locateAttempt = useRef(0);

  // Poll state
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [pollKind, setPollKind] = useState<'disclosed' | 'undisclosed'>('disclosed');
  const [pollMulti, setPollMulti] = useState(false);

  // Contact state
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactMatrixId, setContactMatrixId] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactOrg, setContactOrg] = useState('');

  // Checklist state
  const [checklistTitle, setChecklistTitle] = useState('');
  const [checklistItemsRaw, setChecklistItemsRaw] = useState('');

  const parsedLocationPreview = useMemo(() => {
    const trimmed = locCoordsInput.trim();
    if (!trimmed) return null;
    if (trimmed.toLowerCase().startsWith('geo:')) {
      return parseGeoUri(trimmed, locLabel);
    }
    const m = /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/.exec(trimmed);
    if (!m) return null;
    return parseGeoUri(`geo:${m[1]},${m[2]}`, locLabel);
  }, [locCoordsInput, locLabel]);

  const quickPickContacts = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ userId: UserId; displayName: string; isBridged: boolean }> = [];
    for (const id of room.memberIds) {
      if (id === currentUserId || seen.has(id)) continue;
      const u = users[id];
      if (!u) continue;
      seen.add(id);
      list.push({ userId: id, displayName: u.displayName, isBridged: Boolean(u.bridged) });
    }
    for (const u of Object.values(users)) {
      if (u.userId === currentUserId || seen.has(u.userId)) continue;
      seen.add(u.userId);
      list.push({ userId: u.userId, displayName: u.displayName, isBridged: Boolean(u.bridged) });
      if (list.length >= 12) break;
    }
    return list;
  }, [room.memberIds, users, currentUserId]);

  const locate = async (keepTyped: boolean) => {
    const attempt = ++locateAttempt.current;
    setLocating(true);
    setLocError(null);
    try {
      const { lat, lon, accuracy } = await getDevicePosition();
      if (attempt !== locateAttempt.current) return;
      const uncertainty = accuracy === undefined ? '' : `;u=${Math.round(accuracy)}`;
      const found = `geo:${lat.toFixed(6)},${lon.toFixed(6)}${uncertainty}`;
      setLocCoordsInput((current) => (keepTyped && current.trim() ? current : found));
    } catch (err) {
      if (attempt !== locateAttempt.current) return;
      // With a place on the map already, there is no room for the reason there
      if (parsedLocationPreview) showToast(locationFailureText(err));
      else setLocError(locationFailureText(err));
    } finally {
      if (attempt === locateAttempt.current) setLocating(false);
    }
  };

  // Sharing a location mostly means one's own: look for it right away, as Telegram does. Coordinates
  // typed in the meantime win
  const locateOnOpen = useEffectEvent(() => void locate(true));
  useEffect(() => {
    if (kind !== 'location') return;
    locateOnOpen();
    const attempts = locateAttempt;
    // What is still being looked for when the dialog closes is not wanted any more
    return () => {
      attempts.current++;
    };
  }, [kind]);

  const handleSendLocation = async () => {
    if (!parsedLocationPreview) return;
    if (locMode === 'live') {
      await startLiveLocation({
        durationMs: locDurationMs,
        description: parsedLocationPreview.description,
        lat: parsedLocationPreview.lat,
        lon: parsedLocationPreview.lon,
        uncertaintyMeters: parsedLocationPreview.uncertaintyMeters,
      });
    } else {
      await sendMessage({
        msgtype: 'm.location',
        body: parsedLocationPreview.description || `Location ${parsedLocationPreview.geoUri}`,
        location: parsedLocationPreview,
      });
    }
    onClose();
  };

  const handleCreatePoll = async () => {
    const q = pollQuestion.trim();
    const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!q || cleanOpts.length < 2) return;
    await createPoll({
      question: q,
      answers: cleanOpts,
      kind: pollKind,
      maxSelections: pollMulti ? cleanOpts.length : 1,
    });
    onClose();
  };

  const handleSendContact = async () => {
    const displayName = contactName.trim();
    if (!displayName) return;
    const phone = contactPhone.trim() || undefined;
    const email = contactEmail.trim() || undefined;
    const org = contactOrg.trim() || undefined;
    const rawMx = contactMatrixId.trim();
    const userId =
      rawMx && /^@[^:\s]+:[^\s]+$/.test(rawMx) ? (rawMx as UserId) : undefined;
    const knownUser = userId ? users[userId] : undefined;

    const summaryParts = [displayName, phone, userId, email].filter(Boolean);
    await sendMessage({
      msgtype: 'org.neogram.contact',
      body: `Contact: ${summaryParts.join(' · ')}`,
      contact: {
        displayName,
        phone,
        email,
        userId,
        organization: org,
        avatarMxcUrl: knownUser?.avatarMxcUrl,
      },
    });
    onClose();
  };

  const handleCreateChecklist = async () => {
    const items = checklistItemsRaw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, i) => ({ id: `ci_${Date.now()}_${i}`, text: line, checked: false }));

    if (!checklistTitle.trim() || items.length === 0) return;

    await sendMessage({
      msgtype: 'org.neogram.checklist',
      body: checklistTitle.trim(),
      checklist: {
        title: checklistTitle.trim(),
        items,
      },
    });
    onClose();
  };

  if (kind === 'location') {
    return (
      <div className="popover-card composer-dialog" style={{ width: 326, padding: 14 }} role="dialog" aria-label="Share location">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontWeight: 700, fontSize: 14.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <MapPin size={16} color="var(--accent)" /> Share Location
          </span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={onClose}
            aria-label="Close location picker"
          >
            <X size={16} />
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <button
              type="button"
              className={`pill-action-btn ${locMode === 'static' ? 'primary' : ''}`}
              style={{ justifyContent: 'center', padding: '6px 10px', fontSize: 12.5 }}
              onClick={() => setLocMode('static')}
            >
              <MapPin size={13} /> Static Pin
            </button>
            <button
              type="button"
              className={`pill-action-btn ${locMode === 'live' ? 'primary' : ''}`}
              style={{ justifyContent: 'center', padding: '6px 10px', fontSize: 12.5 }}
              onClick={() => setLocMode('live')}
            >
              <Radio size={13} /> Live Location
            </button>
          </div>

          {locMode === 'live' && (
            <div style={{ display: 'flex', gap: 6 }}>
              {[
                { label: '15 min', ms: 15 * 60_000 },
                { label: '1 hour', ms: 60 * 60_000 },
                { label: '8 hours', ms: 8 * 60 * 60_000 },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className={`server-preset-chip ${locDurationMs === opt.ms ? 'active' : ''}`}
                  style={{ flex: 1, textAlign: 'center' }}
                  onClick={() => setLocDurationMs(opt.ms)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {!parsedLocationPreview && (
            <div className="location-search-box" role="status">
              {locating ? (
                <>
                  <Loader2 size={20} className="spin" />
                  Finding your location…
                </>
              ) : (
                <>
                  {locError ?? 'Use your location, or enter coordinates below'}
                  <button type="button" className="pill-action-btn" onClick={() => void locate(false)}>
                    <Navigation size={13} /> {locError ? 'Try Again' : 'Use My Location'}
                  </button>
                </>
              )}
            </div>
          )}
          {parsedLocationPreview && (
            <LocationCard
              location={
                locMode === 'live'
                  ? {
                      ...parsedLocationPreview,
                      isLive: true,
                      expiresAt: Date.now() + locDurationMs,
                    }
                  : parsedLocationPreview
              }
              compact
              interactive={false}
            />
          )}
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              id="share-location-coords"
              name="share-location-coords"
              className="modal-input"
              style={{ height: 34, fontSize: 13 }}
              placeholder="lat, lon or geo:lat,lon"
              value={locCoordsInput}
              onChange={(e) => setLocCoordsInput(e.target.value)}
            />
            <button
              type="button"
              className="pill-action-btn"
              style={{ padding: '0 10px', height: 34, borderRadius: 10, flexShrink: 0 }}
              onClick={() => void locate(false)}
              disabled={locating}
              title="Use my current GPS location"
              aria-label="Use my current GPS location"
            >
              {locating ? <Loader2 size={14} className="spin" /> : <Navigation size={14} />}
            </button>
          </div>
          <input
            id="share-location-label"
            name="share-location-label"
            className="modal-input"
            style={{ height: 34, fontSize: 13 }}
            placeholder="Label (optional, e.g. Walk Home)"
            value={locLabel}
            onChange={(e) => setLocLabel(e.target.value)}
          />
          <button
            type="button"
            className="pill-action-btn primary"
            style={{ justifyContent: 'center' }}
            disabled={!parsedLocationPreview}
            onClick={() => void handleSendLocation()}
          >
            {locMode === 'live' ? 'Start Live Location' : 'Send Location Pin'}
          </button>
        </div>
      </div>
    );
  }

  if (kind === 'poll') {
    return (
      <div className="popover-card composer-dialog" style={{ width: 340, padding: 14 }} role="dialog" aria-label="Create Poll">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontWeight: 700, fontSize: 14.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <BarChart3 size={16} color="var(--accent)" /> Create Poll
          </span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={onClose}
            aria-label="Close poll creator"
          >
            <X size={16} />
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            className="modal-input"
            style={{ height: 36 }}
            placeholder="Ask a question…"
            value={pollQuestion}
            onChange={(e) => setPollQuestion(e.target.value)}
            autoFocus
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 170, overflowY: 'auto' }}>
            {pollOptions.map((opt, idx) => (
              <div key={idx} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  className="modal-input"
                  style={{ height: 34, fontSize: 13 }}
                  placeholder={`Option ${idx + 1}`}
                  value={opt}
                  onChange={(e) =>
                    setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                  }
                />
                {pollOptions.length > 2 && (
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 28, height: 28, flexShrink: 0 }}
                    onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`Remove option ${idx + 1}`}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>

          {pollOptions.length < 10 && (
            <button
              type="button"
              className="sticker-section-link"
              style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 4 }}
              onClick={() => setPollOptions((prev) => [...prev, ''])}
            >
              <Plus size={13} /> Add option
            </button>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 2 }}>
            <button
              type="button"
              className={`pill-action-btn ${pollKind === 'disclosed' ? 'primary' : ''}`}
              style={{ justifyContent: 'center', padding: '5px 8px', fontSize: 12 }}
              onClick={() => setPollKind('disclosed')}
            >
              Open Poll
            </button>
            <button
              type="button"
              className={`pill-action-btn ${pollKind === 'undisclosed' ? 'primary' : ''}`}
              style={{ justifyContent: 'center', padding: '5px 8px', fontSize: 12 }}
              onClick={() => setPollKind('undisclosed')}
            >
              Undisclosed
            </button>
          </div>

          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 12.5,
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            <input
              type="checkbox"
              checked={pollMulti}
              onChange={(e) => setPollMulti(e.target.checked)}
            />
            Allow multiple choices
          </label>

          <button
            type="button"
            className="pill-action-btn primary"
            style={{ justifyContent: 'center' }}
            disabled={
              !pollQuestion.trim() ||
              pollOptions.filter((o) => o.trim().length > 0).length < 2
            }
            onClick={() => void handleCreatePoll()}
          >
            Send Poll
          </button>
        </div>
      </div>
    );
  }

  if (kind === 'contact') {
    return (
      <div className="popover-card composer-dialog contact-composer-popover" role="dialog" aria-label="Share contact">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontWeight: 700, fontSize: 14.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <ContactRound size={16} color="var(--accent)" /> Share Contact
          </span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={onClose}
            aria-label="Close contact composer"
          >
            <X size={16} />
          </button>
        </div>

        {quickPickContacts.length > 0 && (
          <div className="contact-quick-picks">
            {quickPickContacts.slice(0, 6).map((c) => (
              <button
                key={c.userId}
                type="button"
                className="server-preset-chip"
                onClick={() => {
                  setContactName(c.displayName);
                  setContactMatrixId(c.userId);
                }}
                title={c.userId}
              >
                {c.displayName}
              </button>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            className="modal-input"
            style={{ height: 35, fontSize: 13 }}
            placeholder="Full name *"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            autoFocus
          />
          <input
            className="modal-input"
            style={{ height: 34, fontSize: 13 }}
            placeholder="Phone (e.g. +1 415 555 0199)"
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
          />
          <input
            className="modal-input"
            style={{ height: 34, fontSize: 13 }}
            placeholder="Matrix ID (e.g. @alex:matrix.org)"
            value={contactMatrixId}
            onChange={(e) => setContactMatrixId(e.target.value)}
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <input
              className="modal-input"
              style={{ height: 34, fontSize: 12.5 }}
              placeholder="Email (optional)"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
            />
            <input
              className="modal-input"
              style={{ height: 34, fontSize: 12.5 }}
              placeholder="Org (optional)"
              value={contactOrg}
              onChange={(e) => setContactOrg(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="pill-action-btn primary"
            style={{ justifyContent: 'center' }}
            disabled={!contactName.trim()}
            onClick={() => void handleSendContact()}
          >
            Send Contact Card
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="popover-card composer-dialog" style={{ width: 320, padding: 14 }} role="dialog">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <span style={{ fontWeight: 700, fontSize: 14.5 }}>New Checklist</span>
        <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <input
          className="modal-input"
          style={{ height: 36 }}
          placeholder="Checklist title"
          value={checklistTitle}
          onChange={(e) => setChecklistTitle(e.target.value)}
          autoFocus
        />
        <textarea
          className="contact-note-input"
          rows={4}
          placeholder={'One task per line\ne.g. Wire matrix-js-sdk\nVerify cross-signing'}
          value={checklistItemsRaw}
          onChange={(e) => setChecklistItemsRaw(e.target.value)}
        />
        <button
          type="button"
          className="pill-action-btn primary"
          style={{ justifyContent: 'center' }}
          disabled={!checklistTitle.trim() || !checklistItemsRaw.trim()}
          onClick={() => void handleCreateChecklist()}
        >
          Send Checklist
        </button>
      </div>
    </div>
  );
}
