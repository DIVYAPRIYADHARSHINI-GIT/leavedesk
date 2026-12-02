import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  CalendarDays,
  CheckCheck,
  CircleCheck,
  CircleX,
  Inbox,
  Paperclip,
  SquareCheckBig,
  TriangleExclamationPoint,
  Users,
} from 'lucide-react';
import type { DecisionKind, LeaveRequest } from '../types';
import { api, errorMessage, isApiError, type ApprovalItem, type ApprovalScope } from '../services';
import { useApi, useMutation } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useSession } from '../context/AuthContext';
import { useDirectory } from '../context/DirectoryContext';
import { formatDate, formatDateRange, formatDateTime, formatRelative, formatShortRange } from '../lib/dates';
import { cx } from '../lib/cx';
import { firstName, formatDays, formatFileSize, formatNumber, pluralize } from '../lib/format';
import { HALF_DAY_META, LEAVE_TYPE_META } from '../lib/leaveMeta';
import { describeDays } from '../lib/leaveRules';
import { LeaveDetailsDrawer } from '../components/leave/LeaveDetailsDrawer';
import { Avatar } from '../components/ui/Avatar';
import { Badge, StatusBadge, TypeBadge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Modal } from '../components/ui/Dialog';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { Field, SegmentedControl, Textarea } from '../components/ui/Field';
import { PageHeader } from '../components/ui/PageHeader';
import { CardSkeleton, LoadingRegion } from '../components/ui/Skeleton';
import { Table, type Column } from '../components/ui/Table';
import { useToast } from '../components/ui/Toast';

interface DecisionDraft {
  /** Distinguishes one opening of the dialog from the next, so its form state starts fresh. */
  id: number;
  decision: DecisionKind;
  items: ApprovalItem[];
}

function ClashWarning({ item }: { item: ApprovalItem }) {
  if (item.clashes.length === 0) {
    return (
      <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
        <CircleCheck className="size-3.5" aria-hidden="true" />
        No one else on {item.team?.name ?? 'the team'} is off on these dates
      </p>
    );
  }
  const approved = item.clashes.filter((c) => c.status === 'approved');
  const pending = item.clashes.filter((c) => c.status === 'pending');
  const severe = item.peak && item.peak.count + 1 >= Math.max(3, Math.ceil(item.teamSize * 0.3));
  return (
    <div
      className={cx(
        'rounded-xl px-3 py-2.5 text-sm ring-1',
        severe
          ? 'bg-red-50 text-red-900 ring-red-600/20 dark:bg-red-400/10 dark:text-red-100 dark:ring-red-400/25'
          : 'bg-amber-50 text-amber-900 ring-amber-600/20 dark:bg-amber-400/10 dark:text-amber-100 dark:ring-amber-400/25',
      )}
      role="note"
      data-testid="clash-warning"
    >
      <p className="flex items-center gap-1.5 font-semibold">
        <TriangleExclamationPoint className="size-4 shrink-0" aria-hidden="true" />
        {approved.length > 0
          ? `${pluralize(new Set(approved.map((c) => c.employeeId)).size, 'teammate')} already off`
          : `${pluralize(new Set(pending.map((c) => c.employeeId)).size, 'teammate')} also asking for these dates`}
        {item.peak && item.peak.count > 0 && (
          <span className="font-normal">
            {' '}
            · {item.peak.count + 1} of {item.teamSize} away on {formatDate(item.peak.date, 'EEE d MMM')}
          </span>
        )}
      </p>
      <ul className="mt-1.5 space-y-0.5 pl-5.5 text-[13px]">
        {item.clashes.map((clash) => (
          <li key={clash.leaveId}>
            <span className="font-medium">{clash.employeeName}</span> · {LEAVE_TYPE_META[clash.type].short} ·{' '}
            {clash.dates.length === 1 ? formatDate(clash.dates[0], 'd MMM') : `${formatShortRange(clash.dates[0], clash.dates[clash.dates.length - 1])} (${clash.dates.length} days)`}
            {clash.status === 'pending' && <span className="italic"> · pending</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ApprovalCard({
  item,
  selected,
  onToggle,
  onDecide,
  focused,
  busy,
  showApprover,
}: {
  item: ApprovalItem;
  selected: boolean;
  onToggle: () => void;
  onDecide: (decision: DecisionKind) => void;
  focused: boolean;
  busy: boolean;
  showApprover: boolean;
}) {
  const { nameOf } = useDirectory();
  const ref = useRef<HTMLElement>(null);
  const { request, employee } = item;
  const insufficient = item.balanceAfter < 0;

  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focused]);

  return (
    <article
      ref={ref}
      className={cx(
        'rounded-2xl border bg-surface p-4 shadow-card transition-all sm:p-5',
        selected ? 'border-brand-400 ring-1 ring-brand-400' : 'border-line',
        focused && 'ring-2 ring-brand-500',
      )}
      aria-labelledby={`req-${request.id}-name`}
      data-testid="approval-card"
      data-request-id={request.id}
    >
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-3 size-4 shrink-0 rounded border-line-strong accent-brand-600"
          checked={selected}
          onChange={onToggle}
          aria-label={`Select ${employee.name}'s request for bulk approval`}
          data-testid="approval-select"
        />
        <Avatar name={employee.name} id={employee.id} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <h3 id={`req-${request.id}-name`} className="text-[15px] font-semibold text-ink">
                {employee.name}
              </h3>
              <p className="text-xs text-ink-muted">
                {employee.designation} · {item.team?.name}
                {showApprover && request.approverId && ` · approver ${nameOf(request.approverId)}`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <TypeBadge type={request.type} />
              <span className="text-xs text-ink-subtle" title={formatDateTime(request.appliedAt)}>
                Applied {formatRelative(request.appliedAt)}
              </span>
            </div>
          </div>

          <dl className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <div className="rounded-xl bg-surface-2 p-3">
              <dt className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                <CalendarDays className="size-3.5" aria-hidden="true" />
                Dates
              </dt>
              <dd className="mt-1 text-sm font-semibold text-ink">{formatDateRange(request.from, request.to, true)}</dd>
              <dd className="text-xs text-ink-muted">
                {describeDays(request.days)}
                {request.halfDay && ` · ${HALF_DAY_META[request.halfDay].label}`}
              </dd>
            </div>
            <div className="rounded-xl bg-surface-2 p-3">
              <dt className="text-xs font-medium text-ink-muted">{LEAVE_TYPE_META[request.type].short} balance</dt>
              <dd className="mt-1 flex items-baseline gap-1.5 text-sm text-ink tabular">
                <span className="font-semibold">{formatNumber(item.balanceBefore)}</span>
                <span className="text-ink-subtle" aria-hidden="true">
                  →
                </span>
                <span className="sr-only">to</span>
                <span className={cx('font-semibold', insufficient ? 'text-red-700 dark:text-red-300' : 'text-emerald-700 dark:text-emerald-300')}>
                  {formatNumber(item.balanceAfter)}
                </span>
                <span className="text-xs text-ink-muted">days after approval</span>
              </dd>
              {insufficient && <dd className="text-xs font-medium text-red-700 dark:text-red-300">Not enough balance</dd>}
            </div>
          </dl>

          <div className="mt-3 text-sm text-ink">
            <p className="text-xs font-medium text-ink-muted">Reason</p>
            <p className="mt-0.5 whitespace-pre-line">{request.reason}</p>
            {request.attachment && (
              <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-surface-2 px-2 py-1 text-xs text-ink-muted ring-1 ring-line">
                <Paperclip className="size-3.5" aria-hidden="true" />
                {request.attachment.name} · {formatFileSize(request.attachment.size)}
              </p>
            )}
          </div>

          <div className="mt-3">
            <ClashWarning item={item} />
          </div>

          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
            <Button
              variant="secondary"
              onClick={() => onDecide('rejected')}
              disabled={busy}
              icon={<CircleX className="size-4 text-red-600 dark:text-red-300" aria-hidden="true" />}
              aria-label={`Reject ${employee.name}'s request`}
              data-testid="reject-button"
            >
              Reject
            </Button>
            <Button
              variant="success"
              onClick={() => onDecide('approved')}
              disabled={busy}
              icon={<CircleCheck className="size-4" aria-hidden="true" />}
              aria-label={`Approve ${employee.name}'s request`}
              data-testid="approve-button"
            >
              Approve
            </Button>
          </div>
        </div>
      </div>
    </article>
  );
}

function DecisionModal({
  draft,
  onClose,
  onConfirm,
  pending,
  serverError,
}: {
  draft: DecisionDraft | null;
  onClose: () => void;
  onConfirm: (comment: string) => void;
  pending: boolean;
  serverError: string | null;
}) {
  if (!draft) return <Modal open={false} onClose={onClose} title="">{null}</Modal>;
  return <DecisionModalBody key={draft.id} draft={draft} onClose={onClose} onConfirm={onConfirm} pending={pending} serverError={serverError} />;
}

function DecisionModalBody({
  draft,
  onClose,
  onConfirm,
  pending,
  serverError,
}: {
  draft: DecisionDraft;
  onClose: () => void;
  onConfirm: (comment: string) => void;
  pending: boolean;
  serverError: string | null;
}) {
  const [comment, setComment] = useState('');
  const [touched, setTouched] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const reject = draft.decision === 'rejected';
  const many = draft.items.length > 1;
  const required = reject && comment.trim().length === 0;
  const error = touched && required ? 'Add a short note so they know why.' : serverError;
  const first = draft.items[0];
  const totalDays = draft.items.reduce((sum, item) => sum + item.request.days, 0);

  return (
    <Modal
      open
      onClose={onClose}
      dismissible={!pending}
      initialFocusRef={inputRef}
      title={reject ? `Reject ${firstName(first.employee.name)}'s request` : many ? `Approve ${draft.items.length} requests` : `Approve ${firstName(first.employee.name)}'s request`}
      description={
        many
          ? `${formatDays(totalDays)} in total. Each person is notified.`
          : `${LEAVE_TYPE_META[first.request.type].label}, ${formatDateRange(first.request.from, first.request.to)} (${describeDays(first.request.days)}).`
      }
      testId="decision-modal"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant={reject ? 'danger' : 'success'}
            loading={pending}
            onClick={() => {
              setTouched(true);
              if (!required) onConfirm(comment);
            }}
            data-testid="confirm-decision"
          >
            {reject ? 'Reject request' : many ? `Approve ${draft.items.length}` : 'Approve'}
          </Button>
        </>
      }
    >
      {many && (
        <ul className="mb-4 max-h-44 space-y-1.5 overflow-y-auto rounded-xl bg-surface-2 p-3 text-sm ld-scroll">
          {draft.items.map((item) => (
            <li key={item.request.id} className="flex items-center justify-between gap-3">
              <span className="truncate font-medium text-ink">{item.employee.name}</span>
              <span className="shrink-0 text-ink-muted">
                {formatShortRange(item.request.from, item.request.to)} · {describeDays(item.request.days)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!reject && draft.items.some((item) => item.clashes.some((c) => c.status === 'approved')) && (
        <p className="mb-4 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-400/10 dark:text-amber-100">
          <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {many ? 'Some of these overlap' : 'This overlaps'} with teammates who are already off.
        </p>
      )}
      <Field
        label={reject ? 'Reason for rejecting' : 'Comment'}
        required={reject}
        optional={!reject}
        error={error}
        hint={reject ? 'Shared with the employee. Suggest other dates if you can.' : 'Shared with the employee.'}
      >
        <Textarea
          ref={inputRef}
          rows={3}
          value={comment}
          maxLength={500}
          onChange={(event) => setComment(event.target.value)}
          onBlur={() => setTouched(true)}
          placeholder={reject ? 'e.g. Release week. Could you move this by a few days?' : 'e.g. Enjoy the break!'}
          data-testid="decision-comment"
        />
      </Field>
    </Modal>
  );
}

function HistoryTable({ scope }: { scope: ApprovalScope }) {
  const { user } = useSession();
  const { nameOf } = useDirectory();
  const history = useApi(() => api.approvals.listHistory(scope), [scope, user.id]);
  const [open, setOpen] = useState<LeaveRequest | null>(null);

  if (history.initialLoading) return <CardSkeleton lines={6} />;
  if (!history.data) return <ErrorState error={history.error} onRetry={history.reload} />;

  const columns: Column<LeaveRequest>[] = [
    { key: 'employee', header: 'Employee', sortValue: (r) => nameOf(r.employeeId), cell: (r) => <span className="font-medium">{nameOf(r.employeeId)}</span> },
    { key: 'dates', header: 'Dates', sortValue: (r) => r.from, cell: (r) => formatShortRange(r.from, r.to) },
    { key: 'type', header: 'Type', hideBelow: 'md', cell: (r) => <TypeBadge type={r.type} short /> },
    { key: 'days', header: 'Days', align: 'right', cell: (r) => <span className="tabular">{formatNumber(r.days)}</span> },
    { key: 'status', header: 'Decision', cell: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'decided',
      header: 'Decided',
      hideBelow: 'lg',
      sortValue: (r) => r.decidedAt ?? '',
      cell: (r) => (
        <span className="text-ink-muted">
          {r.decidedAt ? formatRelative(r.decidedAt) : '—'}
          {scope === 'all' && r.decidedBy ? ` by ${nameOf(r.decidedBy)}` : ''}
        </span>
      ),
    },
  ];

  return (
    <>
      <Table
        caption="Recent decisions"
        columns={columns}
        rows={history.data}
        rowKey={(r) => r.id}
        onRowClick={setOpen}
        initialSort={{ key: 'decided', direction: 'desc' }}
        empty={<EmptyState icon={<Inbox className="size-6" aria-hidden="true" />} title="No decisions yet" description="Requests you approve or reject will be listed here." />}
      />
      <LeaveDetailsDrawer request={open} open={open !== null} onClose={() => setOpen(null)} showEmployee />
    </>
  );
}

export function ApprovalsPage() {
  useDocumentTitle('Approvals');
  const { user, role } = useSession();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'history' ? 'history' : 'pending';
  const scope: ApprovalScope = role === 'hr' && params.get('scope') === 'all' ? 'all' : 'mine';
  const focusId = params.get('focus');

  const pending = useApi(() => api.approvals.listPending(scope), [scope, user.id]);
  const decide = useMutation((id: string, decision: DecisionKind, comment: string) => api.approvals.decide(id, decision, comment));
  const bulk = useMutation((ids: string[], comment: string) => api.approvals.bulkApprove(ids, comment));

  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<DecisionDraft | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const draftCounter = useRef(0);
  const items = useMemo(() => pending.data ?? [], [pending.data]);
  // Only requests that are still pending can stay selected (one may be decided in another tab).
  const selected = useMemo(() => {
    const ids = new Set(items.map((item) => item.request.id));
    return new Set([...picked].filter((id) => ids.has(id)));
  }, [items, picked]);
  const setSelected = setPicked;
  const openDraft = (decision: DecisionKind, list: ApprovalItem[]) => {
    draftCounter.current += 1;
    setDraft({ id: draftCounter.current, decision, items: list });
  };

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('focus');
    setParams(next, { replace: true });
  };

  const selectedItems = items.filter((item) => selected.has(item.request.id));
  const clashing = items.filter((item) => item.clashes.length > 0).length;

  const confirmDecision = async (comment: string) => {
    if (!draft) return;
    setServerError(null);
    try {
      if (draft.items.length === 1) {
        const item = draft.items[0];
        await decide.run(item.request.id, draft.decision, comment);
        toast.success(
          draft.decision === 'approved' ? 'Leave approved' : 'Leave rejected',
          `${item.employee.name} has been notified.`,
        );
      } else {
        const result = await bulk.run(
          draft.items.map((item) => item.request.id),
          comment,
        );
        if (result.failed.length === 0) {
          toast.success(`${pluralize(result.approved.length, 'request')} approved`, 'Everyone has been notified.');
        } else {
          toast.show({
            tone: 'warning',
            title: `${result.approved.length} approved, ${result.failed.length} skipped`,
            description: result.failed[0].reason,
          });
        }
      }
      setSelected(new Set());
      setDraft(null);
    } catch (error) {
      if (isApiError(error) && error.fieldErrors.comment) setServerError(error.fieldErrors.comment);
      else {
        toast.error("Couldn't save the decision", errorMessage(error));
        setDraft(null);
      }
    }
  };

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Approvals"
        description={
          scope === 'all'
            ? 'Every pending request in the company. HR can decide on any of them.'
            : 'Leave requests from your team that need a decision.'
        }
        actions={
          role === 'hr' ? (
            <SegmentedControl
              label="Whose requests"
              value={scope}
              onChange={(value) => setParam('scope', value === 'all' ? 'all' : null)}
              options={[
                { value: 'mine', label: 'Assigned to me' },
                { value: 'all', label: 'All teams' },
              ]}
            />
          ) : undefined
        }
      />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Approvals" className="inline-flex rounded-lg bg-surface-2 p-1 ring-1 ring-inset ring-line">
          {(['pending', 'history'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              aria-controls={`panel-${value}`}
              id={`tab-${value}`}
              onClick={() => setParam('tab', value === 'history' ? 'history' : null)}
              className={cx(
                'h-8 rounded-md px-3.5 text-sm font-medium transition-colors',
                tab === value ? 'bg-surface text-ink shadow-sm ring-1 ring-line' : 'text-ink-muted hover:text-ink',
              )}
            >
              {value === 'pending' ? (
                <>
                  Pending <span className="ml-1 rounded-full bg-surface-3 px-1.5 text-xs tabular">{items.length}</span>
                </>
              ) : (
                'History'
              )}
            </button>
          ))}
        </div>
        {tab === 'pending' && clashing > 0 && (
          <p className="flex items-center gap-1.5 text-sm text-amber-800 dark:text-amber-300">
            <Users className="size-4" aria-hidden="true" />
            {pluralize(clashing, 'request')} overlap with teammates' leave
          </p>
        )}
      </div>

      {tab === 'history' ? (
        <div role="tabpanel" id="panel-history" aria-labelledby="tab-history">
          <HistoryTable scope={scope} />
        </div>
      ) : (
        <div role="tabpanel" id="panel-pending" aria-labelledby="tab-pending">
          {pending.initialLoading ? (
            <LoadingRegion label="Loading requests" className="space-y-4">
              <CardSkeleton lines={5} />
              <CardSkeleton lines={5} />
            </LoadingRegion>
          ) : !pending.data ? (
            <ErrorState error={pending.error} onRetry={pending.reload} />
          ) : items.length === 0 ? (
            <Card padded={false}>
              <EmptyState
                icon={<SquareCheckBig className="size-6" aria-hidden="true" />}
                title="You're all caught up"
                description={scope === 'all' ? 'There are no pending requests anywhere in the company.' : 'There are no requests waiting for you. New ones will appear here and in your notifications.'}
              />
            </Card>
          ) : (
            <>
              {/* Each request card is headed by an h3 (the employee's name); this h2 keeps the outline
                  h1 > h2 > h3 instead of skipping a level. */}
              <h2 className="sr-only">Requests waiting for a decision</h2>
              <div
                className={cx(
                  'sticky top-[4.5rem] z-20 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-surface/95 px-4 py-3 shadow-card backdrop-blur transition-colors',
                  selected.size > 0 ? 'border-brand-300 dark:border-brand-400/40' : 'border-line',
                )}
              >
                <label className="flex items-center gap-3 text-sm font-medium text-ink">
                  <input
                    type="checkbox"
                    className="size-4 rounded border-line-strong accent-brand-600"
                    checked={selected.size === items.length}
                    ref={(el) => {
                      if (el) el.indeterminate = selected.size > 0 && selected.size < items.length;
                    }}
                    onChange={() => setSelected(selected.size === items.length ? new Set() : new Set(items.map((i) => i.request.id)))}
                    data-testid="select-all"
                  />
                  {selected.size > 0 ? `${selected.size} selected` : `Select all ${items.length}`}
                </label>
                <div className="flex items-center gap-2">
                  {selected.size > 0 && (
                    <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                      Clear
                    </Button>
                  )}
                  <Button
                    variant="success"
                    size="sm"
                    disabled={selected.size === 0}
                    onClick={() => openDraft('approved', selectedItems)}
                    icon={<CheckCheck className="size-4" aria-hidden="true" />}
                    data-testid="bulk-approve"
                  >
                    Approve selected{selected.size > 0 ? ` (${selected.size})` : ''}
                  </Button>
                </div>
              </div>
              <div className="space-y-4" data-testid="approval-list">
                {items.map((item) => (
                  <ApprovalCard
                    key={item.request.id}
                    item={item}
                    selected={selected.has(item.request.id)}
                    focused={focusId === item.request.id}
                    busy={decide.pending || bulk.pending}
                    showApprover={scope === 'all'}
                    onToggle={() =>
                      setSelected(() => {
                        const next = new Set(selected);
                        if (next.has(item.request.id)) next.delete(item.request.id);
                        else next.add(item.request.id);
                        return next;
                      })
                    }
                    onDecide={(decision) => {
                      setServerError(null);
                      openDraft(decision, [item]);
                    }}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      )}

      <DecisionModal
        draft={draft}
        onClose={() => {
          setDraft(null);
          setServerError(null);
        }}
        onConfirm={confirmDecision}
        pending={decide.pending || bulk.pending}
        serverError={serverError}
      />
      <span className="sr-only" aria-live="polite">
        {selected.size > 0 ? `${selected.size} requests selected` : ''}
      </span>
      {items.length > 0 && tab === 'pending' && (
        <p className="mt-6 text-center text-xs text-ink-subtle">
          Total waiting: {formatDays(items.reduce((sum, item) => sum + item.request.days, 0))} across {pluralize(new Set(items.map((i) => i.employee.id)).size, 'person', 'people')}
          {' · '}
          <Badge tone="neutral">dates are working days only</Badge>
        </p>
      )}
    </div>
  );
}
