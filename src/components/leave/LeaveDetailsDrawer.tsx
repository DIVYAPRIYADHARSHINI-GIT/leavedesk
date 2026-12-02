import { CalendarDays, FileText, Hash, Paperclip, UserCheck } from 'lucide-react';
import type { LeaveRequest } from '../../types';
import { useDirectory } from '../../context/DirectoryContext';
import { formatDateRange, formatDateTime } from '../../lib/dates';
import { formatFileSize } from '../../lib/format';
import { HALF_DAY_META } from '../../lib/leaveMeta';
import { describeDays } from '../../lib/leaveRules';
import { Avatar } from '../ui/Avatar';
import { StatusBadge, TypeBadge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Drawer } from '../ui/Dialog';
import { LeaveTimeline } from './LeaveTimeline';

export interface LeaveDetailsDrawerProps {
  request: LeaveRequest | null;
  open: boolean;
  onClose: () => void;
  onCancelRequest?: (request: LeaveRequest) => void;
  cancelling?: boolean;
  showEmployee?: boolean;
}

export function LeaveDetailsDrawer({ request, open, onClose, onCancelRequest, cancelling, showEmployee = false }: LeaveDetailsDrawerProps) {
  const { employeeById, nameOf } = useDirectory();
  const employee = request ? employeeById.get(request.employeeId) : undefined;

  return (
    <Drawer
      open={open && request !== null}
      onClose={onClose}
      title={request ? `Leave request ${request.id}` : 'Leave request'}
      description={request ? `Applied ${formatDateTime(request.appliedAt)}` : undefined}
      testId="leave-details"
      footer={
        request && (
          <>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            {request.status === 'pending' && onCancelRequest && (
              <Button variant="danger" onClick={() => onCancelRequest(request)} loading={cancelling} data-testid="drawer-cancel">
                Cancel request
              </Button>
            )}
          </>
        )
      }
    >
      {request && (
        <div className="space-y-6">
          {showEmployee && employee && (
            <div className="flex items-center gap-3 rounded-xl bg-surface-2 p-3">
              <Avatar name={employee.name} id={employee.id} />
              <div>
                <p className="text-sm font-semibold text-ink">{employee.name}</p>
                <p className="text-xs text-ink-muted">{employee.designation}</p>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={request.status} />
            <TypeBadge type={request.type} />
          </div>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-line p-3.5 sm:col-span-2">
              <dt className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-ink-subtle">
                <CalendarDays className="size-3.5" aria-hidden="true" />
                Dates
              </dt>
              <dd className="mt-1.5 text-[15px] font-semibold text-ink">{formatDateRange(request.from, request.to, true)}</dd>
              <dd className="mt-0.5 text-sm text-ink-muted">
                {describeDays(request.days)}
                {request.halfDay && ` · ${HALF_DAY_META[request.halfDay].label} (${HALF_DAY_META[request.halfDay].hours})`}
                {!request.halfDay && request.workingDates.length > 0 && ' (working days only)'}
              </dd>
            </div>
            <div className="rounded-xl border border-line p-3.5">
              <dt className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-ink-subtle">
                <UserCheck className="size-3.5" aria-hidden="true" />
                Approver
              </dt>
              <dd className="mt-1.5 text-sm font-medium text-ink">{request.approverId ? nameOf(request.approverId) : 'HR'}</dd>
            </div>
            <div className="rounded-xl border border-line p-3.5">
              <dt className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-ink-subtle">
                <Hash className="size-3.5" aria-hidden="true" />
                Reference
              </dt>
              <dd className="mt-1.5 text-sm font-medium text-ink tabular">{request.id}</dd>
            </div>
            <div className="rounded-xl border border-line p-3.5 sm:col-span-2">
              <dt className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-ink-subtle">
                <FileText className="size-3.5" aria-hidden="true" />
                Reason
              </dt>
              <dd className="mt-1.5 whitespace-pre-line text-sm text-ink">{request.reason}</dd>
            </div>
            {request.attachment && (
              <div className="rounded-xl border border-line p-3.5 sm:col-span-2">
                <dt className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-ink-subtle">
                  <Paperclip className="size-3.5" aria-hidden="true" />
                  Attachment
                </dt>
                <dd className="mt-1.5 flex items-center justify-between gap-2 text-sm">
                  <span className="truncate font-medium text-ink">{request.attachment.name}</span>
                  <span className="shrink-0 text-xs text-ink-muted">{formatFileSize(request.attachment.size)} · stored in demo only</span>
                </dd>
              </div>
            )}
          </dl>
          <section aria-labelledby="timeline-heading">
            <h3 id="timeline-heading" className="mb-4 text-sm font-semibold text-ink">
              Approval timeline
            </h3>
            <LeaveTimeline request={request} />
          </section>
        </div>
      )}
    </Drawer>
  );
}
