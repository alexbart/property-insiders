import { ScopedArrearsSummary } from '@/features/finance/ArrearsPage';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { Card } from '@/components/ui/Card';
import { tenantsApi } from '@/features/tenants/api';

export function OwnTenantPage() {
  const [profile, setProfile] =
    useState<Awaited<ReturnType<typeof tenantsApi.mine>>>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void tenantsApi
      .mine()
      .then((result) => {
        if (active) setProfile(result);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(
            isAxiosError(cause) && cause.response?.status === 404
              ? 'No tenant profile is linked to this account.'
              : 'Could not load your tenant profile.'
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <Card>
      <h1 className="text-xl font-semibold">My tenant profile</h1>
      {loading && <p role="status">Loading tenant profile…</p>}
      {error && <p role="alert">{error}</p>}
      {profile && (
        <dl className="grid gap-3 pt-4 sm:grid-cols-2">
          <div>
            <dt>Reference</dt>
            <dd>{profile.reference}</dd>
          </div>
          <div>
            <dt>Name</dt>
            <dd>
              {[profile.firstName, profile.middleName, profile.lastName]
                .filter(Boolean)
                .join(' ')}
            </dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{profile.email ?? 'Not provided'}</dd>
          </div>
          <div>
            <dt>Phone</dt>
            <dd>{profile.phoneNumber}</dd>
          </div>
        </dl>
      )}
      {profile && <Link className="block py-3 underline" to="/finance/receipts">My payment receipts</Link>}
      {profile && <ScopedArrearsSummary path="/tenants/me/financial-summary" />}
    </Card>
  );
}
