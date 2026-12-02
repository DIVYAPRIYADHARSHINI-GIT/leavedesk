// Toast messages. Success and info toasts are announced politely; errors assertively. Toasts pause
// while hovered or focused so they can be read, and each has a close button.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircleCheck, CircleX, Info, TriangleExclamationPoint, X } from 'lucide-react';
import { cx } from '../../lib/cx';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  durationMs?: number;
  action?: { label: string; onClick: () => void };
}

interface ToastItem extends Required<Pick<ToastOptions, 'title' | 'tone' | 'durationMs'>> {
  id: number;
  description?: string;
  action?: ToastOptions['action'];
}

interface ToastApi {
  show: (options: ToastOptions) => number;
  success: (title: string, description?: string) => number;
  error: (title: string, description?: string) => number;
  info: (title: string, description?: string) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const ICONS: Record<ToastTone, typeof Info> = {
  success: CircleCheck,
  error: CircleX,
  info: Info,
  warning: TriangleExclamationPoint,
};

const ICON_TONES: Record<ToastTone, string> = {
  success: 'text-emerald-600 dark:text-emerald-300',
  error: 'text-red-600 dark:text-red-300',
  info: 'text-brand-600 dark:text-brand-300',
  warning: 'text-amber-600 dark:text-amber-300',
};

function ToastCard({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(toast.durationMs);
  const Icon = ICONS[toast.tone];
  const { id } = toast;

  // The timer pauses while the toast is hovered or focused, and resumes with the time that was left.
  useEffect(() => {
    if (paused) return;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => onDismiss(id), Math.max(800, remaining.current));
    return () => {
      window.clearTimeout(timer);
      remaining.current -= Date.now() - startedAt;
    };
  }, [paused, onDismiss, id]);

  return (
    <li
      className="pointer-events-auto flex w-full animate-rise-in items-start gap-3 rounded-xl border border-line bg-surface p-3.5 pr-2.5 shadow-pop"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      data-testid="toast"
      data-tone={toast.tone}
    >
      <Icon className={cx('mt-0.5 size-5 shrink-0', ICON_TONES[toast.tone])} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">{toast.title}</p>
        {toast.description && <p className="mt-0.5 text-sm text-ink-muted">{toast.description}</p>}
        {toast.action && (
          <button
            type="button"
            className="mt-2 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300"
            onClick={() => {
              toast.action?.onClick();
              onDismiss(id);
            }}
          >
            {toast.action.label}
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(id)}
        className="grid size-7 shrink-0 place-items-center rounded-md text-ink-subtle hover:bg-surface-2 hover:text-ink"
        aria-label="Dismiss notification"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </li>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);

  const show = useCallback((options: ToastOptions) => {
    counter.current += 1;
    const id = counter.current;
    const tone = options.tone ?? 'info';
    const item: ToastItem = {
      id,
      title: options.title,
      description: options.description,
      tone,
      durationMs: options.durationMs ?? (tone === 'error' ? 7000 : 4500),
      action: options.action,
    };
    setToasts((list) => [...list.slice(-3), item]);
    return id;
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      show,
      dismiss,
      success: (title, description) => show({ title, description, tone: 'success' }),
      error: (title, description) => show({ title, description, tone: 'error' }),
      info: (title, description) => show({ title, description, tone: 'info' }),
    }),
    [show, dismiss],
  );

  const polite = toasts.filter((t) => t.tone !== 'error');
  const urgent = toasts.filter((t) => t.tone === 'error');
  const region =
    'pointer-events-none fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[60] flex flex-col items-stretch gap-2 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-[23rem] md:bottom-6';

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className={region}>
        <ol aria-live="polite" aria-label="Notifications" className="flex flex-col gap-2">
          {polite.map((toast) => (
            <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </ol>
        <ol aria-live="assertive" aria-label="Errors" className="flex flex-col gap-2">
          {urgent.map((toast) => (
            <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </ol>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const value = useContext(ToastContext);
  if (!value) throw new Error('useToast must be used inside ToastProvider');
  return value;
}
