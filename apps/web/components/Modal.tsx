'use client';
import { ReactNode, RefObject, useEffect, useRef, useState } from 'react';
import { MASK, useAmountsHidden, veil } from '@/lib/amounts';
import { AmountsButton, ShowFirst } from './Amounts';
import { Icon } from './Icon';

// useEscape: the Escape key closes.
function useEscape(onClose: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
}

// useFocusFirst: put the cursor in the popup.
function useFocusFirst(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    // Remember where it was.
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current?.querySelector<HTMLElement>(
      'input, select, textarea, button:not([data-close]):not([data-amounts])',
    );
    // Focus the first field.
    el?.focus();
    // Give it back on close.
    return () => prev?.focus?.();
  }, [ref]);
}

/** A popup covers the top bar, so one that contains hidden amounts gets its own button to show them. */
function useVeiled(ref: RefObject<HTMLElement | null>) {
  useAmountsHidden();
  // Whether hidden amounts were seen.
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    // Look for the dots after each draw.
    if (ref.current?.textContent?.includes(MASK)) setSeen(true);
  });
  return seen;
}

// Modal: a centred popup.
export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEscape(onClose);
  useFocusFirst(ref);
  const veiled = useVeiled(ref);
  return (
    // A click outside closes it.
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={`dialog${wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={ref}
      >
        {/* Title, eye and close. */}
        <div className="dialog-head">
          <h2>{title}</h2>
          {veiled && <AmountsButton />}
          <button className="icon-btn" onClick={onClose} aria-label="Close" data-close>
            <Icon name="x" />
          </button>
        </div>
        {/* Content and buttons. */}
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>
  );
}

// Drawer: a panel from the side.
export function Drawer({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEscape(onClose);
  useFocusFirst(ref);
  const veiled = useVeiled(ref);
  return (
    <>
      {/* A click outside closes it. */}
      <div className="drawer-scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        {/* Title, eye and close. */}
        <div className="dialog-head">
          <h2>{title}</h2>
          {veiled && <AmountsButton />}
          <button className="icon-btn" onClick={onClose} aria-label="Close" data-close>
            <Icon name="x" />
          </button>
        </div>
        {/* Content and buttons. */}
        <div className="dialog-body" style={{ flex: 1 }}>
          {children}
        </div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </aside>
    </>
  );
}

/** Confirmation dialog for destructive or irreversible actions. */
export function Confirm({
  title,
  body,
  confirmLabel = 'Confirm',
  destructive,
  busy,
  needsAmounts,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  needsAmounts?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  // Whether amounts are hidden.
  const hidden = useAmountsHidden();
  // Message with amounts masked.
  const text = veil(body);
  // Never confirm an amount you cannot see.
  const blind = hidden && (needsAmounts || (typeof text === 'string' && text.includes(MASK)));
  // Popup with Cancel and Confirm.
  return (
    <Modal
      title={veil(title)}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          {/* Red for destructive actions. */}
          <button
            className={`btn ${destructive ? 'danger' : 'primary'}`}
            onClick={onConfirm}
            disabled={busy || blind}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        {/* Ask to show amounts first. */}
        {blind && <ShowFirst />}
        {typeof text === 'string' ? <p>{text}</p> : text}
        {children}
      </div>
    </Modal>
  );
}
