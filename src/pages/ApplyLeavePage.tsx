import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import {
  ArrowRight,
  CalendarDays,
  CircleCheck,
  CircleX,
  FileText,
  Info,
  PartyPopper,
  Send,
  Sunrise,
  Sunset,
  TriangleExclamationPoint,
  Upload,
  X,
} from 'lucide-react';
import type { HalfDaySession, LeaveAttachment, LeaveTypeId } from '../types';
import { LEAVE_TYPES } from '../types';
import { api, errorMessage, isApiError } from '../services';
import { SHARED_ATTACHMENT_HINT, SHARED_FIELD_HINT } from '../components/layout/SharedDemoNotice';
import { useApi, useMutation } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useSession } from '../context/AuthContext';
import { useDirectory } from '../context/DirectoryContext';
import { formatDate, formatDateRange, todayISO, yearOf } from '../lib/dates';
import { cx } from '../lib/cx';
import { TYPE_TONES } from '../lib/colors';
import { formatDays, formatFileSize, formatNumber } from '../lib/format';
import { HALF_DAY_META, LEAVE_TYPE_META } from '../lib/leaveMeta';
import {
  ATTACHMENT_EXTENSIONS,
  defaultMaxDate,
  describeDays,
  emptyDraft,
  errorsByField,
  evaluateLeaveRequest,
  REASON_MAX,
  validateAttachment,
  type LeaveDraft,
  type LeaveField,
} from '../lib/leaveRules';
import { TYPE_ICONS } from '../components/leave/BalanceCard';
import { Button } from '../components/ui/Button';
import { Card, CardHeader } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';
import { Field, Input, Textarea } from '../components/ui/Field';
import { PageHeader } from '../components/ui/PageHeader';
import { CardSkeleton, LoadingRegion, Skeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

type Touched = Partial<Record<LeaveField, boolean>>;

function LeaveTypePicker({
  value,
  onChange,
  balances,
  error,
}: {
  value: LeaveTypeId | '';
  onChange: (type: LeaveTypeId) => void;
  balances: Map<LeaveTypeId, number>;
  error?: string;
}) {
  return (
    <fieldset aria-describedby={error ? 'type-error' : undefined}>
      <legend className="mb-1.5 text-sm font-medium text-ink">
        Leave type
        <span className="ml-0.5 text-red-600 dark:text-red-400" aria-hidden="true">
          *
        </span>
      </legend>
      <div className="grid gap-2.5 sm:grid-cols-3">
        {LEAVE_TYPES.map((type) => {
          const Icon = TYPE_ICONS[type];
          const selected = value === type;
          const available = balances.get(type);
          return (
            <label
              key={type}
              className={cx(
                'relative flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-all has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-500',
                selected
                  ? 'border-brand-500 bg-brand-50/60 ring-1 ring-brand-500 dark:bg-brand-400/10'
                  : 'border-line-strong hover:border-ink-subtle/60 hover:bg-surface-2',
                error && !selected && 'border-red-400 dark:border-red-400/70',
              )}
              data-testid={`type-${type}`}
            >
              <input
                type="radio"
                name="leave-type"
                value={type}
                checked={selected}
                onChange={() => onChange(type)}
                className="sr-only"
                aria-describedby={`type-${type}-balance`}
              />
              <span className={cx('grid size-9 shrink-0 place-items-center rounded-lg', TYPE_TONES[type].tile)}>
                <Icon className="size-[1.1rem]" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">{LEAVE_TYPE_META[type].label}</span>
                <span id={`type-${type}-balance`} className="block text-xs text-ink-muted tabular">
                  {available === undefined ? '…' : `${formatNumber(available)} ${available === 1 ? 'day' : 'days'} left`}
                </span>
              </span>
              {selected && <CircleCheck className="absolute right-2.5 top-2.5 size-4 text-brand-600 dark:text-brand-300" aria-hidden="true" />}
            </label>
          );
        })}
      </div>
      {error && (
        <p id="type-error" className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-red-700 dark:text-red-300" data-testid="field-error">
          <CircleX className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}
    </fieldset>
  );
}

function SummaryRow({ label, value, strong, testId }: { label: string; value: React.ReactNode; strong?: boolean; testId?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className={cx('text-sm tabular', strong ? 'font-semibold text-ink' : 'font-medium text-ink')} data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

export function ApplyLeavePage() {
  useDocumentTitle('Apply leave');
  const { user } = useSession();
  const { nameOf } = useDirectory();
  const toast = useToast();
  const navigate = useNavigate();
  const today = todayISO();
  const thisYear = yearOf(today);
  const maxDate = defaultMaxDate(today);

  const holidays = useApi(() => api.holidays.list(), []);
  const mine = useApi(() => api.leaves.listMine(), [user.id]);
  const balancesNow = useApi(() => api.balances.getMine(thisYear), [user.id, thisYear]);
  const balancesNext = useApi(() => api.balances.getMine(thisYear + 1), [user.id, thisYear + 1]);
  const apply = useMutation(api.leaves.apply);

  const [draft, setDraft] = useState<LeaveDraft>(() => ({ ...emptyDraft(), type: '' }));
  const [touched, setTouched] = useState<Touched>({});
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Partial<Record<LeaveField, string>>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const result = useMemo(
    () =>
      evaluateLeaveRequest(draft, {
        today,
        holidays: holidays.data ?? [],
        existing: mine.data ?? [],
        balancesByYear: {
          ...(balancesNow.data ? { [thisYear]: balancesNow.data } : {}),
          ...(balancesNext.data ? { [thisYear + 1]: balancesNext.data } : {}),
        },
        maxDate,
      }),
    [draft, today, holidays.data, mine.data, balancesNow.data, balancesNext.data, thisYear, maxDate],
  );

  const fieldErrors = errorsByField(result.errors);
  const visible = (field: LeaveField) => (submitted || touched[field] ? (serverErrors[field] ?? fieldErrors[field]) : serverErrors[field]);

  const update = (patch: Partial<LeaveDraft>) => {
    setDraft((current) => {
      const next = { ...current, ...patch };
      // A half day only makes sense on one date: keep the end date in step.
      if (patch.from !== undefined && (next.halfDay || !current.to || current.to < patch.from || current.to === current.from)) {
        next.to = patch.from;
      }
      if (next.halfDay && next.from !== next.to) next.halfDay = null;
      return next;
    });
    setServerErrors({});
  };

  const year = draft.from && result.preview.year ? result.preview.year : thisYear;
  const yearBalances = year === thisYear ? balancesNow.data : balancesNext.data;
  const balanceMap = new Map((yearBalances ?? []).map((b) => [b.type, b.available]));
  const loading = holidays.initialLoading || mine.initialLoading || balancesNow.initialLoading;
  const loadError = holidays.error ?? mine.error ?? balancesNow.error;
  const preview = result.preview;
  const singleDay = draft.from !== '' && draft.from === draft.to;
  const blocking = result.errors.filter((e) => e.field !== 'reason' && e.field !== 'attachment');
  const reasonLength = draft.reason.trim().length;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (result.errors.length > 0) {
      const first = result.errors[0];
      toast.error('Please fix the highlighted fields', first.message);
      const selector =
        first.field === 'type' ? 'input[name="leave-type"]' : first.field === 'halfDay' ? '[data-field="halfDay"] input' : `[data-field="${first.field}"] :is(input, textarea)`;
      formRef.current?.querySelector<HTMLElement>(selector)?.focus();
      return;
    }
    try {
      const created = await apply.run({
        type: draft.type as LeaveTypeId,
        from: draft.from,
        to: draft.to,
        halfDay: singleDay ? draft.halfDay : null,
        reason: draft.reason,
        attachment: draft.attachment,
      });
      toast.success('Leave request sent', `${describeDays(created.days)} of ${LEAVE_TYPE_META[created.type].label.toLowerCase()} is waiting for ${created.approverId ? nameOf(created.approverId) : 'HR'}.`);
      navigate(`/my-leaves?open=${created.id}`);
    } catch (error) {
      if (isApiError(error) && Object.keys(error.fieldErrors).length > 0) {
        setServerErrors(error.fieldErrors as Partial<Record<LeaveField, string>>);
      }
      toast.error("Couldn't send the request", errorMessage(error));
    }
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    const attachment: LeaveAttachment = { name: file.name, size: file.size, mimeType: file.type };
    const issue = validateAttachment(attachment);
    setTouched((t) => ({ ...t, attachment: true }));
    if (issue) {
      setServerErrors({ attachment: issue.message });
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    setServerErrors({});
    update({ attachment });
  };

  if (loadError && !loading) {
    return <ErrorState error={loadError} onRetry={() => { holidays.reload(); mine.reload(); balancesNow.reload(); }} />;
  }

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Apply for leave"
        description="Weekends and public holidays are skipped automatically, so you only use the days you are actually away."
      />
      {loading ? (
        <LoadingRegion label="Loading form" className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <CardSkeleton lines={8} />
          <div className="space-y-4">
            <Skeleton className="h-64 rounded-2xl" />
          </div>
        </LoadingRegion>
      ) : (
        <form ref={formRef} onSubmit={onSubmit} noValidate className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]" data-testid="apply-form">
          <Card className="space-y-6">
            <LeaveTypePicker
              value={draft.type}
              onChange={(type) => {
                update({ type });
                setTouched((t) => ({ ...t, type: true }));
              }}
              balances={balanceMap}
              error={visible('type')}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <div data-field="from">
                <Field label="From" required error={visible('from')}>
                  <Input
                    type="date"
                    value={draft.from}
                    min={today}
                    max={maxDate}
                    onChange={(event) => update({ from: event.target.value })}
                    onBlur={() => setTouched((t) => ({ ...t, from: true }))}
                    data-testid="from-date"
                  />
                </Field>
              </div>
              <div data-field="to">
                <Field label="To" required error={visible('to')} hint={singleDay ? 'Same day: a single-day request' : undefined}>
                  <Input
                    type="date"
                    value={draft.to}
                    min={draft.from || today}
                    max={maxDate}
                    onChange={(event) => update({ to: event.target.value })}
                    onBlur={() => setTouched((t) => ({ ...t, to: true }))}
                    data-testid="to-date"
                  />
                </Field>
              </div>
            </div>

            <fieldset data-field="halfDay" aria-describedby="half-day-hint">
              <legend className="mb-1.5 text-sm font-medium text-ink">Duration</legend>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Duration">
                {([null, 'first', 'second'] as (HalfDaySession | null)[]).map((option) => {
                  const selected = draft.halfDay === option;
                  const disabled = option !== null && !singleDay;
                  const Icon = option === 'first' ? Sunrise : option === 'second' ? Sunset : CalendarDays;
                  return (
                    <label
                      key={option ?? 'full'}
                      className={cx(
                        'flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-500',
                        selected ? 'border-brand-500 bg-brand-50/70 text-brand-800 dark:bg-brand-400/10 dark:text-brand-100' : 'border-line-strong text-ink hover:bg-surface-2',
                        disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent',
                      )}
                      data-testid={`duration-${option ?? 'full'}`}
                    >
                      <input
                        type="radio"
                        name="half-day"
                        className="sr-only"
                        checked={selected}
                        disabled={disabled}
                        onChange={() => update({ halfDay: option })}
                      />
                      <Icon className="size-4" aria-hidden="true" />
                      {option === null ? 'Full day(s)' : HALF_DAY_META[option].label}
                      {option && <span className="hidden text-xs font-normal text-ink-muted sm:inline">({HALF_DAY_META[option].hours})</span>}
                    </label>
                  );
                })}
              </div>
              <p id="half-day-hint" className="mt-1.5 text-xs text-ink-muted">
                {singleDay ? 'A half day uses 0.5 days of your balance.' : 'Half days are available when From and To are the same date.'}
              </p>
              {visible('halfDay') && (
                <p className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-red-700 dark:text-red-300" data-testid="field-error">
                  <CircleX className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  {visible('halfDay')}
                </p>
              )}
            </fieldset>

            <div data-field="reason">
              <Field
                label="Reason"
                required
                error={visible('reason')}
                hint={api.shared ? SHARED_FIELD_HINT : 'Your manager and HR can see this.'}
                labelAction={
                  <span className={cx('text-xs tabular', reasonLength > REASON_MAX ? 'font-semibold text-red-700 dark:text-red-300' : 'text-ink-subtle')} aria-live="polite">
                    {reasonLength}/{REASON_MAX}
                  </span>
                }
              >
                <Textarea
                  rows={3}
                  value={draft.reason}
                  maxLength={REASON_MAX + 50}
                  placeholder="e.g. Family function in Chennai"
                  onChange={(event) => update({ reason: event.target.value })}
                  onBlur={() => setTouched((t) => ({ ...t, reason: true }))}
                  data-testid="reason"
                />
              </Field>
            </div>

            <div data-field="attachment">
              <p className="mb-1.5 text-sm font-medium text-ink">
                Attachment <span className="ml-1 text-xs font-normal text-ink-subtle">Optional</span>
              </p>
              {draft.attachment ? (
                <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-3" data-testid="attachment-chip">
                  <span className="grid size-9 place-items-center rounded-lg bg-surface text-brand-700 ring-1 ring-line dark:text-brand-300">
                    <FileText className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{draft.attachment.name}</p>
                    <p className="text-xs text-ink-muted">{formatFileSize(draft.attachment.size)} · kept in the demo as file details only</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${draft.attachment.name}`}
                    onClick={() => {
                      update({ attachment: null });
                      if (fileRef.current) fileRef.current.value = '';
                    }}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              ) : (
                <label
                  className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-line-strong px-4 py-6 text-center transition-colors hover:border-brand-400 hover:bg-brand-50/40 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-500 dark:hover:bg-brand-400/5"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    onFile(event.dataTransfer.files[0]);
                  }}
                >
                  <Upload className="size-5 text-ink-subtle" aria-hidden="true" />
                  <span className="text-sm font-medium text-ink">
                    <span className="text-brand-700 dark:text-brand-300">Choose a file</span> or drag it here
                  </span>
                  <span className="text-xs text-ink-muted" data-testid="attachment-hint">
                    {api.shared ? SHARED_ATTACHMENT_HINT : 'PDF, PNG or JPG up to 5 MB, e.g. a medical certificate'}
                  </span>
                  <input
                    ref={fileRef}
                    type="file"
                    accept={ATTACHMENT_EXTENSIONS.map((ext) => `.${ext}`).join(',')}
                    className="sr-only"
                    onChange={(event) => onFile(event.target.files?.[0])}
                    data-testid="attachment-input"
                  />
                </label>
              )}
              {(visible('attachment') || serverErrors.attachment) && (
                <p className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-red-700 dark:text-red-300" data-testid="field-error">
                  <CircleX className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  {serverErrors.attachment ?? visible('attachment')}
                </p>
              )}
            </div>

            {result.warnings.length > 0 && (
              <ul className="space-y-2">
                {result.warnings.map((warning) => (
                  <li key={warning.code} className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-amber-600/20 dark:bg-amber-400/10 dark:text-amber-200" data-testid="rule-warning">
                    <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    {warning.message}
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-col-reverse gap-2 border-t border-line pt-5 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={() => navigate(-1)}>
                Cancel
              </Button>
              <Button type="submit" size="lg" loading={apply.pending} icon={<Send className="size-4" aria-hidden="true" />} data-testid="submit-leave">
                Submit request
              </Button>
            </div>
          </Card>

          <aside className="space-y-4 lg:sticky lg:top-24" aria-label="Request summary">
            <Card>
              <CardHeader title="Summary" level={2} icon={<CalendarDays className="size-4" aria-hidden="true" />} className="mb-2" />
              <div aria-live="polite" data-testid="leave-summary">
                {preview.hasRange ? (
                  <>
                    <p className="text-[15px] font-semibold text-ink">{formatDateRange(draft.from, draft.to, true)}</p>
                    <p className="mt-0.5 text-sm text-ink-muted">
                      {draft.type ? LEAVE_TYPE_META[draft.type].label : 'Choose a leave type'}
                      {singleDay && draft.halfDay ? ` · ${HALF_DAY_META[draft.halfDay].label}` : ''}
                    </p>
                    <div className="my-4 rounded-xl bg-brand-50 p-4 text-center dark:bg-brand-400/10">
                      <p className="text-4xl font-semibold tracking-tight text-brand-800 tabular dark:text-brand-100" data-testid="summary-days">
                        {formatNumber(preview.days)}
                      </p>
                      <p className="text-sm font-medium text-brand-800/80 dark:text-brand-200">
                        working {preview.days === 1 ? 'day' : 'days'} of leave
                      </p>
                    </div>
                    <dl className="divide-y divide-line">
                      <SummaryRow label="Calendar days" value={preview.calendarDays} />
                      <SummaryRow label="Weekends skipped" value={preview.weekendDays} />
                      <SummaryRow label="Public holidays skipped" value={preview.holidays.length} testId="summary-holidays" />
                    </dl>
                    {preview.holidays.length > 0 && (
                      <ul className="mt-2 space-y-1.5">
                        {preview.holidays.map((holiday) => (
                          <li key={holiday.id} className="flex items-center gap-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
                            <PartyPopper className="size-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">
                              {formatDate(holiday.date, 'EEE d MMM')}: {holiday.name}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {preview.optionalHolidays.length > 0 && (
                      <p className="mt-2 flex items-start gap-1.5 text-xs text-ink-muted">
                        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        {preview.optionalHolidays.map((h) => h.name).join(', ')} {preview.optionalHolidays.length === 1 ? 'is an optional holiday, so it counts' : 'are optional holidays, so they count'} as a working day.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="py-6 text-center text-sm text-ink-muted">Pick your dates to see how many working days this uses.</p>
                )}
              </div>
            </Card>

            <Card>
              <h2 className="text-[15px] font-semibold text-ink">Balance {preview.year ?? thisYear}</h2>
              {draft.type && preview.balance ? (
                <div className="mt-3" data-testid="balance-impact">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-center">
                      <p className="text-xs text-ink-muted">Before</p>
                      <p className="text-2xl font-semibold text-ink tabular" data-testid="balance-before">
                        {formatNumber(preview.balanceBefore ?? 0)}
                      </p>
                    </div>
                    <ArrowRight className="size-5 text-ink-subtle" aria-hidden="true" />
                    <div className="text-center">
                      <p className="text-xs text-ink-muted">After</p>
                      <p
                        className={cx(
                          'text-2xl font-semibold tabular',
                          (preview.balanceAfter ?? 0) < 0 ? 'text-red-700 dark:text-red-300' : 'text-emerald-700 dark:text-emerald-300',
                        )}
                        data-testid="balance-after"
                      >
                        {formatNumber(preview.balanceAfter ?? 0)}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                    <div
                      className={cx('h-full rounded-full transition-all duration-500', (preview.balanceAfter ?? 0) < 0 ? 'bg-red-500' : TYPE_TONES[draft.type].dot)}
                      style={{ width: `${Math.max(0, Math.min(100, ((preview.balanceAfter ?? 0) / Math.max(1, preview.balance.entitled)) * 100))}%` }}
                    />
                  </div>
                  <p className="mt-2 text-xs text-ink-muted">
                    {LEAVE_TYPE_META[draft.type].label}: {formatDays(preview.balance.entitled)} this year, {formatNumber(preview.balance.used)} used,{' '}
                    {formatNumber(preview.balance.pending)} pending.
                  </p>
                </div>
              ) : (
                <p className="mt-2 text-sm text-ink-muted">Choose a leave type to see your balance before and after.</p>
              )}
            </Card>

            {blocking.length > 0 && (submitted || touched.from || touched.to || touched.type) && (
              <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-400/30 dark:bg-red-400/10 dark:text-red-100" data-testid="blocking-errors">
                <p className="flex items-center gap-2 font-semibold">
                  <CircleX className="size-4" aria-hidden="true" />
                  This request can't be sent yet
                </p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {blocking.map((issue) => (
                    <li key={issue.code}>{issue.message}</li>
                  ))}
                </ul>
              </div>
            )}

            <p className="flex items-start gap-2 px-1 text-xs text-ink-muted">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              You can apply for dates from {formatDate(today)} to {formatDate(maxDate)}. A request can't cross into a new year.
            </p>
          </aside>
        </form>
      )}
    </div>
  );
}
