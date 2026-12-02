import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCcw, TriangleExclamationPoint } from 'lucide-react';

interface Props {
  children: ReactNode;
  /** Changing this resets the boundary, e.g. the current route. */
  resetKey?: string;
}

interface State {
  error: Error | null;
  resetKey?: string;
}

/** Catches render errors in a page so one broken view never blanks the whole app. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.resetKey) return { error: null, resetKey: props.resetKey };
    return null;
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // A real deployment would report this to an error tracker.
    console.warn('LeaveDesk view crashed:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const isChunkError = /Loading chunk|dynamically imported module|Failed to fetch/i.test(this.state.error.message);
    return (
      <div role="alert" className="mx-auto max-w-md py-16 text-center">
        <span className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-red-50 text-red-700 ring-1 ring-red-200 dark:bg-red-400/10 dark:text-red-300 dark:ring-red-400/30">
          <TriangleExclamationPoint className="size-6" aria-hidden="true" />
        </span>
        <h1 className="text-lg font-semibold text-ink">{isChunkError ? 'LeaveDesk was updated' : 'Something went wrong on this page'}</h1>
        <p className="mt-2 text-sm text-ink-muted">
          {isChunkError ? 'Reload to get the latest version.' : 'Your data is safe. Reload the page to try again.'}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-6 inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700"
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          Reload
        </button>
      </div>
    );
  }
}
