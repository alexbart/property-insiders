import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { RegisterTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/Table';
import { useAuth } from '@/features/auth/AuthContext';
import { apiClient } from '@/lib/api';
import { downloadBlob } from '@/lib/download-pdf';

type Counts = Record<string, number>;
type Preview = { counts: Counts; issues: Array<{ location: string; message: string }> };
const uploadConfig = { headers: { 'Content-Type': 'application/octet-stream' } };

export function BulkImportPage() {
  const { hasRole } = useAuth();
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<Preview>();
  const [created, setCreated] = useState<Counts>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const format = file?.name.split('.').pop()?.toLowerCase();

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Bulk import failed');
    } finally {
      setBusy(false);
    }
  }

  async function getTemplate(type: 'xlsx' | 'csv') {
    const { data } = await apiClient.get<Blob>(`/bulk-import/template/${type}`, { responseType: 'blob' });
    downloadBlob(data, `property-insiders-import.${type}`);
  }

  async function convert() {
    if (!file) return;
    const { data } = await apiClient.post<Blob>('/bulk-import/convert', file, { ...uploadConfig, responseType: 'blob' });
    downloadBlob(data, 'property-insiders-review.xlsx');
  }

  async function validate() {
    if (!file) return;
    setPreview(undefined);
    setCreated(undefined);
    const { data } = await apiClient.post<Preview>(`/bulk-import/preview/${format}`, file, uploadConfig);
    setPreview(data);
  }

  async function apply() {
    if (!file || !preview || preview.issues.length || created) return;
    const { data } = await apiClient.post<{ counts: Counts }>(`/bulk-import/apply/${format}`, file, uploadConfig);
    setCreated(data.counts);
  }

  if (!hasRole('ADMIN')) return <p>Administrator access is required.</p>;

  return (
    <main className="space-y-6">
      <Link to="/properties" className="underline">Back to properties</Link>
      <h1 className="text-2xl font-bold">Bulk import</h1>
      <p>Download a template or convert a legacy plot workbook. Review the completed file before importing. Leases are created as drafts.</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void run(() => getTemplate('xlsx'))}>Download Excel template</Button>
        <Button disabled={busy} onClick={() => void run(() => getTemplate('csv'))}>Download CSV template</Button>
      </div>
      <p className="text-sm">Use a unique key for each property, landlord, unit and tenant. Refer to those keys in related rows. For CSV, enter the Excel tab name in the sheet column. Use YYYY-MM-DD for dates and keep phone and ID columns as text.</p>
      <div className="space-y-2">
        <label htmlFor="bulk-import-file" className="block font-medium">Excel or CSV file</label>
        <input id="bulk-import-file" type="file" accept=".xlsx,.csv" disabled={busy} onChange={(event) => {
          const next = event.target.files?.[0];
          setPreview(undefined);
          setCreated(undefined);
          setError(next && next.size > 2 * 1024 * 1024 ? 'File exceeds the 2 MB limit.' : '');
          setFile(next && next.size <= 2 * 1024 * 1024 ? next : undefined);
        }} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || format !== 'xlsx'} onClick={() => void run(convert)}>Convert legacy workbook</Button>
          <Button disabled={busy || (format !== 'xlsx' && format !== 'csv')} onClick={() => void run(validate)}>Preview import</Button>
        </div>
        <p className="text-sm">For a converted file, review names and rent, enter property and unit types, complete ownership shares, and add the lease dates before uploading it again.</p>
      </div>
      {busy && <p role="status">Working…</p>}
      {error && <p role="alert">{error}</p>}
      {preview && (
        <section className="space-y-3" aria-label="Import preview">
          <h2 className="text-xl font-semibold">{created ? 'Import complete' : 'Import preview'}</h2>
          <ul aria-label="Rows by sheet">
            {Object.entries(created ?? preview.counts).map(([name, count]) => <li key={name}>{name} · {count}</li>)}
          </ul>
          {preview.issues.length > 0 && (
            <>
              <p role="status">{preview.issues.length} issues to resolve. Showing up to 200.</p>
              <RegisterTable label="Import issues">
                <TableHeader><TableRow><TableHead>Source</TableHead><TableHead>Issue</TableHead></TableRow></TableHeader>
                <TableBody>
                  {preview.issues.slice(0, 200).map(({ location, message }, index) => (
                    <TableRow key={index}><TableCell>{location}</TableCell><TableCell>{message}</TableCell></TableRow>
                  ))}
                </TableBody>
              </RegisterTable>
            </>
          )}
          {!created && <Button disabled={busy || preview.issues.length > 0} onClick={() => void run(apply)}>Confirm import</Button>}
        </section>
      )}
    </main>
  );
}
