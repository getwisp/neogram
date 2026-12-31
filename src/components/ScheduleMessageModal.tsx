import { useMemo, useState } from 'react';
import { Clock, SendHorizontal, Trash2, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import type { RoomId } from '../types/matrix';

/** A date at a given hour, `dayOffset` days from today */
function atHour(dayOffset: number, hour: number): Date {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  date.setHours(hour, 0, 0, 0);
  return date;
}

/** The times Telegram offers, short of picking one: soon, tonight, tomorrow morning */
function presets(): { label: string; at: Date }[] {
  const now = new Date();
  const tonight = atHour(0, 20);
  return [
    { label: 'In an hour', at: new Date(now.getTime() + 60 * 60_000) },
    {
      label: tonight > now ? 'Tonight at 20:00' : 'Tomorrow at 20:00',
      at: tonight > now ? tonight : atHour(1, 20),
    },
    { label: 'Tomorrow at 9:00', at: atHour(1, 9) },
  ];
}

/** "Today at 20:00", "Tomorrow at 9:00", "3 Jan at 8:15", in the phone's own language */
function whenLabel(at: number): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return `Today at ${time}`;
  const tomorrow = atHour(1, 0);
  if (date.toDateString() === tomorrow.toDateString()) return `Tomorrow at ${time}`;
  return `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} at ${time}`;
}

/** What goes into the date field of the picker, in the shape it expects */
function fieldValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * "Send later" for the composer: picks the time a message that is typed but not sent should go out at,
 * and shows what is already waiting in this chat, to take it back (src/services/scheduledMessages.ts).
 */
export function ScheduleMessageModal({
  roomId,
  canSchedule,
  onSchedule,
  onClose,
}: {
  roomId: RoomId;
  /** Whether there is text to schedule; without it only what is already waiting can be managed */
  canSchedule: boolean;
  onSchedule: (sendAt: number) => void;
  onClose: () => void;
}) {
  const scheduled = useChatStore((s) => s.scheduledMessages);
  const cancelScheduledMessage = useChatStore((s) => s.cancelScheduledMessage);
  const [custom, setCustom] = useState(() => fieldValue(new Date(Date.now() + 60 * 60_000)));

  const options = useMemo(presets, []);
  const waiting = useMemo(
    () => scheduled.filter((message) => message.roomId === roomId).sort((a, b) => a.sendAt - b.sendAt),
    [scheduled, roomId],
  );

  const customAt = new Date(custom);
  const customValid = !Number.isNaN(customAt.getTime()) && customAt.getTime() > Date.now();

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal-card"
        style={{ maxWidth: 380 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Clock size={18} color="var(--accent)" />
            <span id="schedule-title">Send later</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close send later">
            <X size={18} />
          </button>
        </div>

        {waiting.length > 0 && (
          <div style={{ padding: '4px 0 10px' }}>
            <div className="schedule-section-label">Waiting in this chat</div>
            {waiting.map((message) => (
              <div key={message.id} className="schedule-row">
                <div className="schedule-row-text">
                  <span className="schedule-row-time">{whenLabel(message.sendAt)}</span>
                  <span className="schedule-row-preview">{message.preview}</span>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 32, height: 32 }}
                  onClick={() => cancelScheduledMessage(message.id)}
                  aria-label={`Cancel the message for ${whenLabel(message.sendAt)}`}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="schedule-section-label">
          {canSchedule ? 'Send the message later' : 'Write a message first, then pick a time'}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '6px 0 10px' }}>
          {options.map((option) => (
            <button
              key={option.label}
              type="button"
              className="schedule-option"
              disabled={!canSchedule}
              onClick={() => onSchedule(option.at.getTime())}
            >
              <span>{option.label}</span>
              <span className="schedule-option-when">{whenLabel(option.at.getTime())}</span>
            </button>
          ))}
        </div>

        <div className="modal-field">
          <label htmlFor="schedule-custom">Or pick a time</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              id="schedule-custom"
              type="datetime-local"
              className="modal-input"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
            />
            <button
              type="button"
              className="pill-action-btn primary"
              disabled={!canSchedule || !customValid}
              onClick={() => onSchedule(customAt.getTime())}
            >
              <SendHorizontal size={15} />
              Later
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
