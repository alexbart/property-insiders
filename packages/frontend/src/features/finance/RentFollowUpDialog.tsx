import { useEffect, useState, type FormEvent } from 'react';
import { Dialog } from '@headlessui/react';
import { Button } from '@/components/ui/Button';
import { apiClient } from '@/lib/api';
import { rentCollectionsPath } from './rent-collections-config';
import {
  amount,
  employeeName,
  errorText,
  field,
  outcomeLabel,
  type CollectionRow,
  type Employee,
} from './rent-collections-model';

type HistoryRow = {
  id: string;
  createdAt: string;
  kind: string;
  actor: { fullName: string | null; email: string };
  details: {
    note?: string;
    outcome?: string;
    promisedOn?: string;
    deadline?: string;
    assigneeName?: string;
  };
};

export function RentFollowUpDialog({
  rows,
  mode,
  today,
  onClose,
  onSaved,
}: {
  rows: CollectionRow[];
  mode: 'batch' | 'reassign' | 'record' | 'history';
  today: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const row = rows[0]!;
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>();
  const [assigneeId, setAssigneeId] = useState(row.task?.assigneeId ?? '');
  const [deadline, setDeadline] = useState(
    row.task && row.task.deadline >= today ? row.task.deadline : today,
  );
  const [outcome, setOutcome] = useState('CONTACTED');
  const [promisedOn, setPromisedOn] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const assigning = mode === 'batch' || mode === 'reassign';
  const followUp =
    rentCollectionsPath + '/follow-ups/' + encodeURIComponent(row.chargeId!);

  useEffect(() => {
    const controller = new AbortController();
    if (assigning) {
      void apiClient
        .get<{ rows: Employee[] }>(rentCollectionsPath + '/assignees', {
          signal: controller.signal,
        })
        .then(({ data }) => setEmployees(data.rows))
        .catch((failure: unknown) => {
          if (!controller.signal.aborted) setError(errorText(failure));
        });
    }
    if (mode !== 'batch') {
      void apiClient
        .get<{ rows: HistoryRow[] }>(followUp + '/history', {
          signal: controller.signal,
        })
        .then(({ data }) => setHistory(data.rows))
        .catch((failure: unknown) => {
          if (!controller.signal.aborted) setError(errorText(failure));
        });
    }
    return () => controller.abort();
  }, [assigning, followUp, mode]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (mode === 'batch') {
        const { data } = await apiClient.post<{
          assigned: number;
          alreadyAssigned: number;
        }>(rentCollectionsPath + '/follow-ups/batch', {
          chargeIds: rows.map((item) => item.chargeId),
          assigneeId,
          deadline,
        });
        onSaved(
          data.assigned +
            ' assigned' +
            (data.alreadyAssigned
              ? ', ' + data.alreadyAssigned + ' already assigned.'
              : '.'),
        );
      } else if (mode === 'reassign') {
        await apiClient.patch(followUp, {
          kind: 'REASSIGNED',
          assigneeId,
          deadline,
          revision: row.task!.revision,
        });
        onSaved('Follow-up reassigned.');
      } else if (mode === 'record') {
        await apiClient.patch(followUp, {
          kind: 'CONTACT_RECORDED',
          outcome,
          note,
          revision: row.task!.revision,
          ...(outcome === 'PROMISED' ? { promisedOn } : {}),
        });
        onSaved('Contact recorded.');
      }
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      className="relative z-50"
    >
      <div className="fixed inset-0 bg-slate-900/50" aria-hidden="true" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <Dialog.Panel className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-xl bg-white shadow-lg">
          <header className="border-b p-4">
            <Dialog.Title className="text-lg font-semibold">
              {mode === 'batch'
                ? 'Assign ' + rows.length + ' rent follow-ups'
                : mode === 'reassign'
                  ? 'Reassign follow-up'
                  : mode === 'record'
                    ? 'Record follow-up'
                    : 'Follow-up history'}
            </Dialog.Title>
          </header>
          <form
            onSubmit={(event) => void save(event)}
            className="flex min-h-0 flex-col"
          >
            <div className="space-y-4 overflow-y-auto p-4">
              <ul className="divide-y rounded-md border text-sm">
                {rows.map((item) => (
                  <li
                    key={item.chargeId}
                    className="flex justify-between gap-3 p-2"
                  >
                    <span>
                      {item.tenantName} · {item.unitReference}
                    </span>
                    <span className="whitespace-nowrap">
                      KES {amount(item.outstanding)}
                    </span>
                  </li>
                ))}
              </ul>
              {rows.some((item) => item.pendingPayment) && (
                <p className="text-sm text-amber-800">
                  A selected case has a payment awaiting verification. Check
                  with Finance before contacting the tenant.
                </p>
              )}
              {assigning && (
                <>
                  <label className="block text-sm">
                    Employee
                    <select
                      required
                      className={field}
                      value={assigneeId}
                      onChange={(e) => setAssigneeId(e.target.value)}
                    >
                      <option value="">Choose an active employee</option>
                      {employees.map((employee) => (
                        <option key={employee.id} value={employee.id}>
                          {employeeName(employee)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-sm">
                    Deadline
                    <input
                      required
                      className={field}
                      type="date"
                      min={today}
                      value={deadline}
                      onChange={(e) => setDeadline(e.target.value)}
                    />
                  </label>
                </>
              )}
              {mode === 'record' && (
                <>
                  {row.contactPhone && (
                    <p className="text-sm">
                      Tenant phone{' '}
                      <a
                        className="text-primary-700 underline"
                        href={'tel:' + row.contactPhone}
                      >
                        {row.contactPhone}
                      </a>
                    </p>
                  )}
                  <label className="block text-sm">
                    Outcome
                    <select
                      className={field}
                      value={outcome}
                      onChange={(e) => setOutcome(e.target.value)}
                    >
                      {['CONTACTED', 'PROMISED', 'DISPUTED'].map((value) => (
                        <option key={value} value={value}>
                          {outcomeLabel[value]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {outcome === 'PROMISED' && (
                    <label className="block text-sm">
                      Promised payment date
                      <input
                        required
                        className={field}
                        type="date"
                        min={today}
                        value={promisedOn}
                        onChange={(e) => setPromisedOn(e.target.value)}
                      />
                    </label>
                  )}
                  <label className="block text-sm">
                    Contact note
                    <textarea
                      required
                      className={field}
                      rows={3}
                      maxLength={1000}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                </>
              )}
              {mode !== 'batch' && (
                <section
                  className="space-y-2 text-sm"
                  aria-label="Follow-up history"
                >
                  <h3 className="font-medium">History</h3>
                  {history?.map((event) => (
                    <p key={event.id} className="border-l-2 pl-2">
                      <span className="font-medium">
                        {event.details.outcome
                          ? outcomeLabel[event.details.outcome]
                          : event.kind === 'ASSIGNED'
                            ? 'Assigned'
                            : 'Reassigned'}
                      </span>
                      {' · '}
                      {event.actor.fullName ?? event.actor.email}
                      {' · '}
                      {new Date(event.createdAt).toLocaleString('en-KE', {
                        timeZone: 'Africa/Nairobi',
                      })}
                      {event.details.deadline && (
                        <span className="block">
                          Deadline {event.details.deadline}
                          {event.details.assigneeName &&
                            ' · ' + event.details.assigneeName}
                        </span>
                      )}
                      {event.details.promisedOn && (
                        <span className="block">
                          Promised by {event.details.promisedOn}
                        </span>
                      )}
                      {event.details.note && (
                        <span className="block whitespace-pre-wrap break-words">
                          {event.details.note}
                        </span>
                      )}
                    </p>
                  ))}
                  {!history && !error && <p role="status">Loading history…</p>}
                  {history?.length === 0 && <p>No follow-up history.</p>}
                </section>
              )}
              {error && (
                <p role="alert" className="text-sm text-red-700">
                  {error}
                </p>
              )}
            </div>
            <footer className="flex shrink-0 justify-end gap-2 border-t p-4">
              <Button
                variant="secondary"
                type="button"
                disabled={busy}
                onClick={onClose}
              >
                {mode === 'history' ? 'Close' : 'Cancel'}
              </Button>
              {mode !== 'history' && (
                <Button
                  type="submit"
                  disabled={
                    busy ||
                    (assigning &&
                      !employees.some((employee) => employee.id === assigneeId))
                  }
                >
                  {busy
                    ? 'Saving…'
                    : mode === 'batch'
                      ? 'Assign batch'
                      : 'Save'}
                </Button>
              )}
            </footer>
          </form>
        </Dialog.Panel>
      </div>
    </Dialog>
  );
}
