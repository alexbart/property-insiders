import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/features/auth/AuthContext';

interface CompanySettings {
  companyName: string;
  logoUrl: string;
  supportEmail: string;
  phone: string;
  address: string;
  revision: number;
}

const endpoint = '/settings/company';

export function CompanySettingsPage(): JSX.Element {
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') === true;
  const [saved, setSaved] = useState<CompanySettings | null>(null);
  const [draft, setDraft] = useState<CompanySettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    void apiClient.get<CompanySettings>(endpoint, { signal: controller.signal })
      .then(({ data }) => { setSaved(data); setDraft(data); })
      .catch(() => {
        if (!controller.signal.aborted) setError('Company settings could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [isAdmin, reload]);

  function update(field: Exclude<keyof CompanySettings, 'revision'>, value: string) {
    setDraft((current) => current && { ...current, [field]: value });
    setMessage('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    setError('');
    setMessage('');
    if (!draft.companyName.trim()) {
      setError('Enter the company name.');
      return;
    }
    if (draft.logoUrl.trim()) {
      try {
        const logo = new URL(draft.logoUrl.trim());
        if (logo.protocol !== 'https:' || logo.username || logo.password) throw new Error();
      } catch {
        setError('Enter an HTTPS logo URL without credentials.');
        return;
      }
    }
    setSaving(true);
    try {
      const { data } = await apiClient.put<CompanySettings>(endpoint, draft);
      setSaved(data);
      setDraft(data);
      setLogoFailed(false);
      setMessage('Company settings saved.');
    } catch (cause) {
      const status = isAxiosError(cause) ? cause.response?.status : undefined;
      setError(status === 409 ? 'Another administrator changed these settings. Reload before saving again.'
        : status === 400 ? 'Check the company details and try again.' : 'Company settings could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Settings</h1>
        <p className="mt-1 text-sm text-gray-600">Manage your company details and branding.</p>
      </div>
      {!isAdmin && <p role="alert">Administrator access is required.</p>}
      {isAdmin && <>
        {error && <Alert variant="danger">{error}</Alert>}
        {message && <p role="status" className="text-sm text-green-700">{message}</p>}
        {loading ? <p role="status">Loading company settings...</p> : (
          <div className="space-y-4 rounded-lg border border-gray-200 bg-white p-6">
            <h2 className="text-lg font-semibold text-gray-900">Company profile</h2>
            {saved?.logoUrl && !logoFailed && (
              <img src={saved.logoUrl} alt={saved.companyName + ' logo'} referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)} className="h-20 max-w-full object-contain" />
            )}
            {logoFailed && <p role="status">The saved logo could not be displayed.</p>}
            {draft && <form onSubmit={(event) => void save(event)} className="space-y-4">
              <Input label="Company name" required maxLength={120} value={draft.companyName} disabled={saving}
                onChange={(event) => update('companyName', event.target.value)} />
              <Input label="Logo URL" type="url" maxLength={2048} value={draft.logoUrl} disabled={saving}
                helperText="Use an HTTPS image URL. The saved logo appears here."
                onChange={(event) => update('logoUrl', event.target.value)} />
              <Input label="Support email" type="email" maxLength={254} value={draft.supportEmail} disabled={saving}
                onChange={(event) => update('supportEmail', event.target.value)} />
              <Input label="Phone" type="tel" maxLength={32} value={draft.phone} disabled={saving}
                onChange={(event) => update('phone', event.target.value)} />
              <Textarea label="Address" maxLength={500} rows={3} value={draft.address} disabled={saving}
                onChange={(event) => update('address', event.target.value)} />
              <Button type="submit" loading={saving} disabled={saving || JSON.stringify(draft) === JSON.stringify(saved)}>
                Save company settings
              </Button>
            </form>}
            <Button type="button" variant="outline" disabled={saving} onClick={() => {
              setError('');
              setMessage('');
              setLogoFailed(false);
              setLoading(true);
              setReload((value) => value + 1);
            }}>Reload saved settings</Button>
          </div>
        )}
      </>}
    </section>
  );
}
