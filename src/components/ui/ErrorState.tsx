import { RotateCcw, TriangleExclamationPoint } from 'lucide-react';
import { errorMessage } from '../../services';
import { Button } from './Button';
import { EmptyState } from './EmptyState';

export function ErrorState({ error, onRetry, title = "Couldn't load this" }: { error: unknown; onRetry?: () => void; title?: string }) {
  return (
    <div role="alert">
      <EmptyState
        icon={<TriangleExclamationPoint className="size-6 text-red-600 dark:text-red-300" aria-hidden="true" />}
        title={title}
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
