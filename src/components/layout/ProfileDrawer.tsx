import { Briefcase, Calendar, Mail, MapPin, Phone, UserCheck } from 'lucide-react';
import { useSession } from '../../context/AuthContext';
import { useDirectory } from '../../context/DirectoryContext';
import { useApi } from '../../hooks/useApi';
import { api } from '../../services';
import { formatDate, todayISO, yearOf } from '../../lib/dates';
import { formatNumber } from '../../lib/format';
import { LEAVE_TYPE_META, ROLE_META } from '../../lib/leaveMeta';
import { LEAVE_TYPES } from '../../types';
import { Avatar } from '../ui/Avatar';
import { Badge, TypeDot } from '../ui/Badge';
import { Drawer } from '../ui/Dialog';
import { Skeleton } from '../ui/Skeleton';

export function ProfileDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, role } = useSession();
  const { teamById, nameOf } = useDirectory();
  const year = yearOf(todayISO());
  const balances = useApi(() => api.balances.getMine(year), [year, user.id], { enabled: open });

  const rows = [
    { icon: Briefcase, label: 'Designation', value: user.designation },
    { icon: UserCheck, label: 'Reports to', value: user.managerId ? nameOf(user.managerId) : 'Board of directors' },
    { icon: Mail, label: 'Email', value: user.email },
    { icon: Phone, label: 'Phone', value: user.phone },
    { icon: MapPin, label: 'Location', value: user.location },
    { icon: Calendar, label: 'Joined', value: formatDate(user.joinedOn) },
  ];

  return (
    <Drawer open={open} onClose={onClose} title="My profile" width="26rem">
      <div className="flex items-center gap-4">
        <Avatar name={user.name} id={user.id} size="xl" />
        <div className="min-w-0">
          <p className="text-lg font-semibold text-ink">{user.name}</p>
          <p className="text-sm text-ink-muted">
            {teamById.get(user.teamId)?.name} · {user.code}
          </p>
          <Badge tone="brand" className="mt-2">
            {ROLE_META[role].label}
          </Badge>
        </div>
      </div>
      <dl className="mt-6 divide-y divide-line rounded-xl border border-line">
        {rows.map(({ icon: Icon, label, value }) => (
          <div key={label} className="flex items-center gap-3 px-4 py-3">
            <Icon className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
            <dt className="w-24 shrink-0 text-sm text-ink-muted">{label}</dt>
            <dd className="min-w-0 truncate text-sm font-medium text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      <h3 className="mb-3 mt-6 text-sm font-semibold text-ink">Leave balance {year}</h3>
      <ul className="space-y-2">
        {LEAVE_TYPES.map((type) => {
          const balance = balances.data?.find((b) => b.type === type);
          return (
            <li key={type} className="flex items-center justify-between rounded-lg bg-surface-2 px-3.5 py-2.5">
              <span className="flex items-center gap-2 text-sm text-ink">
                <TypeDot type={type} />
                {LEAVE_TYPE_META[type].label}
              </span>
              {balance ? (
                <span className="text-sm text-ink-muted tabular">
                  <span className="font-semibold text-ink">{formatNumber(balance.available)}</span> of {formatNumber(balance.entitled)} left
                </span>
              ) : (
                <Skeleton className="h-4 w-20" />
              )}
            </li>
          );
        })}
      </ul>
    </Drawer>
  );
}
