// Promise-based confirmation dialogs: `const ok = await confirm({...})`. One dialog instance lives
// at the app root, so any component can ask without managing its own modal state.

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { TriangleExclamationPoint } from 'lucide-react';
import { Button } from './Button';
import { Modal } from './Dialog';

export interface ConfirmOptions {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const [open, setOpen] = useState(false);
  const resolver = useRef<((value: boolean) => void) | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const settle = useCallback((value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setOpen(false);
  }, []);

  const confirm = useCallback<ConfirmFn>((next) => {
    resolver.current?.(false);
    setOptions(next);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const tone = options?.tone ?? 'danger';
  const value = useMemo(() => confirm, [confirm]);

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      <Modal
        open={open}
        onClose={() => settle(false)}
        title={options?.title ?? ''}
        size="sm"
        testId="confirm-dialog"
        // Destructive actions start on Cancel so a stray Enter can't delete anything.
        initialFocusRef={tone === 'danger' ? cancelRef : confirmRef}
        footer={
          <>
            <Button ref={cancelRef} variant="secondary" onClick={() => settle(false)}>
              {options?.cancelLabel ?? 'Cancel'}
            </Button>
            <Button ref={confirmRef} variant={tone === 'danger' ? 'danger' : 'primary'} onClick={() => settle(true)}>
              {options?.confirmLabel ?? 'Confirm'}
            </Button>
          </>
        }
      >
        <div className="flex gap-3">
          {tone === 'danger' && (
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-red-50 text-red-700 dark:bg-red-400/10 dark:text-red-300">
              <TriangleExclamationPoint className="size-5" aria-hidden="true" />
            </span>
          )}
          <div className="pt-0.5 text-sm leading-relaxed text-ink-muted">{options?.message}</div>
        </div>
      </Modal>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const value = useContext(ConfirmContext);
  if (!value) throw new Error('useConfirm must be used inside ConfirmProvider');
  return value;
}
