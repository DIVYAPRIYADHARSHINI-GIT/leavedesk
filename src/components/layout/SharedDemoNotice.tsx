// Notices that only appear on the shared demo (one copy of the data for every visitor, kept in a
// database). In the browser-only version each visitor has their own copy, so these stay hidden.

import { useState } from 'react';
import { TriangleExclamationPoint, X } from 'lucide-react';
import { api } from '../../services';
import { cx } from '../../lib/cx';

const DISMISS_KEY = 'leavedesk:shared-notice-dismissed';

const MESSAGE =
  'This is a shared demo: everyone who signs in sees and can change the same data, and it resets every day. Your work email is only used to send your sign-in code. Anywhere else, don’t enter real names, contact details, health information or any other real personal information.';

function readDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

/** Full notice for the sign-in page, so people read it before they type anything. */
export function SharedDemoNotice({ className }: { className?: string }) {
  if (!api.shared) return null;
  return (
    <div
      className={cx(
        'flex items-start gap-2.5 rounded-xl bg-amber-50 p-3.5 text-[13px] text-amber-950 ring-1 ring-amber-600/30 dark:bg-amber-400/10 dark:text-amber-100 dark:ring-amber-300/30',
        className,
      )}
      data-testid="shared-demo-notice"
    >
      <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
      <p>
        <strong className="font-semibold">Shared demo data.</strong> {MESSAGE}
      </p>
    </div>
  );
}

/**
 * Banner at the top of every signed-in page. It can be hidden for the current tab only; it comes back
 * in a new tab, so nobody uses the shared demo without having seen it.
 */
export function SharedDemoBanner() {
  const [dismissed, setDismissed] = useState(readDismissed);
  if (!api.shared || dismissed) return null;
  return (
    <div
      className="border-b border-amber-600/25 bg-amber-50 text-amber-950 dark:border-amber-300/20 dark:bg-amber-400/10 dark:text-amber-100"
      role="region"
      aria-label="Shared demo data"
      data-testid="shared-demo-banner"
    >
      <div className="mx-auto flex max-w-[90rem] items-start gap-2.5 px-3 py-2.5 text-[13px] sm:px-5 lg:px-8">
        <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
        <p className="min-w-0 flex-1">
          <strong className="font-semibold">Shared demo data.</strong> {MESSAGE}
        </p>
        <button
          type="button"
          className="-m-1 grid size-8 shrink-0 place-items-center rounded-lg text-amber-900 hover:bg-amber-100 dark:text-amber-100 dark:hover:bg-amber-300/15"
          aria-label="Hide this notice for this tab"
          onClick={() => {
            try {
              window.sessionStorage.setItem(DISMISS_KEY, '1');
            } catch {
              // Storage blocked: hidden until the page reloads.
            }
            setDismissed(true);
          }}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** Short hint under free-text fields on the shared demo. */
export const SHARED_FIELD_HINT = 'Shared demo: everyone can see this. Don’t enter real personal information.';

/** Hint for the attachment picker on the shared demo (only the file's name and size are kept). */
export const SHARED_ATTACHMENT_HINT = 'PDF, PNG or JPG up to 5 MB. Shared demo: only the file name and size are kept, and everyone can see them. Use a sample file.';
