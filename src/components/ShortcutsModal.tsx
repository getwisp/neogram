import { X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';

const SHORTCUTS = [
  { keys: 'Enter', desc: 'Send message' },
  { keys: 'Shift + Enter', desc: 'Insert new line' },
  { keys: '↑ (empty input)', desc: 'Edit your last sent message' },
  { keys: '↑ / Tab → ← → Enter', desc: 'Pick & send a suggested emoji sticker' },
  { keys: 'Double-click message', desc: 'Quick reply to message' },
  { keys: 'Right-click message / chat', desc: 'Context menu & quick reactions' },
  { keys: '⌘ / Ctrl + K', desc: 'Global search (chats, messages, files, directory)' },
  { keys: '⌘ / Ctrl + F', desc: 'Search inside active conversation' },
  { keys: 'Enter / Shift + Enter (in search)', desc: 'Jump to older / newer match' },
  { keys: 'Esc', desc: 'Cancel reply, edit, selection, or close overlays' },
];

export function ShortcutsModal() {
  const open = useChatStore((s) => s.shortcutsOpen);
  const setOpen = useChatStore((s) => s.setShortcutsOpen);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)} role="dialog" aria-modal="true">
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>Keyboard Shortcuts</span>
          <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">
            <X size={19} />
          </button>
        </div>
        <div className="modal-body" style={{ gap: 10 }}>
          {SHORTCUTS.map((s) => (
            <div
              key={s.keys}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                fontSize: 14,
              }}
            >
              <span style={{ color: 'var(--text-secondary)' }}>{s.desc}</span>
              <kbd
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12,
                  padding: '3px 8px',
                  borderRadius: 6,
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border)',
                  whiteSpace: 'nowrap',
                }}
              >
                {s.keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
