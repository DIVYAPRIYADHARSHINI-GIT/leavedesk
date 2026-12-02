import { Check, ChevronDown, ShieldCheck, User, Users } from 'lucide-react';
import { useNavigate } from 'react-router';
import type { Role } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';
import { cx } from '../../lib/cx';
import { ROLE_META } from '../../lib/leaveMeta';
import { errorMessage } from '../../services';
import { Popover } from '../ui/Popover';

export const ROLE_ICONS: Record<Role, typeof User> = { employee: User, manager: Users, hr: ShieldCheck };

const ROLE_DESCRIPTIONS: Record<Role, string> = {
  employee: 'Priya Sharma · Engineering',
  manager: 'Arjun Mehta · Engineering Manager',
  hr: 'Kavya Nair · HR Manager',
};

export function RoleSwitcher() {
  const { role, signIn } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  if (!role) return null;
  const Icon = ROLE_ICONS[role];

  const choose = async (next: Role, close: () => void) => {
    close();
    if (next === role) return;
    try {
      const session = await signIn(next);
      navigate('/dashboard');
      toast.success(`Switched to ${ROLE_META[next].label}`, `You are now signed in as ${session.user.name}.`);
    } catch (error) {
      toast.error("Couldn't switch role", errorMessage(error));
    }
  };

  return (
    <Popover
      role="menu"
      panelLabel="Switch demo role"
      align="right"
      className="w-72 p-1.5"
      trigger={({ toggle, ref, ...aria }) => (
        <button
          ref={ref}
          type="button"
          onClick={toggle}
          aria-haspopup="menu"
          className="flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-surface px-2.5 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-surface-2"
          data-testid="role-switcher"
          {...aria}
        >
          <Icon className="size-4 text-brand-600 dark:text-brand-300" aria-hidden="true" />
          <span className="hidden sm:inline">
            <span className="sr-only">Role: </span>
            {ROLE_META[role].label}
          </span>
          <span className="sr-only sm:hidden">Role: {ROLE_META[role].label}</span>
          <ChevronDown className="size-4 text-ink-subtle" aria-hidden="true" />
        </button>
      )}
    >
      {(close) => (
        <>
          <p className="px-2.5 pb-1.5 pt-2 text-xs font-semibold uppercase tracking-wide text-ink-subtle">Demo role</p>
          {(['employee', 'manager', 'hr'] as Role[]).map((option) => {
            const OptionIcon = ROLE_ICONS[option];
            const selected = option === role;
            return (
              <button
                key={option}
                type="button"
                role="menuitem"
                onClick={() => choose(option, close)}
                className={cx(
                  'flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-2',
                  selected && 'bg-brand-50/70 dark:bg-brand-400/10',
                )}
                data-testid={`role-option-${option}`}
              >
                <span className="grid size-8 place-items-center rounded-lg bg-surface-2 text-ink-muted ring-1 ring-line">
                  <OptionIcon className="size-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-ink">{ROLE_META[option].label}</span>
                  <span className="block truncate text-xs text-ink-muted">{ROLE_DESCRIPTIONS[option]}</span>
                </span>
                {selected && <Check className="size-4 text-brand-600 dark:text-brand-300" aria-label="Current role" />}
              </button>
            );
          })}
        </>
      )}
    </Popover>
  );
}
