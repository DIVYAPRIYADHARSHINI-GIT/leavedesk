// Modal and Drawer, both built on the native <dialog> element: the browser provides the focus trap,
// Escape to close, an inert background and the top layer. On close, focus returns to whatever
// opened it.

import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { cx } from '../../lib/cx';
import { Button } from './Button';

interface BaseDialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Prevent closing (Escape/backdrop) while something is saving. */
  dismissible?: boolean;
  /** Element to focus on open; defaults to the first focusable field, then the close button. */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  className?: string;
  /** For e2e tests and analytics. */
  testId?: string;
}

/**
 * Opens the native dialog while `open` is true. A layout effect is used on purpose: its cleanup runs
 * before React detaches the <dialog> (also when the whole component unmounts), so the dialog is
 * closed properly and focus goes back to the element that opened it, instead of to <body>.
 */
function useNativeDialog(open: boolean, initialFocusRef?: React.RefObject<HTMLElement | null>) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    const active = document.activeElement;
    const returnTo = active instanceof HTMLElement && active !== document.body && !dialog.contains(active) ? active : null;
    if (!dialog.open) dialog.showModal();
    const target =
      initialFocusRef?.current ??
      dialog.querySelector<HTMLElement>('[data-autofocus]') ??
      dialog.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])',
      );
    // The content is rendered in the same commit, so focus can move right away.
    target?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    };
  }, [open, initialFocusRef]);

  return ref;
}

function DialogShell({
  variant,
  open,
  onClose,
  title,
  description,
  children,
  footer,
  dismissible = true,
  initialFocusRef,
  className,
  testId,
  width,
}: BaseDialogProps & { variant: 'modal' | 'drawer'; width?: string }) {
  const ref = useNativeDialog(open, initialFocusRef);
  const titleId = useId();
  const descriptionId = useId();

  return (
    <dialog
      ref={ref}
      className={cx('ld-dialog', variant === 'modal' ? 'ld-modal' : 'ld-drawer')}
      style={width ? ({ [variant === 'modal' ? '--ld-modal-width' : '--ld-drawer-width']: width } as React.CSSProperties) : undefined}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      data-testid={testId}
      onCancel={(event) => {
        event.preventDefault();
        if (dismissible) onClose();
      }}
      onClick={(event) => {
        // A click on the ::backdrop targets the dialog element itself.
        if (event.target === event.currentTarget && dismissible) onClose();
      }}
    >
      {open && (
        <div
          className={cx(
            'flex flex-col bg-surface text-ink shadow-pop',
            variant === 'modal'
              ? 'max-h-[min(88dvh,46rem)] rounded-2xl border border-line'
              : 'h-dvh border-l border-line',
            className,
          )}
        >
          <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold tracking-tight">
                {title}
              </h2>
              {description && (
                <p id={descriptionId} className="mt-1 text-sm text-ink-muted">
                  {description}
                </p>
              )}
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              disabled={!dismissible}
              aria-label="Close"
              className="-mr-1.5 -mt-0.5"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </header>
          <div className="ld-scroll min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
          {footer && (
            <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2/50 px-5 py-3.5 sm:px-6">
              {footer}
            </footer>
          )}
        </div>
      )}
    </dialog>
  );
}

export interface ModalProps extends BaseDialogProps {
  size?: 'sm' | 'md' | 'lg';
}

const MODAL_WIDTHS = { sm: '26rem', md: '32rem', lg: '42rem' } as const;

export function Modal({ size = 'md', ...props }: ModalProps) {
  return <DialogShell variant="modal" width={MODAL_WIDTHS[size]} {...props} />;
}

export interface DrawerProps extends BaseDialogProps {
  width?: string;
}

export function Drawer({ width = '30rem', ...props }: DrawerProps) {
  return <DialogShell variant="drawer" width={width} {...props} />;
}
