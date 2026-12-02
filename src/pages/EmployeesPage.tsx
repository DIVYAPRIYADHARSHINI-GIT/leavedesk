import { useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Download, Pencil, Save, Settings, Users } from 'lucide-react';
import type { Employee, EmployeeBalances, LeaveBalance, LeavePolicy, LeaveTypeId } from '../types';
import { LEAVE_TYPES } from '../types';
import { api, errorMessage, isApiError } from '../services';
import { useApi, useMutation } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useDirectory } from '../context/DirectoryContext';
import { formatDate, formatRelative, todayISO, yearOf } from '../lib/dates';
import { cx } from '../lib/cx';
import { TYPE_TONES } from '../lib/colors';
import { downloadCsv, toCsv } from '../lib/csv';
import { formatNumber } from '../lib/format';
import { LEAVE_TYPE_META, ROLE_META } from '../lib/leaveMeta';
import { Avatar } from '../components/ui/Avatar';
import { Badge, TypeDot } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardHeader } from '../components/ui/Card';
import { Drawer } from '../components/ui/Dialog';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { Field, Input, SearchInput, Select, Switch } from '../components/ui/Field';
import { PageHeader } from '../components/ui/PageHeader';
import { CardSkeleton, LoadingRegion, TableSkeleton } from '../components/ui/Skeleton';
import { Table, type Column } from '../components/ui/Table';
import { useToast } from '../components/ui/Toast';

interface Row {
  employee: Employee;
  teamName: string;
  balances: Map<LeaveTypeId, LeaveBalance>;
}

function BalanceCell({ balance }: { balance: LeaveBalance | undefined }) {
  if (!balance) return <span className="text-ink-subtle">—</span>;
  const share = balance.entitled > 0 ? balance.available / balance.entitled : 0;
  return (
    <div className="min-w-24">
      <p className="text-sm text-ink tabular">
        <span className="font-semibold">{formatNumber(balance.available)}</span>
        <span className="text-ink-muted"> / {formatNumber(balance.entitled)}</span>
      </p>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
        <div className={cx('h-full rounded-full', share < 0.15 ? 'bg-red-500' : TYPE_TONES[balance.type].dot)} style={{ width: `${Math.max(0, Math.min(100, share * 100))}%` }} />
      </div>
    </div>
  );
}

function BalanceEditor({ row, year, onClose }: { row: Row | null; year: number; onClose: () => void }) {
  if (!row) return <Drawer open={false} onClose={onClose} title="">{null}</Drawer>;
  // Keyed per employee so the form state starts from their current balances every time.
  return <BalanceEditorForm key={row.employee.id} row={row} year={year} onClose={onClose} />;
}

function BalanceEditorForm({ row, year, onClose }: { row: Row; year: number; onClose: () => void }) {
  const toast = useToast();
  const [values, setValues] = useState<Record<LeaveTypeId, string>>(() => ({
    casual: String(row.balances.get('casual')?.entitled ?? 0),
    sick: String(row.balances.get('sick')?.entitled ?? 0),
    earned: String(row.balances.get('earned')?.entitled ?? 0),
  }));
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const history = useApi(() => api.balances.listAdjustments(row.employee.id), [row.employee.id]);
  const save = useMutation((employeeId: string, entitlements: Partial<Record<LeaveTypeId, number>>, text: string) =>
    api.balances.update(employeeId, year, { entitlements, note: text }),
  );

  const changes: Partial<Record<LeaveTypeId, number>> = {};
  for (const type of LEAVE_TYPES) {
    const value = Number(values[type]);
    if (values[type] !== '' && Number.isFinite(value) && value !== row.balances.get(type)?.entitled) changes[type] = value;
  }
  const dirty = Object.keys(changes).length > 0;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const local: Record<string, string> = {};
    for (const type of LEAVE_TYPES) {
      const value = Number(values[type]);
      const balance = row.balances.get(type);
      if (values[type] === '' || !Number.isFinite(value) || value < 0 || value > 365 || Math.round(value * 2) !== value * 2) {
        local[type] = 'Enter 0 to 365, in half days.';
      } else if (balance && value < balance.used + balance.pending) {
        local[type] = `Can't go below ${formatNumber(balance.used + balance.pending)} (already approved or pending).`;
      }
    }
    if (note.trim().length < 3) local.note = 'Add a short note explaining the change.';
    if (!dirty) local.form = 'Change at least one balance.';
    setErrors(local);
    if (Object.keys(local).length > 0) return;
    try {
      await save.run(row.employee.id, changes, note.trim());
      toast.success('Balances updated', `${row.employee.name} has been notified.`);
      onClose();
    } catch (error) {
      if (isApiError(error) && Object.keys(error.fieldErrors).length > 0) setErrors(error.fieldErrors);
      else toast.error("Couldn't update balances", errorMessage(error));
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      dismissible={!save.pending}
      title={`Edit balances · ${row.employee.name}`}
      description={`${row.employee.designation} · ${row.teamName} · ${year}`}
      testId="balance-editor"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.pending}>
            Cancel
          </Button>
          <Button type="submit" form="balance-form" loading={save.pending} icon={<Save className="size-4" aria-hidden="true" />} data-testid="save-balances">
            Save balances
          </Button>
        </>
      }
    >
      <form id="balance-form" onSubmit={onSubmit} noValidate className="space-y-5">
        <p className="text-sm text-ink-muted">
          Set the total days each person is entitled to this year. The difference from the policy is saved as an adjustment, with your
          note, and the employee is notified.
        </p>
        {LEAVE_TYPES.map((type) => {
          const balance = row.balances.get(type);
          const next = Number(values[type]);
          const delta = balance && Number.isFinite(next) ? next - balance.entitled : 0;
          return (
            <div key={type} className="rounded-xl border border-line p-4">
              <div className="flex items-start justify-between gap-3">
                <Field
                  label={
                    <span className="flex items-center gap-2">
                      <TypeDot type={type} />
                      {LEAVE_TYPE_META[type].label}
                    </span>
                  }
                  error={errors[type]}
                  className="w-40"
                >
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={365}
                    step={0.5}
                    value={values[type]}
                    onChange={(event) => setValues({ ...values, [type]: event.target.value })}
                    data-testid={`entitlement-${type}`}
                  />
                </Field>
                {delta !== 0 && Number.isFinite(delta) && (
                  <Badge tone={delta > 0 ? 'success' : 'danger'} className="mt-8">
                    {delta > 0 ? '+' : ''}
                    {formatNumber(delta)} days
                  </Badge>
                )}
              </div>
              {balance && (
                <p className="mt-2 text-xs text-ink-muted tabular">
                  Policy {formatNumber(balance.quota)} · carried {formatNumber(balance.carriedForward)} · adjustments {balance.adjustment >= 0 ? '+' : ''}
                  {formatNumber(balance.adjustment)} · used {formatNumber(balance.used)} · pending {formatNumber(balance.pending)}
                </p>
              )}
            </div>
          );
        })}
        <Field label="Note" required error={errors.note} hint="Shown to the employee, e.g. 'Comp-off for weekend release'.">
          <Input value={note} maxLength={200} onChange={(event) => setNote(event.target.value)} placeholder="Reason for the change" data-testid="balance-note" />
        </Field>
        {errors.form && (
          <p className="text-sm font-medium text-red-700 dark:text-red-300" role="alert">
            {errors.form}
          </p>
        )}
      </form>
      <section className="mt-8" aria-labelledby="adjustments-heading">
        <h3 id="adjustments-heading" className="mb-3 text-sm font-semibold text-ink">
          Adjustment history
        </h3>
        {history.initialLoading ? (
          <CardSkeleton lines={2} />
        ) : (history.data ?? []).length === 0 ? (
          <p className="text-sm text-ink-muted">No manual adjustments yet.</p>
        ) : (
          <ul className="space-y-2">
            {(history.data ?? []).map((adjustment) => (
              <li key={adjustment.id} className="rounded-lg bg-surface-2 px-3 py-2 text-sm">
                <p className="text-ink">
                  <span className={cx('font-semibold tabular', adjustment.delta > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300')}>
                    {adjustment.delta > 0 ? '+' : ''}
                    {formatNumber(adjustment.delta)}
                  </span>{' '}
                  {LEAVE_TYPE_META[adjustment.type].label.toLowerCase()} · {adjustment.year}
                </p>
                <p className="text-xs text-ink-muted">
                  {adjustment.note} · {formatRelative(adjustment.at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Drawer>
  );
}

function PolicySettings() {
  const policies = useApi(() => api.policies.list(), []);
  if (policies.initialLoading) return <CardSkeleton lines={6} />;
  if (!policies.data) return <ErrorState error={policies.error} onRetry={policies.reload} />;
  // Keyed by the saved policy so the form resets to it after a save (or a change in another tab).
  return <PolicyForm key={JSON.stringify(policies.data)} saved={policies.data} />;
}

function PolicyForm({ saved }: { saved: LeavePolicy[] }) {
  const toast = useToast();
  const save = useMutation((next: LeavePolicy[]) => api.policies.update(next));
  const [draft, setDraft] = useState<LeavePolicy[]>(() => saved.map((p) => ({ ...p })));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const patch = (type: LeaveTypeId, change: Partial<LeavePolicy>) => setDraft((list) => list.map((p) => (p.type === type ? { ...p, ...change } : p)));

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const local: Record<string, string> = {};
    for (const policy of draft) {
      if (!Number.isInteger(policy.yearlyQuota) || policy.yearlyQuota < 0 || policy.yearlyQuota > 60) local[`${policy.type}.yearlyQuota`] = 'Enter 0 to 60 whole days.';
      if (!Number.isInteger(policy.carryForwardCap) || policy.carryForwardCap < 0 || policy.carryForwardCap > 60) local[`${policy.type}.carryForwardCap`] = 'Enter 0 to 60 whole days.';
    }
    setErrors(local);
    if (Object.keys(local).length > 0) return;
    try {
      await save.run(draft);
      toast.success('Leave policy saved', 'Balances for everyone have been recalculated.');
    } catch (error) {
      if (isApiError(error)) setErrors(error.fieldErrors);
      toast.error("Couldn't save the policy", errorMessage(error));
    }
  };

  return (
    <Card aria-labelledby="policy-heading">
      <CardHeader
        id="policy-heading"
        title="Leave policy"
        description="Yearly quota per leave type, and whether unused days carry into next year."
        icon={<Settings className="size-4" aria-hidden="true" />}
      />
      <form onSubmit={onSubmit} noValidate data-testid="policy-form">
        <div className="grid gap-4 lg:grid-cols-3">
          {draft.map((policy) => (
            <fieldset key={policy.type} className="rounded-xl border border-line p-4">
              <legend className="sr-only">{policy.name}</legend>
              <div className="mb-4 flex items-center gap-2">
                <TypeDot type={policy.type} />
                <span className="text-sm font-semibold text-ink">{policy.name}</span>
              </div>
              <Field label="Yearly quota (days)" error={errors[`${policy.type}.yearlyQuota`]}>
                <Input
                  type="number"
                  min={0}
                  max={60}
                  step={1}
                  value={Number.isNaN(policy.yearlyQuota) ? '' : policy.yearlyQuota}
                  onChange={(event) => patch(policy.type, { yearlyQuota: event.target.value === '' ? Number.NaN : Number(event.target.value) })}
                  data-testid={`quota-${policy.type}`}
                />
              </Field>
              <div className="mt-4">
                <Switch
                  label="Carry forward"
                  description="Unused days move to next year"
                  checked={policy.carryForward}
                  onChange={(carryForward) => patch(policy.type, { carryForward })}
                />
              </div>
              <Field label="Carry forward cap (days)" error={errors[`${policy.type}.carryForwardCap`]} className={cx('mt-4 transition-opacity', !policy.carryForward && 'opacity-50')}>
                <Input
                  type="number"
                  min={0}
                  max={60}
                  step={1}
                  disabled={!policy.carryForward}
                  value={Number.isNaN(policy.carryForwardCap) ? '' : policy.carryForwardCap}
                  onChange={(event) => patch(policy.type, { carryForwardCap: event.target.value === '' ? Number.NaN : Number(event.target.value) })}
                />
              </Field>
            </fieldset>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {dirty && <span className="mr-auto text-sm text-amber-800 dark:text-amber-300">You have unsaved changes</span>}
          <Button variant="secondary" disabled={!dirty || save.pending} onClick={() => setDraft(saved.map((p) => ({ ...p })))}>
            Discard
          </Button>
          <Button type="submit" disabled={!dirty} loading={save.pending} icon={<Save className="size-4" aria-hidden="true" />} data-testid="save-policy">
            Save policy
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function EmployeesPage() {
  useDocumentTitle('Employees & balances');
  const { employees, teams, teamById, nameOf } = useDirectory();
  const [params, setParams] = useSearchParams();
  const year = yearOf(todayISO());
  const all = useApi(() => api.balances.listAll(year), [year]);
  const [query, setQuery] = useState('');
  const team = params.get('team') ?? 'all';
  const [editing, setEditing] = useState<string | null>(null);

  const rows: Row[] = useMemo(() => {
    const byEmployee = new Map<string, EmployeeBalances>((all.data ?? []).map((entry) => [entry.employeeId, entry]));
    return employees.map((employee) => ({
      employee,
      teamName: teamById.get(employee.teamId)?.name ?? '—',
      balances: new Map((byEmployee.get(employee.id)?.balances ?? []).map((b) => [b.type, b])),
    }));
  }, [employees, all.data, teamById]);

  const filtered = rows.filter((row) => {
    if (team !== 'all' && row.employee.teamId !== team) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [row.employee.name, row.employee.code, row.employee.email, row.employee.designation, row.teamName].join(' ').toLowerCase().includes(q);
  });

  const editingRow = editing ? (rows.find((row) => row.employee.id === editing) ?? null) : null;

  const exportCsv = () => {
    const header = ['Employee code', 'Name', 'Email', 'Team', 'Designation', 'Manager', ...LEAVE_TYPES.flatMap((t) => [`${LEAVE_TYPE_META[t].short} entitled`, `${LEAVE_TYPE_META[t].short} used`, `${LEAVE_TYPE_META[t].short} pending`, `${LEAVE_TYPE_META[t].short} available`])];
    const body = filtered.map((row) => [
      row.employee.code,
      row.employee.name,
      row.employee.email,
      row.teamName,
      row.employee.designation,
      row.employee.managerId ? nameOf(row.employee.managerId) : '',
      ...LEAVE_TYPES.flatMap((t) => {
        const b = row.balances.get(t);
        return [b?.entitled ?? 0, b?.used ?? 0, b?.pending ?? 0, b?.available ?? 0];
      }),
    ]);
    downloadCsv(`LeaveDesk_Balances_${year}.csv`, toCsv(header, body));
  };

  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: 'Employee',
      sortValue: (row) => row.employee.name,
      cell: (row) => (
        <div className="flex min-w-48 items-center gap-3">
          <Avatar name={row.employee.name} id={row.employee.id} size="sm" />
          <div className="min-w-0">
            <p className="truncate font-medium text-ink">{row.employee.name}</p>
            <p className="truncate text-xs text-ink-muted">
              {row.employee.code} · {row.employee.designation}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'team',
      header: 'Team',
      hideBelow: 'lg',
      sortValue: (row) => row.teamName,
      cell: (row) => (
        <div>
          <p className="text-ink">{row.teamName}</p>
          {row.employee.role !== 'employee' && <p className="text-xs text-ink-muted">{ROLE_META[row.employee.role].label}</p>}
        </div>
      ),
    },
    ...LEAVE_TYPES.map<Column<Row>>((type) => ({
      key: type,
      header: LEAVE_TYPE_META[type].short,
      headerLabel: `${LEAVE_TYPE_META[type].label} available of entitled`,
      sortValue: (row) => row.balances.get(type)?.available ?? 0,
      cell: (row) => <BalanceCell balance={row.balances.get(type)} />,
    })),
    {
      key: 'joined',
      header: 'Joined',
      hideBelow: 'lg',
      sortValue: (row) => row.employee.joinedOn,
      cell: (row) => <span className="text-ink-muted">{formatDate(row.employee.joinedOn, 'MMM yyyy')}</span>,
    },
    {
      key: 'edit',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (row) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={(event) => {
            event.stopPropagation();
            setEditing(row.employee.id);
          }}
          icon={<Pencil className="size-4" aria-hidden="true" />}
          aria-label={`Edit balances for ${row.employee.name}`}
          data-testid="edit-balance"
        >
          <span className="hidden xl:inline">Edit</span>
        </Button>
      ),
    },
  ];

  return (
    <div className="animate-fade-in space-y-8">
      <div>
        <PageHeader
          title="Employees & balances"
          description={`Everyone's leave balance for ${year}. Select a person to adjust their entitlement.`}
          actions={
            <Button variant="secondary" onClick={exportCsv} icon={<Download className="size-4" aria-hidden="true" />} disabled={!all.data}>
              Export CSV
            </Button>
          }
        />
        <div className="mb-4 flex flex-col gap-3 sm:flex-row">
          <SearchInput value={query} onChange={setQuery} label="Search employees" placeholder="Search by name, code, email or role" className="sm:max-w-sm sm:flex-1" />
          <div className="sm:w-56">
            <label htmlFor="employee-team" className="sr-only">
              Team
            </label>
            <Select id="employee-team" value={team} onChange={(event) => setParams(event.target.value === 'all' ? {} : { team: event.target.value }, { replace: true })}>
              <option value="all">All teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </div>
          <p className="text-sm text-ink-muted sm:ml-auto sm:self-center" aria-live="polite">
            {filtered.length} of {rows.length} people
          </p>
        </div>
        {all.initialLoading || employees.length === 0 ? (
          <LoadingRegion label="Loading employees">
            <TableSkeleton rows={8} columns={6} />
          </LoadingRegion>
        ) : !all.data ? (
          <ErrorState error={all.error} onRetry={all.reload} />
        ) : (
          <Table
            caption={`Employee leave balances for ${year}`}
            columns={columns}
            rows={filtered}
            rowKey={(row) => row.employee.id}
            onRowClick={(row) => setEditing(row.employee.id)}
            initialSort={{ key: 'name', direction: 'asc' }}
            testId="employees-table"
            empty={<EmptyState icon={<Users className="size-6" aria-hidden="true" />} title="No one matches" description="Try a different name or team." />}
            mobileCard={(row) => (
              <button type="button" className="w-full px-4 py-3.5 text-left hover:bg-surface-2" onClick={() => setEditing(row.employee.id)}>
                <span className="flex items-center gap-3">
                  <Avatar name={row.employee.name} id={row.employee.id} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink">{row.employee.name}</span>
                    <span className="block truncate text-xs text-ink-muted">
                      {row.teamName} · {row.employee.designation}
                    </span>
                  </span>
                  <Pencil className="size-4 text-ink-subtle" aria-hidden="true" />
                </span>
                <span className="mt-3 grid grid-cols-3 gap-2">
                  {LEAVE_TYPES.map((type) => (
                    <span key={type} className="rounded-lg bg-surface-2 px-2 py-1.5">
                      <span className="block text-[11px] text-ink-muted">{LEAVE_TYPE_META[type].short}</span>
                      <span className="block text-sm font-semibold text-ink tabular">
                        {formatNumber(row.balances.get(type)?.available ?? 0)}
                        <span className="font-normal text-ink-muted"> / {formatNumber(row.balances.get(type)?.entitled ?? 0)}</span>
                      </span>
                    </span>
                  ))}
                </span>
              </button>
            )}
          />
        )}
      </div>

      <PolicySettings />

      <BalanceEditor row={editingRow} year={year} onClose={() => setEditing(null)} />
    </div>
  );
}
