import { Compass } from 'lucide-react';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { ButtonLink } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';

export function NotFoundPage({ forbidden = false }: { forbidden?: boolean }) {
  useDocumentTitle(forbidden ? 'No access' : 'Page not found');
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <EmptyState
        icon={<Compass className="size-6" aria-hidden="true" />}
        title={forbidden ? "This page isn't available for your role" : 'Page not found'}
        description={
          forbidden
            ? 'Switch to a role that has access from the top bar, or head back to your dashboard.'
            : "The link may be broken or the page may have moved."
        }
        action={<ButtonLink to="/dashboard">Go to dashboard</ButtonLink>}
      />
    </div>
  );
}
