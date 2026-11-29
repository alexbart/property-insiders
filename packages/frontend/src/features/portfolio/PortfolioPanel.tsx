import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '@/components/ui/Card';
import { useAuth } from '@/features/auth/AuthContext';
import { ReportTable } from './PortfolioPage';
import {
  portfolioApi,
  type ReportData,
  type ReportKind,
} from './portfolio-api';

export function PortfolioPanel({
  kind,
  propertyId,
  buildingId,
  landlordId,
  heading,
}: {
  kind: ReportKind;
  propertyId?: string;
  buildingId?: string;
  landlordId?: string;
  heading: string;
}) {
  const { hasPermission, hasRole } = useAuth();
  const allowed = landlordId
    ? hasRole('ADMIN') && hasPermission('portfolio:ownership_projection_read')
    : (hasRole('ADMIN') || hasRole('LANDLORD')) &&
      hasPermission('portfolio:occupancy_read');
  const [data, setData] = useState<ReportData>();
  const [error, setError] = useState(false);
  const params = new URLSearchParams();
  if (propertyId) params.set('propertyId', propertyId);
  if (buildingId) params.set('buildingId', buildingId);
  if (landlordId) params.set('landlordId', landlordId);
  const query = params.toString();
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    setData(undefined);
    setError(false);
    void portfolioApi
      .report(kind, Object.fromEntries(new URLSearchParams(query)))
      .then((value) => {
        if (active) setData(value);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [allowed, kind, query]);
  if (!allowed) return null;
  return (
    <Card className="space-y-2 p-4">
      <h2 className="font-semibold">{heading}</h2>
      {error ? (
        <p role="alert">Could not load portfolio metrics.</p>
      ) : data ? (
        <ReportTable data={data} kind={kind} />
      ) : (
        <p role="status">Loading portfolio metrics…</p>
      )}
      <Link
        className="text-primary-700 underline"
        to={`/portfolio/${kind}${query ? '?' + query : ''}`}
      >
        Open report
      </Link>
    </Card>
  );
}
