'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function AccountFormDialog({ title, children, onDismiss, saving = false, footer }: {
  title: string;
  children: ReactNode;
  onDismiss: () => void;
  saving?: boolean;
  /** Pinned under the scrolling body so the main actions stay visible on small screens. */
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Capture the opener before showModal() moves focus into the dialog.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      if (dialog.open) dialog.close();
      document.body.style.overflow = prevOverflow;
      // Return focus to the button that opened the form.
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  const dismiss = () => { if (!saving) onDismiss(); };
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      className="account-form-dialog fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none overflow-hidden rounded-t-2xl border-0 bg-surface p-0 text-ink shadow-pop backdrop:bg-black/50 sm:bottom-auto sm:left-1/2 sm:right-auto sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:w-[calc(100%-2rem)] sm:max-w-2xl sm:rounded-2xl"
    >
      <div className="flex max-h-[90vh] max-h-[90dvh] flex-col overflow-hidden">
        <div className="shrink-0 border-b border-line-subtle">
          <span aria-hidden="true" className="mx-auto mt-2 block h-1 w-10 rounded-full bg-line-strong sm:hidden" />
          <div className="flex items-center justify-between gap-3 px-4 py-2 sm:px-6">
            <h2 id={titleId} className="min-w-0 break-words text-base font-bold text-ink">{title}</h2>
            <button
              type="button" aria-label="Close" autoFocus disabled={saving} onClick={dismiss}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-600 hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-orange disabled:opacity-50"
            ><X className="h-5 w-5" aria-hidden /></button>
          </div>
        </div>
        <div className={'min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 sm:px-6 ' + (footer ? 'pb-4' : 'pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6')}>{children}</div>
        {footer && <div className="shrink-0 border-t border-line-subtle bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-4">{footer}</div>}
      </div>
    </dialog>
  );
}
