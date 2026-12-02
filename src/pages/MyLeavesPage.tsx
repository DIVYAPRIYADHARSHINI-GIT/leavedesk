import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarPlus, ChevronRight, Eye, FilterX, ListChecks, Paperclip } from 'lucide-react';
import type { LeaveRequest, LeaveStatus, LeaveTypeId } from '../types';
import { LEAVE_STATUSES, LEAVE_TYPES } from '../types';
import { api, errorMessage } from '../services';
import { useApi, useMutation } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useSession } from '../context/AuthContext';
import { useDirectory } from '../context/DirectoryContext';
import { formatDate, formatDateRange, formatShortRange, rangesOverlap } from '../lib/dates';
import { cx } from '../lib/cx';
import { formatNumber, pluralize } from '../lib/format';
import { HALF_DAY_META, LEAVE_TYPE_META, STATUS_META } from '../lib/leaveMeta';
import { describeDays } from '../lib/leaveRules';
import { LeaveDetailsDrawer } from '../components/leave/LeaveDetailsDrawer';
import { StatusBadge, TypeBadge, TypeDot } from '../components/ui/Badge';
import { Button, ButtonLink } from '../components/ui/Button';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { CalendarIllustration, EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { Field, Input, SearchInput, Select } from '../components/ui/Field';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadingRegion, TableSkeleton } from '../components/ui/Skeleton';
import { Table, type Column } from '../components/ui/Table';
import { useToast } from '../components/ui/Toast';

interface Filters {
  status: LeaveStatus | 'all';
  type: LeaveTypeId | 'all';
  from: string;
  to: string;
  q: string;
}

const EMPTY_FILTERS: Filters = { status: 'all', type: 'all', from: '', to: '', q: '' };

function matches(request: LeaveRequest, filters: Filters): boolean {
  if (filters.status !== 'all' && request.status !== filters.status) return false;
  if (filters.type !== 'all' && request.type !== filters.type) return false;
  if (filters.from || filters.to) {
    const from = filters.from || '0000-01-01';
    const to = filters.to || '9999-12-31';
    if (!rangesOverlap(request.from, request.to, from, to)) return false;
  }
  const q = filters.q.trim().toLowerCase();
  if (q) {
    const haystack = [
      request.id,
      request.reason,
      LEAVE_TYPE_META[request.type].label,
      STATUS_META[request.status].label,
      formatDateRange(request.from, request.to),
      request.decisionComment ?? '',
    ]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(q)) return false;
  }
  return true;
}

export function MyLeavesPage() {
  useDocumentTitle('My leaves');
  const { user } = useSession();
  const { nameOf } = useDirectory();
  const toast = useToast();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const leaves = useApi(() => api.leaves.listMine(), [user.id]);
  const cancel = useMutation((id: string) => api.leaves.cancel(id));
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const search = params.toString();
  const filters: Filters = useMemo(() => {
    const p = new URLSearchParams(search);
    return {
      status: (LEAVE_STATUSES as string[]).includes(p.get('status') ?? '') ? (p.get('status') as LeaveStatus) : 'all',
      type: (LEAVE_TYPES as string[]).includes(p.get('type') ?? '') ? (p.get('type') as LeaveTypeId) : 'all',
      from: p.get('from') ?? '',
      to: p.get('to') ?? '',
      q: p.get('q') ?? '',
    };
  }, [search]);
  const openId = params.get('open');

  const setFilter = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    const search = new URLSearchParams();
    if (next.status !== 'all') search.set('status', next.status);
    if (next.type !== 'all') search.set('type', next.type);
    if (next.from) search.set('from', next.from);
    if (next.to) search.set('to', next.to);
    if (next.q) search.set('q', next.q);
    if (openId) search.set('open', openId);
    setParams(search, { replace: true });
  };

  const setOpen = (id: string | null) => {
    const search = new URLSearchParams(params);
    if (id) search.set('open', id);
    else search.delete('open');
    setParams(search, { replace: !id });
  };

  const all = useMemo(() => leaves.data ?? [], [leaves.data]);
  const rows = useMemo(() => all.filter((request) => matches(request, filters)), [all, filters]);
  const active = Object.entries(filters).some(([key, value]) => value !== EMPTY_FILTERS[key as keyof Filters]);
  // An id in the URL that no longer exists (e.g. after a demo reset) simply opens nothing.
  const openRequest = openId ? (all.find((r) => r.id === openId) ?? null) : null;
  const counts = useMemo(() => {
    const map: Record<LeaveStatus, number> = { pending: 0, approved: 0, rejected: 0, cancelled: 0 };
    for (const request of all) map[request.status] += 1;
    return map;
  }, [all]);

  const onCancel = async (request: LeaveRequest) => {
    const ok = await confirm({
      title: 'Cancel this leave request?',
      message: (
        <>
          Your request for <strong className="text-ink">{formatDateRange(request.from, request.to)}</strong> ({describeDays(request.days)} of{' '}
          {LEAVE_TYPE_META[request.type].label.toLowerCase()}) will be withdrawn and the days returned to your balance.{' '}
          {request.approverId ? `${nameOf(request.approverId)} will be told.` : ''}
        </>
      ),
      confirmLabel: 'Cancel request',
      cancelLabel: 'Keep it',
    });
    if (!ok) return;
    setCancellingId(request.id);
    try {
      await cancel.run(request.id);
      toast.success('Request cancelled', `${describeDays(request.days)} returned to your ${LEAVE_TYPE_META[request.type].label.toLowerCase()} balance.`);
    } catch (error) {
      toast.error("Couldn't cancel the request", errorMessage(error));
    } finally {
      setCancellingId(null);
    }
  };

  const columns: Column<LeaveRequest>[] = [
    {
      key: 'dates',
      header: 'Dates',
      sortValue: (r) => r.from,
      cell: (r) => (
        <div className="min-w-0">
          <p className="font-medium text-ink">{formatDateRange(r.from, r.to)}</p>
          <p className="text-xs text-ink-muted">
            {formatDate(r.from, 'EEE')}
            {r.from !== r.to && ` – ${formatDate(r.to, 'EEE')}`}
            {r.halfDay && ` · ${HALF_DAY_META[r.halfDay].label}`}
          </p>
        </div>
      ),
    },
    { key: 'type', header: 'Type', sortValue: (r) => r.type, cell: (r) => <TypeBadge type={r.type} /> },
    { key: 'days', header: 'Days', align: 'right', sortValue: (r) => r.days, cell: (r) => <span className="tabular font-medium">{formatNumber(r.days)}</span> },
    {
      key: 'reason',
      header: 'Reason',
      hideBelow: 'lg',
      cell: (r) => (
        <span className="flex max-w-64 items-center gap-1.5 text-ink-muted">
          <span className="truncate" title={r.reason}>
            {r.reason}
          </span>
          {r.attachment && <Paperclip className="size-3.5 shrink-0" aria-label="Has attachment" />}
        </span>
      ),
    },
    { key: 'status', header: 'Status', sortValue: (r) => r.status, cell: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'applied',
      header: 'Applied',
      hideBelow: 'lg',
      sortValue: (r) => r.appliedAt,
      cell: (r) => <span className="text-ink-muted">{formatDate(r.appliedAt.slice(0, 10), 'd MMM yyyy')}</span>,
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (r) => (
        <div className="flex justify-end gap-1" onClick={(event) => event.stopPropagation()}>
          <Button variant="ghost" size="sm" onClick={() => setOpen(r.id)} aria-label={`View details of ${r.id}`} icon={<Eye className="size-4" aria-hidden="true" />}>
            <span className="hidden xl:inline">View</span>
          </Button>
          {r.status === 'pending' && (
            <Button
              variant="ghost"
              size="sm"
              className="text-red-700 hover:bg-red-50 hover:text-red-800 dark:text-red-300 dark:hover:bg-red-400/10"
              onClick={() => onCancel(r)}
              loading={cancellingId === r.id}
              aria-label={`Cancel request ${r.id}`}
              data-testid={`cancel-${r.id}`}
            >
              Cancel
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="My leaves"
        description="Every request you have made, with its status and approval history."
        actions={
          <ButtonLink to="/apply" icon={<CalendarPlus className="size-4" aria-hidden="true" />}>
            Apply leave
          </ButtonLink>
        }
      />

      {leaves.initialLoading ? (
        <LoadingRegion label="Loading your leave requests">
          <TableSkeleton rows={6} columns={6} />
        </LoadingRegion>
      ) : !leaves.data ? (
        <ErrorState error={leaves.error} onRetry={leaves.reload} />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by status">
            {(['all', ...LEAVE_STATUSES] as const).map((status) => {
              const selected = filters.status === status;
              const count = status === 'all' ? all.length : counts[status];
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setFilter({ status })}
                  className={cx(
                    'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-medium ring-1 ring-inset transition-colors',
                    selected
                      ? 'bg-ink text-surface ring-ink'
                      : 'bg-surface text-ink-muted ring-line-strong hover:bg-surface-2 hover:text-ink',
                  )}
                  data-testid={`status-filter-${status}`}
                >
                  {status === 'all' ? 'All' : STATUS_META[status].label}
                  <span className={cx('rounded-full px-1.5 text-xs tabular', selected ? 'bg-surface/20' : 'bg-surface-2')}>{count}</span>
                </button>
              );
            })}
          </div>

          <div className="mb-4 grid gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_auto] lg:items-end">
            <div className="sm:col-span-2 lg:col-span-1">
              <p className="mb-1.5 text-sm font-medium text-ink" id="search-label">
                Search
              </p>
              <SearchInput value={filters.q} onChange={(q) => setFilter({ q })} label="Search by reason, reference or date" placeholder="Reason, LV-1042, Dec…" />
            </div>
            <Field label="Type">
              <Select value={filters.type} onChange={(event) => setFilter({ type: event.target.value as Filters['type'] })} data-testid="type-filter">
                <option value="all">All types</option>
                {LEAVE_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {LEAVE_TYPE_META[type].label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="From">
              <Input type="date" value={filters.from} max={filters.to || undefined} onChange={(event) => setFilter({ from: event.target.value })} data-testid="filter-from" />
            </Field>
            <Field label="To">
              <Input type="date" value={filters.to} min={filters.from || undefined} onChange={(event) => setFilter({ to: event.target.value })} data-testid="filter-to" />
            </Field>
            <Button
              variant="ghost"
              onClick={() => setParams(openId ? { open: openId } : {}, { replace: true })}
              disabled={!active}
              icon={<FilterX className="size-4" aria-hidden="true" />}
            >
              Clear
            </Button>
          </div>

          <p className="mb-3 text-sm text-ink-muted" aria-live="polite" data-testid="result-count">
            {active ? `${pluralize(rows.length, 'request')} match your filters` : `${pluralize(all.length, 'request')} in total`}
          </p>

          <Table
            caption="Your leave requests"
            columns={columns}
            rows={rows}
            rowKey={(r) => r.id}
            rowLabel={(r) => `${r.id}, ${formatDateRange(r.from, r.to)}`}
            initialSort={{ key: 'dates', direction: 'desc' }}
            onRowClick={(r) => setOpen(r.id)}
            testId="my-leaves-table"
            empty={
              all.length === 0 ? (
                <EmptyState
                  illustration={<CalendarIllustration />}
                  title="No leave requests yet"
                  description="When you apply for leave it shows up here, with its status and the approval timeline."
                  action={
                    <ButtonLink to="/apply" icon={<CalendarPlus className="size-4" aria-hidden="true" />}>
                      Apply for leave
                    </ButtonLink>
                  }
                />
              ) : (
                <EmptyState
                  icon={<ListChecks className="size-6" aria-hidden="true" />}
                  title="Nothing matches these filters"
                  description="Try a different status, type or date range."
                  action={
                    <Button variant="secondary" onClick={() => setParams({}, { replace: true })}>
                      Clear filters
                    </Button>
                  }
                />
              )
            }
            mobileCard={(r) => (
              <button type="button" onClick={() => setOpen(r.id)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-2">
                <TypeDot type={r.type} className="mt-1 self-start" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-ink">{formatShortRange(r.from, r.to)}</span>
                    <StatusBadge status={r.status} />
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-ink-muted">
                    {LEAVE_TYPE_META[r.type].label} · {describeDays(r.days)} · {r.reason}
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
              </button>
            )}
          />
        </>
      )}

      <LeaveDetailsDrawer
        request={openRequest}
        open={openRequest !== null}
        onClose={() => setOpen(null)}
        onCancelRequest={onCancel}
        cancelling={cancellingId !== null && cancellingId === openRequest?.id}
      />
    </div>
  );
}
