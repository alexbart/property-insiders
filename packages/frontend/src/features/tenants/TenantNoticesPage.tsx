import { refreshWorkflowNotifications } from '@/components/sidebar/WorkflowNotifications';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { downloadPdf } from '@/lib/download-pdf';
import { apiClient } from '@/lib/api';

type Notice = {
  id: string;
  leaseId: string;
  lease: { reference: string };
  receivedOn: string;
  moveOutOn: string;
  status: 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'WITHDRAWN';
  message: string | null;
};
type Inbox = {
  notices: Notice[];
  hasMore: boolean;
  earliestMoveOutOn?: string;
  leases?: Array<{ id: string; reference: string }>;
};

const statusLabel = {
  SUBMITTED: 'Awaiting review',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
};
const control = 'rounded border px-3 py-2 dark:bg-slate-900';

export function TenantNoticesPage({ staff = false }: { staff?: boolean }) {
  const endpoint = staff ? '/admin/tenant-notices' : '/tenant/notices';

  const [page, setPage] = useState(1);
  const [leaseId, setLeaseId] = useState('');
  const moveOutInput = useRef<HTMLInputElement>(null);
  const [review, setReview] = useState<{
    id: string;
    status: 'ACCEPTED' | 'REJECTED';
  }>();
  const [message, setMessage] = useState('');
  const [feedback, setFeedback] = useState('');
  const [inbox, setInbox] = useState<Inbox>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    void apiClient
      .get<Inbox>(endpoint, { params: { page } })
      .then(
        ({ data }) => {
          if (current) setInbox(data);
        },
        () => {
          if (current) {
            setInbox(undefined);
            setError('Could not load notices.');
          }
        },
      )
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [endpoint, page, refresh]);

  async function save(suffix: string, body?: object) {
    setFeedback('');
    setError('');
    setSaving(true);
    try {
      await apiClient.post(endpoint + suffix, body);
      refreshWorkflowNotifications();
      setReview(undefined);
      setMessage('');
      if (moveOutInput.current) moveOutInput.current.value = '';
      setFeedback('Notice saved.');
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not save notice.',
      );
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const moveOutOn = moveOutInput.current?.value;
    if (!moveOutOn) return;
    void save('', { leaseId, moveOutOn });
  }

  return (
    <section className="space-y-5">
      <header>
        <h1 className="text-2xl font-semibold">
          {staff ? 'Tenant notices' : 'My move-out notices'}
        </h1>
        <p>
          Move-out dates must be at least 30 calendar days after submission,
          using EAT.
        </p>
      </header>
      {!staff && Boolean(inbox?.leases?.length) && (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1">
            Lease
            <select
              className={control}
              value={leaseId}
              onChange={(event) => setLeaseId(event.target.value)}
              required
            >
              <option value="">Select lease</option>
              {inbox?.leases?.map((lease) => (
                <option key={lease.id} value={lease.id}>
                  {lease.reference}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            Requested move-out date
            <input
              className={control}
              type="date"
              min={inbox?.earliestMoveOutOn?.slice(0, 10)}
              ref={moveOutInput}
              required
            />
          </label>
          <button className={control} disabled={saving}>
            Submit notice
          </button>
        </form>
      )}
      {loading && <p role="status">Loading notices…</p>}

      {error && <p role="alert">{error}</p>}
      {feedback && !error && <p role="status">{feedback}</p>}
      {inbox && !inbox.notices.length && <p>No notices on this page.</p>}
      {inbox?.notices.map((notice) => (
        <article key={notice.id} className="space-y-2 rounded border p-4">
          <h2 className="font-semibold">
            {notice.lease.reference} · {statusLabel[notice.status]}
          </h2>
          <p>
            Received {notice.receivedOn.slice(0, 10)} · Requested move-out{' '}
            {notice.moveOutOn.slice(0, 10)}
          </p>
          <button className={control} type="button" onClick={() => {
            setError('');
            void downloadPdf(endpoint + '/' + notice.id + '/pdf', 'tenant-notice-' + notice.id + '.pdf')
              .catch(() => setError('Could not download the notice PDF.'));
          }}>
            Download PDF
          </button>
          {notice.message && <p>{notice.message}</p>}
          {staff && notice.status === 'ACCEPTED' && (
            <p>
              Arrange the exit inspection and complete the lease closeout
              separately.{' '}
              <Link className="underline" to={'/leases/' + notice.leaseId}>
                Open lease
              </Link>
            </p>
          )}
          {notice.status === 'SUBMITTED' &&
            (staff ? (
              <div className="flex gap-2">
                <button
                  className={control}
                  onClick={() => {
                    setMessage('');
                    setReview({ id: notice.id, status: 'ACCEPTED' });
                  }}
                >
                  Accept
                </button>
                <button
                  className={control}
                  onClick={() => {
                    setMessage('');
                    setReview({ id: notice.id, status: 'REJECTED' });
                  }}
                >
                  Reject
                </button>
              </div>
            ) : (
              <button
                className={control}
                disabled={saving}
                onClick={() => {
                  void save('/' + notice.id + '/withdraw');
                }}
              >
                Withdraw notice
              </button>
            ))}
          {review &&
            review.id === notice.id &&
            notice.status === 'SUBMITTED' && (
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setFeedback('');
                  void save('/' + notice.id + '/decision', {
                    status: review.status,
                    message,
                  });
                }}
              >
                <label className="grid gap-1">
                  Message to tenant
                  <textarea
                    className={control}
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    maxLength={1000}
                    required
                  />
                </label>
                <button className={control} disabled={saving}>
                  {review.status === 'ACCEPTED'
                    ? 'Confirm acceptance'
                    : 'Confirm rejection'}
                </button>
              </form>
            )}
        </article>
      ))}
      <div className="flex gap-2">
        <button
          className={control}
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
        >
          Previous
        </button>
        <button
          className={control}
          disabled={!inbox?.hasMore}
          onClick={() => setPage(page + 1)}
        >
          Next
        </button>
      </div>
    </section>
  );
}
