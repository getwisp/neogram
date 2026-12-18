import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type TouchEvent,
} from 'react';
import { haptic } from '../services/haptics';

export interface SwipeAction {
  key: string;
  label: string;
  icon: ReactNode;
  /** The button's colour: a CSS colour or variable */
  color: string;
  run: () => void;
  /** The action takes the chat out of this list (archiving): the row folds away before it runs */
  removesRow?: boolean;
}

interface SwipeableRowProps {
  /** Revealed on the left by swiping right; the first one runs on a full swipe */
  leading: SwipeAction[];
  /** Revealed on the right by swiping left; the first one runs on a full swipe */
  trailing: SwipeAction[];
  /** Off where there is no touch screen: a mouse has the right-click menu */
  enabled: boolean;
  children: ReactNode;
}

const ACTION_WIDTH = 74;
/** A finger has to move this far sideways before the row follows it */
const START_PX = 10;
/** Released past this, the row stays open with its buttons showing */
const OPEN_PX = 44;
/** Released past this share of the row's width, the first action runs at once */
const FULL_SWIPE_SHARE = 0.55;

/** How long a row takes to fold away, in global.css as well */
const COLLAPSE_MS = 220;

/** Only one row is open at a time: opening or touching another closes it */
let closeOpenRow: (() => void) | null = null;

/**
 * A chat list row with actions behind it, as in Telegram and the iOS and Android message apps:
 * swiping it sideways reveals buttons, releasing it far enough runs the first one directly. The
 * same actions stay in the long-press menu.
 */
export function SwipeableRow({ leading, trailing, enabled, children }: SwipeableRowProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const gesture = useRef<{ x: number; y: number; base: number; axis: 'x' | 'y' | null } | null>(null);
  const suppressClick = useRef(false);
  /** Past the full-swipe point: letting go now runs the first action. Felt and shown as it changes */
  const [armed, setArmed] = useState(false);
  const [collapsing, setCollapsing] = useState(false);

  const close = useCallback(() => setOffset(0), []);
  useEffect(
    () => () => {
      if (closeOpenRow === close) closeOpenRow = null;
    },
    [close]
  );

  if (!enabled) return <>{children}</>;

  const rowWidth = () => rootRef.current?.offsetWidth || 360;
  const clamp = (value: number) => {
    const max = leading.length ? rowWidth() : 0;
    const min = trailing.length ? -rowWidth() : 0;
    return Math.max(min, Math.min(max, value));
  };

  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) return;
    if (closeOpenRow && closeOpenRow !== close) {
      closeOpenRow();
      closeOpenRow = null;
    }
    gesture.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, base: offset, axis: null };
  };

  const onTouchMove = (e: TouchEvent) => {
    const g = gesture.current;
    const touch = e.touches[0];
    if (!g || !touch) return;
    const dx = touch.clientX - g.x;
    const dy = touch.clientY - g.y;
    if (g.axis === null) {
      if (Math.abs(dx) > START_PX && Math.abs(dx) > Math.abs(dy)) {
        g.axis = 'x';
        setDragging(true);
      } else if (Math.abs(dy) > START_PX) {
        g.axis = 'y';
      }
    }
    if (g.axis === 'x') {
      const next = clamp(g.base + dx);
      setOffset(next);
      const full = rowWidth() * FULL_SWIPE_SHARE;
      const nowArmed = (next >= full && !!leading[0]) || (next <= -full && !!trailing[0]);
      if (nowArmed !== armed) {
        setArmed(nowArmed);
        haptic('tick');
      }
    }
  };

  const run = (action: SwipeAction) => {
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!action.removesRow || reduceMotion) {
      action.run();
      return;
    }
    setCollapsing(true);
    window.setTimeout(() => {
      action.run();
      // The row is usually gone by now; if the chat stays in the list, it comes back
      setCollapsing(false);
    }, COLLAPSE_MS);
  };

  const onTouchEnd = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g || g.axis !== 'x') return;
    setDragging(false);
    setArmed(false);
    // The lift-off of a swipe is not a tap on the row
    suppressClick.current = true;
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 350);

    const full = rowWidth() * FULL_SWIPE_SHARE;
    if (offset >= full && leading[0]) {
      setOffset(0);
      run(leading[0]);
    } else if (offset <= -full && trailing[0]) {
      setOffset(0);
      run(trailing[0]);
    } else if (offset > OPEN_PX && leading.length) {
      setOffset(leading.length * ACTION_WIDTH);
      closeOpenRow = close;
    } else if (offset < -OPEN_PX && trailing.length) {
      setOffset(-trailing.length * ACTION_WIDTH);
      closeOpenRow = close;
    } else {
      setOffset(0);
    }
  };

  const onClickCapture = (e: MouseEvent) => {
    // A tap on an open row closes it instead of opening the chat
    if (suppressClick.current || (offset !== 0 && !(e.target as HTMLElement).closest('.swipe-action'))) {
      e.preventDefault();
      e.stopPropagation();
      if (!suppressClick.current) close();
    }
  };

  const runAndClose = (action: SwipeAction) => {
    setOffset(0);
    closeOpenRow = null;
    run(action);
  };

  const renderActions = (actions: SwipeAction[], side: 'leading' | 'trailing') => (
    <div className={`swipe-actions ${side}${armed ? ' armed' : ''}`} style={{ width: Math.abs(offset) }} aria-hidden={offset === 0}>
      {actions.map((action) => (
        <button
          key={action.key}
          type="button"
          className="swipe-action"
          style={{ background: action.color }}
          tabIndex={offset === 0 ? -1 : 0}
          onClick={() => runAndClose(action)}
        >
          {action.icon}
          <span>{action.label}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div
      ref={rootRef}
      className={`swipe-row${dragging ? ' dragging' : ''}${collapsing ? ' collapsing' : ''}`}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
      onClickCapture={onClickCapture}
    >
      {offset > 0 && renderActions(leading, 'leading')}
      {offset < 0 && renderActions(trailing, 'trailing')}
      <div className="swipe-row-content" style={{ transform: offset ? `translateX(${offset}px)` : undefined }}>
        {children}
      </div>
    </div>
  );
}
