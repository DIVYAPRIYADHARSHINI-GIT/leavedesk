import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { ChevronLeft, ChevronRight, Info, Pencil, PartyPopper, Plus, Trash } from 'lucide-react';
import type { Holiday, HolidayInput, HolidayKind } from '../types';
import { api, errorMessage, isApiError, type HolidayChange } from '../services';
import { useApi, useMutation } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useSession } from '../context/AuthContext';
import { formatDate, isValidISODate, isWeekendISO, relativeDayLabel, todayISO, yearOf } from '../lib/dates';
import { cx } from '../lib/cx';
import { HOLIDAY_TONE } from '../lib/colors';
import { pluralize } from '../lib/format';
import { HOLIDAY_KIND_META } from '../lib/leaveMeta';
import { MONTH_NAMES } from '../lib/reports';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { Modal } from '../components/ui/Dialog';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { Field, Input, SegmentedControl } from '../components/ui/Field';
import { PageHeader } from '../components/ui/PageHeader';
import { CardSkeleton, LoadingRegion } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

interface EditorState {
  mode: 'create' | 'edit';
  holiday?: Holiday;
}

function HolidayEditor({ state, onClose }: { state: EditorState | null; onClose: () => void }) {
  const [saving, setSaving] = useState(false);
  return (
    <Modal
      open={state !== null}
      onClose={onClose}
      dismissible={!saving}
      title={state?.mode === 'edit' ? 'Edit holiday' : 'Add holiday'}
      description="Public holidays close the office and are not counted as leave days."
      testId="holiday-editor"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="holiday-form" loading={saving} data-testid="save-holiday">
            {state?.mode === 'edit' ? 'Save changes' : 'Add holiday'}
          </Button>
        </>
      }
    >
      {/* Keyed so the form starts fresh each time the editor opens for a different holiday. */}
      {state && <HolidayForm key={state.holiday?.id ?? 'new'} state={state} onDone={onClose} onSavingChange={setSaving} />}
    </Modal>
  );
}

function HolidayForm({
  state,
  onDone,
  onSavingChange,
}: {
  state: EditorState;
  onDone: () => void;
  onSavingChange: (saving: boolean) => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<HolidayInput>(() =>
    state.holiday ? { date: state.holiday.date, name: state.holiday.name, kind: state.holiday.kind } : { date: '', name: '', kind: 'public' },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [impact, setImpact] = useState<{ key: string; count: number } | null>(null);
  const save = useMutation((change: HolidayChange) =>
    change.op === 'create' ? api.holidays.create(change.input) : change.op === 'update' ? api.holidays.update(change.id, change.input) : api.holidays.remove(change.id),
  );
  const formKey = `${form.date}|${form.kind}`;

  // Preview how many active leave requests this change would recalculate (an async query, so an effect).
  useEffect(() => {
    if (!isValidISODate(form.date)) return;
    const input: HolidayInput = { date: form.date, name: form.name || 'Holiday', kind: form.kind };
    const change: HolidayChange = state.holiday ? { op: 'update', id: state.holiday.id, input } : { op: 'create', input };
    const key = `${form.date}|${form.kind}`;
    let active = true;
    const timer = window.setTimeout(() => {
      api.holidays.previewImpact(change).then(
        (count) => active && setImpact({ key, count }),
        () => active && setImpact(null),
      );
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [state.holiday, form.date, form.kind, form.name]);

  const impactCount = impact && impact.key === formKey && isValidISODate(form.date) ? impact.count : 0;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const local: Record<string, string> = {};
    if (!isValidISODate(form.date)) local.date = 'Pick a valid date.';
    if (form.name.trim().length < 2) local.name = 'Enter the holiday name.';
    setErrors(local);
    if (Object.keys(local).length > 0) return;
    onSavingChange(true);
    try {
      const result = await save.run(state.holiday ? { op: 'update', id: state.holiday.id, input: form } : { op: 'create', input: form });
      toast.success(
        state.mode === 'create' ? 'Holiday added' : 'Holiday updated',
        result.affectedRequests > 0
          ? `${pluralize(result.affectedRequests, 'leave request')} recalculated and the people affected were notified.`
          : `${form.name.trim()} on ${formatDate(form.date, 'EEE d MMM yyyy')}.`,
      );
      onSavingChange(false);
      onDone();
    } catch (error) {
      onSavingChange(false);
      if (isApiError(error) && Object.keys(error.fieldErrors).length > 0) setErrors(error.fieldErrors);
      else toast.error("Couldn't save the holiday", errorMessage(error));
    }
  };

  const weekend = isValidISODate(form.date) && isWeekendISO(form.date);

  return (
    <form id="holiday-form" onSubmit={onSubmit} noValidate className="space-y-4">
        <Field label="Name" required error={errors.name}>
          <Input value={form.name} maxLength={80} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Ugadi" data-testid="holiday-name" />
        </Field>
        <Field label="Date" required error={errors.date} hint={weekend ? 'This date is a weekend, so it will not change anyone’s leave days.' : undefined}>
          <Input type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} data-testid="holiday-date" />
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-ink">Type</legend>
          <SegmentedControl
            label="Holiday type"
            value={form.kind}
            onChange={(kind: HolidayKind) => setForm({ ...form, kind })}
            options={[
              { value: 'public', label: 'Public' },
              { value: 'optional', label: 'Optional' },
            ]}
          />
          <p className="mt-1.5 text-xs text-ink-muted">{HOLIDAY_KIND_META[form.kind].description}</p>
        </fieldset>
        {impactCount > 0 && (
          <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-amber-600/20 dark:bg-amber-400/10 dark:text-amber-100" data-testid="holiday-impact">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            Saving will recalculate {pluralize(impactCount, 'pending or approved leave request')} that {impactCount === 1 ? 'covers' : 'cover'} this date, and notify the people affected.
          </p>
        )}
    </form>
  );
}

export function HolidaysPage() {
  useDocumentTitle('Holidays');
  const { role } = useSession();
  const isHr = role === 'hr';
  const toast = useToast();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const today = todayISO();
  const year = Number(params.get('year')) || yearOf(today);
  const [kind, setKind] = useState<'all' | HolidayKind>('all');
  const [editor, setEditor] = useState<EditorState | null>(null);
  const holidays = useApi(() => api.holidays.list(year), [year]);
  const remove = useMutation((id: string) => api.holidays.remove(id));

  const list = useMemo(() => (holidays.data ?? []).filter((h) => kind === 'all' || h.kind === kind), [holidays.data, kind]);
  const byMonth = useMemo(() => {
    const groups = new Map<number, Holiday[]>();
    for (const holiday of list) {
      const month = Number(holiday.date.slice(5, 7)) - 1;
      groups.set(month, [...(groups.get(month) ?? []), holiday]);
    }
    return [...groups.entries()].sort((a, b) => a[0] - b[0]);
  }, [list]);
  const publicCount = (holidays.data ?? []).filter((h) => h.kind === 'public').length;
  const weekdayPublic = (holidays.data ?? []).filter((h) => h.kind === 'public' && !isWeekendISO(h.date)).length;
  const next = (holidays.data ?? []).find((h) => h.date >= today && h.kind === 'public');

  const onDelete = async (holiday: Holiday) => {
    const impact = await api.holidays.previewImpact({ op: 'delete', id: holiday.id }).catch(() => 0);
    const ok = await confirm({
      title: `Delete ${holiday.name}?`,
      message: (
        <>
          {holiday.name} on {formatDate(holiday.date, 'EEEE, d MMMM yyyy')} will be removed from the calendar.
          {impact > 0 && (
            <>
              {' '}
              <strong className="text-ink">{pluralize(impact, 'leave request')}</strong> covering this date will count it as a working day again.
            </>
          )}
        </>
      ),
      confirmLabel: 'Delete holiday',
    });
    if (!ok) return;
    try {
      const result = await remove.run(holiday.id);
      toast.success('Holiday deleted', result.affectedRequests > 0 ? `${pluralize(result.affectedRequests, 'leave request')} recalculated.` : undefined);
    } catch (error) {
      toast.error("Couldn't delete the holiday", errorMessage(error));
    }
  };

  const setYear = (value: number) => setParams(value === yearOf(today) ? {} : { year: String(value) }, { replace: true });

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Holidays"
        description={`The office holiday calendar for ${year}. Public holidays are skipped when counting leave days.`}
        actions={
          isHr && (
            <Button onClick={() => setEditor({ mode: 'create' })} icon={<Plus className="size-4" aria-hidden="true" />} data-testid="add-holiday">
              Add holiday
            </Button>
          )
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1" role="group" aria-label="Year">
          <Button variant="secondary" size="icon" onClick={() => setYear(year - 1)} aria-label="Previous year" disabled={year <= yearOf(today) - 1}>
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Button>
          <span className="min-w-16 text-center text-lg font-semibold text-ink tabular" aria-live="polite">
            {year}
          </span>
          <Button variant="secondary" size="icon" onClick={() => setYear(year + 1)} aria-label="Next year" disabled={year >= yearOf(today) + 1}>
            <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </div>
        <SegmentedControl
          label="Holiday type"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'all', label: 'All' },
            { value: 'public', label: 'Public' },
            { value: 'optional', label: 'Optional' },
          ]}
        />
        <p className="ml-auto text-sm text-ink-muted">
          {publicCount} public holidays · {weekdayPublic} fall on weekdays
        </p>
      </div>

      {holidays.initialLoading ? (
        <LoadingRegion label="Loading holidays" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <CardSkeleton key={i} lines={2} />
          ))}
        </LoadingRegion>
      ) : !holidays.data ? (
        <ErrorState error={holidays.error} onRetry={holidays.reload} />
      ) : list.length === 0 ? (
        <Card padded={false}>
          <EmptyState
            icon={<PartyPopper className="size-6" aria-hidden="true" />}
            title={`No ${kind === 'all' ? '' : `${kind} `}holidays for ${year}`}
            description={isHr ? 'Add the holidays your office observes this year.' : 'HR has not published holidays for this year yet.'}
            action={
              isHr && (
                <Button onClick={() => setEditor({ mode: 'create' })} icon={<Plus className="size-4" aria-hidden="true" />}>
                  Add holiday
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="holiday-list">
          {byMonth.map(([month, items]) => (
            <Card key={month} aria-labelledby={`month-${month}`} className="!p-0">
              <h2 id={`month-${month}`} className="border-b border-line px-5 py-3 text-sm font-semibold text-ink">
                {MONTH_NAMES[month]}
                <span className="ml-2 font-normal text-ink-subtle">{items.length}</span>
              </h2>
              <ul className="divide-y divide-line">
                {items.map((holiday) => {
                  const past = holiday.date < today;
                  const weekend = isWeekendISO(holiday.date);
                  return (
                    // Past holidays are shown with a neutral date tile and a "passed" note. Not with opacity:
                    // fading the whole row pulled every text colour in it below 4.5:1 (WCAG 1.4.3).
                    <li key={holiday.id} className="group flex items-center gap-3 px-5 py-3" data-testid="holiday-row" data-past={past || undefined}>
                      <span
                        className={cx(
                          'grid size-11 shrink-0 place-items-center rounded-xl',
                          past ? 'bg-surface-2 text-ink-muted ring-1 ring-inset ring-line' : HOLIDAY_TONE[holiday.kind].tile,
                        )}
                      >
                        <span className="text-center leading-none">
                          <span className="block text-[10px] font-semibold uppercase">{formatDate(holiday.date, 'EEE')}</span>
                          <span className="block text-base font-bold tabular">{formatDate(holiday.date, 'd')}</span>
                        </span>
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className={cx('truncate text-sm font-medium', past ? 'text-ink-muted' : 'text-ink')}>{holiday.name}</p>
                        <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                          {HOLIDAY_KIND_META[holiday.kind].label}
                          {weekend && <span>· weekend</span>}
                          {past && <span>· passed</span>}
                          {next?.id === holiday.id && (
                            <Badge tone="brand" className="text-[11px]">
                              Next · {relativeDayLabel(holiday.date, today)}
                            </Badge>
                          )}
                        </p>
                      </div>
                      {isHr && (
                        // Always full strength: icons dimmed to 60% fell below the 3:1 non-text minimum (WCAG 1.4.11).
                        <div className="flex shrink-0 gap-0.5">
                          <Button variant="ghost" size="icon-sm" onClick={() => setEditor({ mode: 'edit', holiday })} aria-label={`Edit ${holiday.name}`} data-testid="edit-holiday">
                            <Pencil className="size-4" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => onDelete(holiday)}
                            aria-label={`Delete ${holiday.name}`}
                            className="hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-400/10 dark:hover:text-red-300"
                            data-testid="delete-holiday"
                          >
                            <Trash className="size-4" aria-hidden="true" />
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          ))}
        </div>
      )}

      <p className="mt-6 flex items-start gap-2 text-xs text-ink-muted">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        The sample list follows the Government of India (DoPT) holidays for central government offices in Delhi. State and
        company lists differ, so HR can edit them.
      </p>

      {isHr && <HolidayEditor state={editor} onClose={() => setEditor(null)} />}
    </div>
  );
}
