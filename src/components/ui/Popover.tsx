// A small dropdown menu primitive: click (or Enter/Space) toggles it, Escape or an outside click
// closes it and returns focus to the trigger.

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cx } from '../../lib/cx';

export interface PopoverProps {
  trigger: (props: {
    open: boolean;
    toggle: () => void;
    ref: React.RefObject<HTMLButtonElement | null>;
    id: string;
    'aria-expanded': boolean;
    'aria-controls': string;
  }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
  className?: string;
  panelLabel: string;
  role?: 'dialog' | 'menu';
}

export function Popover({ trigger, children, align = 'right', className, panelLabel, role = 'dialog' }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const triggerId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Focus goes back to the trigger by id, so this callback can be handed to render code safely.
  const close = useCallback(() => {
    setOpen(false);
    window.requestAnimationFrame(() => document.getElementById(triggerId)?.focus());
  }, [triggerId]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    // Move focus into the panel (rendered in this same commit) so keyboard users land on its first control.
    panelRef.current?.querySelector<HTMLElement>('[data-autofocus], [role="menuitem"], button, a[href]')?.focus();
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  return (
    <div className="relative">
      {trigger({
        open,
        toggle: () => setOpen((value) => !value),
        ref: triggerRef,
        id: triggerId,
        'aria-expanded': open,
        'aria-controls': panelId,
      })}
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role={role}
          aria-label={panelLabel}
          className={cx(
            'absolute top-[calc(100%+0.5rem)] z-50 animate-rise-in rounded-xl border border-line bg-surface shadow-pop',
            align === 'right' ? 'right-0' : 'left-0',
            className,
          )}
          onKeyDown={(event) => {
            if (role !== 'menu') return;
            const items = [...(panelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
            const index = items.indexOf(document.activeElement as HTMLElement);
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              items[(index + 1) % items.length]?.focus();
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              items[(index - 1 + items.length) % items.length]?.focus();
            } else if (event.key === 'Tab') {
              setOpen(false);
            }
          }}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}
