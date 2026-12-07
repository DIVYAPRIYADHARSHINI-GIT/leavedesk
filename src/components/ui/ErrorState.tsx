import { CloudOff, RotateCcw, TriangleExclamationPoint } from 'lucide-react';
import { errorMessage, isUnavailable } from '../../services';
import { Button } from './Button';
import { EmptyState } from './EmptyState';

export function ErrorState({ error, onRetry, title = "Couldn't load this" }: { error: unknown; onRetry?: () => void; title?: string }) {
  // The server or its database can't be reached: say so plainly, so it doesn't read like a broken page.
  const offline = isUnavailable(error);
  return (
    <div role="alert" data-testid="error-state" data-error-kind={offline ? 'unavailable' : 'error'}>
      <EmptyState
        icon={
          offline ? (
            <CloudOff className="size-6 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          ) : (
            <TriangleExclamationPoint className="size-6 text-red-600 dark:text-red-300" aria-hidden="true" />
          )
        }
        title={offline ? 'The demo data can’t be reached right now' : title}
        description={errorMessage(error)}
        action={
          onRetry && (
            <Button variant="secondary" onClick={onRetry} icon={<RotateCcw className="size-4" aria-hidden="true" />}>
              Try again
            </Button>
          )
        }
      />
    </div>
  );
}
