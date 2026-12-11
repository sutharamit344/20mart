'use client';

import React, { useEffect, useId, useRef } from 'react';
import { cn } from '../lib/utils';
import { X } from 'lucide-react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Open overlays, newest last: only the top one reacts to Escape and traps Tab. */
const overlayStack: symbol[] = [];

/**
 * Shared overlay behaviour: locks page scroll, moves focus inside, keeps Tab inside,
 * closes on Escape (top overlay only) and returns focus to the opener on close.
 */
export function useOverlay(isOpen: boolean, panelRef: React.RefObject<HTMLDivElement | null>, onClose: () => void, dismissible: boolean) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const dismissRef = useRef(dismissible);
  dismissRef.current = dismissible;

  useEffect(() => {
    if (!isOpen) return;
    const id = Symbol('overlay');
    overlayStack.push(id);
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const visible = () =>
      Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter((el) => el.getClientRects().length > 0);
    // Respect a child's autoFocus; otherwise focus the first form field, then the first button, else the panel.
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel || panel.contains(document.activeElement)) return;
      const items = visible().filter((el) => !el.hasAttribute('data-overlay-close'));
      const first = items.find((el) => /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) ?? items.find((el) => el.tagName === 'BUTTON') ?? items[0] ?? panel;
      first.focus({ preventScroll: true });
    });

    const onKey = (e: KeyboardEvent) => {
      if (overlayStack[overlayStack.length - 1] !== id) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (dismissRef.current) closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = visible();
      const panel = panelRef.current;
      if (!items.length || !panel) { e.preventDefault(); panel?.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !panel.contains(active))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (active === last || !panel.contains(active))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKey);
      const at = overlayStack.indexOf(id);
      if (at >= 0) overlayStack.splice(at, 1);
      if (!overlayStack.length) document.body.style.overflow = prevOverflow === 'hidden' ? '' : prevOverflow;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [isOpen, panelRef]);
}

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl';
  className?: string;
  /** Pinned below the scrolling body (e.g. Cancel / Save) so actions are never scrolled away. */
  footer?: React.ReactNode;
  /** Set false while saving: Escape, the backdrop and the close button then do nothing. */
  dismissible?: boolean;
}

/** Bottom sheet below 640px, centered dialog above. The body scrolls; header and footer stay put. */
export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  maxWidth = 'md',
  className,
  footer,
  dismissible = true,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useOverlay(isOpen, panelRef, onClose, dismissible);

  if (!isOpen) return null;

  const maxW = {
    sm: 'sm:max-w-sm',
    md: 'sm:max-w-md',
    lg: 'sm:max-w-lg',
    xl: 'sm:max-w-xl',
    '2xl': 'sm:max-w-2xl',
    '3xl': 'sm:max-w-3xl',
  };
  const close = () => { if (dismissible) onClose(); };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm transition-opacity" aria-hidden="true" onClick={close} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={cn(
          'relative z-10 flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-surface shadow-2xl outline-none animate-in fade-in duration-150 sm:max-h-[88dvh] sm:rounded-2xl sm:zoom-in-95',
          maxW[maxWidth],
          className
        )}
      >
        <div className="shrink-0 border-b border-line-subtle px-4 sm:px-5">
          <span aria-hidden="true" className="mx-auto mt-2 block h-1 w-10 rounded-full bg-line-strong sm:hidden" />
          <div className="flex items-center justify-between gap-3 py-2.5">
            {title && <h3 id={titleId} className="min-w-0 break-words text-base font-bold text-ink">{title}</h3>}
            <button
              type="button"
              onClick={close}
              disabled={!dismissible}
              aria-label="Close"
              data-overlay-close
              className="-mr-1.5 ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-400 transition-colors hover:bg-surface-muted hover:text-ink-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50 disabled:opacity-50"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-3 sm:px-5', footer ? 'pb-4' : 'pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-5')}>
          {children}
        </div>
        {footer && (
          <div className="shrink-0 border-t border-line-subtle bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

export interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  position?: 'bottom' | 'right';
  className?: string;
}

export const Drawer: React.FC<DrawerProps> = ({
  isOpen,
  onClose,
  title,
  children,
  position = 'bottom',
  className,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useOverlay(isOpen, panelRef, onClose, true);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[60]">
      <div className="fixed inset-0 bg-ink/40 animate-fade-in" aria-hidden="true" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={cn(
          'fixed z-50 flex flex-col bg-surface shadow-pop outline-none animate-pop-in',
          position === 'bottom'
            ? 'inset-x-0 bottom-0 max-h-[85dvh] rounded-t-2xl pb-[env(safe-area-inset-bottom)]'
            : 'inset-y-0 right-0 w-full max-w-md',
          className
        )}
      >
        {position === 'bottom' && (
          <div className="flex justify-center pt-2" aria-hidden="true">
            <div className="h-1 w-10 rounded-full bg-line-strong" />
          </div>
        )}
        <div className="flex items-center justify-between gap-3 border-b border-line-subtle px-4 py-2.5 sm:px-5">
          <h3 id={titleId} className="min-w-0 break-words text-base font-semibold text-ink">{title || ''}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            data-overlay-close
            className="-mr-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-400 hover:bg-surface-muted hover:text-ink-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">{children}</div>
      </div>
    </div>
  );
};
