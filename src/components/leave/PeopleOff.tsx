import type { PersonOnLeave } from '../../services';
import { useDirectory } from '../../context/DirectoryContext';
import { formatShortRange } from '../../lib/dates';
import { HALF_DAY_META, LEAVE_TYPE_META } from '../../lib/leaveMeta';
import { Avatar } from '../ui/Avatar';
import { Badge, TypeBadge } from '../ui/Badge';

/** "Who's off" list: person, team, leave type, dates. */
export function PeopleOffList({ people, showTeam = true }: { people: PersonOnLeave[]; showTeam?: boolean }) {
  const { teamById } = useDirectory();
  return (
    <ul className="divide-y divide-line" data-testid="people-off">
      {people.map(({ employee, entry }) => (
        <li key={entry.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
          <Avatar name={employee.name} id={employee.id} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-ink">{employee.name}</p>
            <p className="truncate text-xs text-ink-muted">
              {showTeam ? `${teamById.get(employee.teamId)?.name ?? ''} · ` : ''}
              {entry.from === entry.to ? 'Today only' : `${formatShortRange(entry.from, entry.to)}`}
              {entry.halfDay ? ` · ${HALF_DAY_META[entry.halfDay].label}` : ''}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <TypeBadge type={entry.type} short />
            {entry.status === 'pending' && (
              <Badge tone="warning" className="text-[11px]">
                Awaiting approval
              </Badge>
            )}
          </div>
          <span className="sr-only">{LEAVE_TYPE_META[entry.type].label}</span>
        </li>
      ))}
    </ul>
  );
}
