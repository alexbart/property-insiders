import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { downloadPdf } from '@/lib/download-pdf';
import { apiClient } from '@/lib/api';
import { prepareEvidencePhoto } from '@/lib/prepare-evidence-photo';
import { message } from './api';

type Report = { id: string; reference: string; description: string; recorder: string; recordedAt: string };
type ReportPage = { reports: Report[]; hasMore: boolean };
const recordedTime = new Intl.DateTimeFormat('en-KE', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi',
});

function EvidencePhoto({ url }: { url: string }) {
  const [opened, setOpened] = useState(false);
  const [image, setImage] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    let preview = '';
    void apiClient.get<Blob>(url, { responseType: 'blob', signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        preview = URL.createObjectURL(data);
        setImage(preview);
      }).catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [opened, url]);

  if (!opened) return <Button variant="outline" onClick={() => setOpened(true)}>View evidence photo</Button>;
  if (failed) return <p role="alert">Could not load the evidence photo.</p>;
  return image ? <img src={image} alt="Damage report evidence" className="max-h-96 max-w-full rounded-lg" />
    : <p role="status">Loading evidence…</p>;
}

export function LeaseDamageReports({ leaseId, canRecord }: { leaseId: string; canRecord: boolean }) {
  const [data, setData] = useState<ReportPage>();
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [pdfError, setPdfError] = useState('');
  const [notice, setNotice] = useState('');
  const base = '/leases/' + encodeURIComponent(leaseId) + '/damage-reports';

  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    setLoadError('');
    void apiClient.get<ReportPage>(base, { params: { page }, signal: controller.signal })
      .then(({ data: value }) => { if (!controller.signal.aborted) setData(value); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setLoadError(message(cause)); });
    return () => controller.abort();
  }, [base, page, revision]);

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRecord || busy) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const photoInput = form.elements.namedItem('photo');
    const file = photoInput instanceof HTMLInputElement ? photoInput.files?.[0] : undefined;
    if (!(file instanceof File) || !file.size) return;
    setBusy(true);
    setNotice('');
    setSaveError('');
    try {
      await apiClient.post(base, { description: values.get('description'), photo: await prepareEvidencePhoto(file) });
      form.reset();
      setNotice('Damage report recorded.');
      setPage(1);
      refresh((value) => value + 1);
    } catch (cause) {
      setSaveError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return <section className="space-y-4" aria-label="Lease damage reports">
    <h2 className="text-xl font-semibold">Damage reports</h2>
    {canRecord && <form onSubmit={record} className="grid max-w-xl gap-3 rounded-lg border p-4">
      <p>The tenant can see this description and photo.</p>
      <label className="grid gap-1">
        Damage description
        <textarea className="rounded border p-2" name="description" required minLength={3} maxLength={2000} rows={3} disabled={busy} />
      </label>
      <label className="grid gap-1">
        Evidence photo
        <input type="file" name="photo" accept="image/jpeg,image/png,image/webp" required disabled={busy} />
      </label>
      <Button type="submit" disabled={busy}>{busy ? 'Recording…' : 'Record damage report'}</Button>
    </form>}
    {pdfError && <p role="alert">{pdfError}</p>}
    {saveError && <p role="alert">{saveError}</p>}
    {notice && <p role="status">{notice}</p>}
    {loadError ? <p role="alert">{loadError}</p> : !data && <p role="status">Loading damage reports…</p>}
    {data?.reports.length === 0 && <p>No damage reports for this lease.</p>}
    {data?.reports.map((report) => <article key={report.id} className="space-y-2 rounded-lg border p-4">
      <p className="font-medium">{report.reference}</p>
      <p className="whitespace-pre-wrap break-words">{report.description}</p>
      <p className="text-sm">Recorded by {report.recorder} · {recordedTime.format(new Date(report.recordedAt))} (EAT)</p>
      <Button variant="outline" onClick={() => {
        setPdfError('');
        void downloadPdf(base + '/' + report.id + '/pdf', report.reference + '.pdf')
          .catch(() => setPdfError('Could not download the damage report PDF.'));
      }}>Download PDF</Button>
      <EvidencePhoto url={base + '/' + report.id + '/photo'} />
    </article>)}
    {(page > 1 || data?.hasMore) && <nav aria-label="Damage report pages" className="flex items-center gap-3">
      <Button variant="outline" disabled={page === 1 || !data} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page}</span>
      <Button variant="outline" disabled={!data?.hasMore} onClick={() => setPage(page + 1)}>Next</Button>
    </nav>}
  </section>;
}
