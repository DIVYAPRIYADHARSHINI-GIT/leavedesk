import { ChevronDown, LogOut, Moon, RotateCcw, Sun, UserRound } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useData } from '../../hooks/useApi';
import { api, errorMessage } from '../../services';
import { ROLE_META } from '../../lib/leaveMeta';
import { Avatar } from '../ui/Avatar';
import { useConfirm } from '../ui/ConfirmDialog';
import { Popover } from '../ui/Popover';
import { useToast } from '../ui/Toast';

export function ProfileMenu({ onOpenProfile }: { onOpenProfile: () => void }) {
  const { user, role, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { invalidate } = useData();
  const confirm = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  if (!user || !role) return null;

  const itemClass =
    'flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-ink transition-colors hover:bg-surface-2';

  return (
    <Popover
      role="menu"
      panelLabel="Account"
      className="w-64 p-1.5"
      trigger={({ toggle, ref, ...aria }) => (
        <button
          ref={ref}
          type="button"
          onClick={toggle}
          aria-haspopup="menu"
          className="flex h-10 items-center gap-2 rounded-lg pl-1 pr-1.5 transition-colors hover:bg-surface-2 lg:pr-2"
          data-testid="profile-menu"
          {...aria}
        >
          <Avatar name={user.name} id={user.id} size="sm" />
          {/* The accessible name always contains the visible text (WCAG 2.5.3 Label in Name). */}
          <span className="sr-only lg:hidden">Account menu for {user.name}</span>
          <span className="hidden text-left lg:block">
            <span className="sr-only">Account menu: </span>
            <span className="block max-w-32 truncate text-sm font-medium leading-tight text-ink">{user.name}</span>
            <span className="block text-xs leading-tight text-ink-muted">{ROLE_META[role].label}</span>
          </span>
          <ChevronDown className="hidden size-4 text-ink-subtle lg:block" aria-hidden="true" />
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="flex items-center gap-3 px-2.5 pb-2.5 pt-2">
            <Avatar name={user.name} id={user.id} size="md" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{user.name}</p>
              <p className="truncate text-xs text-ink-muted">{user.email}</p>
            </div>
          </div>
          <div className="my-1 h-px bg-line" />
          <button
            type="button"
            role="menuitem"
            className={itemClass}
            onClick={() => {
              close();
              onOpenProfile();
            }}
          >
            <UserRound className="size-4 text-ink-muted" aria-hidden="true" />
            My profile
          </button>
          <button
            type="button"
            role="menuitem"
            className={itemClass}
            onClick={() => {
              toggleTheme();
            }}
          >
            {theme === 'dark' ? (
              <Sun className="size-4 text-ink-muted" aria-hidden="true" />
            ) : (
              <Moon className="size-4 text-ink-muted" aria-hidden="true" />
            )}
            {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </button>
          {api.mode === 'mock' && (
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={async () => {
                close();
                const ok = await confirm({
                  title: 'Reset demo data?',
                  message:
                    'This puts back the sample employees, leave requests and holidays. Anything you added or changed in this browser will be lost.',
                  confirmLabel: 'Reset data',
                });
                if (!ok) return;
                try {
                  await api.demo.reset();
                  invalidate();
                  navigate('/dashboard');
                  toast.success('Demo data reset', 'The sample data is back to how it started.');
                } catch (error) {
                  toast.error("Couldn't reset the demo", errorMessage(error));
                }
              }}
            >
              <RotateCcw className="size-4 text-ink-muted" aria-hidden="true" />
              Reset demo data
            </button>
          )}
          <div className="my-1 h-px bg-line" />
          <button
            type="button"
            role="menuitem"
            className={itemClass}
            onClick={async () => {
              close();
              await signOut();
              navigate('/login', { replace: true });
            }}
            data-testid="sign-out"
          >
            <LogOut className="size-4 text-ink-muted" aria-hidden="true" />
            Sign out
          </button>
        </>
      )}
    </Popover>
  );
}
