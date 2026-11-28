import { useState, useEffect } from 'react';
import { Card, CardHeader, CardTitle, CardContent, Badge, Alert, Spinner } from '@/components/ui';
import type { HealthStatus } from './api';
import { fetchHealth, fetchReadiness } from './api';

function StatusBadge({ status }: { status: 'ok' | 'degraded' | 'down' | 'unknown' }) {
  const variants: Record<string, 'success' | 'danger' | 'warning' | 'default'> = {
    ok: 'success',
    degraded: 'warning',
    down: 'danger',
    unknown: 'default',
  };

  return <Badge variant={variants[status] || 'default'}>{status.toUpperCase()}</Badge>;
}

function CheckCard({ title, status, latency, error }: { title: string; status: 'ok' | 'degraded' | 'down' | 'unknown'; latency?: string | undefined; error?: string | undefined }) {
  return (
    <Card variant="outlined" padding="md">
      <div className="flex items-center justify-between">
        <div>
          <h4 className="font-medium text-gray-900">{title}</h4>
          <StatusBadge status={status} />
        </div>
        <div className="text-right text-sm text-gray-500">
          {latency && <p>Latency: {latency}</p>}
          {error && <p className="text-accent-600">{error}</p>}
        </div>
      </div>
    </Card>
  );
}

export function HealthPage(): JSX.Element {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [readiness, setReadiness] = useState<HealthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [healthData, readinessData] = await Promise.all([fetchHealth(), fetchReadiness()]);
      setHealth(healthData);
      setReadiness(readinessData);
    } catch (err) {
      setError('Failed to load health data');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 30000);
    return () => clearInterval(interval);
  }, []);

  if (loading && !health) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="danger" title="Error Loading Health Data">
        {error}
      </Alert>
    );
  }

  const overallStatus = health?.status || 'unknown';
  const readinessStatus = readiness?.status || 'unknown';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-gray-900">System Health</h1>
        <p className="mt-1 text-gray-600">Monitor the health and readiness of the Property Insiders API</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Liveness Probe</CardTitle>
              <StatusBadge status={overallStatus} />
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-600">Status</span>
                <span className="font-medium capitalize">{overallStatus}</span>
              </div>
              {health && (
                <>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Timestamp</span>
                    <span className="font-medium">{new Date(health.timestamp).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Uptime</span>
                    <span className="font-medium">{health.uptime ? `${Math.floor(health.uptime)}s` : 'N/A'}</span>
                  </div>
                </>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Readiness Probe</CardTitle>
              <StatusBadge status={readinessStatus} />
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-600">Status</span>
                <span className="font-medium capitalize">{readinessStatus}</span>
              </div>
{readiness?.checks && (
            <>
              {Object.entries(readiness.checks).map(([key, check]) => {
                if (!check) return null;
                return (
                  <div key={key} className="flex justify-between">
                    <span className="text-gray-600 capitalize">{key}</span>
                    <span className="font-medium">
                      <StatusBadge status={check.status} />
                      {check.latency && ` (${check.latency})`}
                    </span>
                  </div>
                );
              })}
            </>
          )}
            </div>
          </CardContent>
        </Card>
      </div>

      {readiness?.checks && (
        <Card>
          <CardHeader>
            <CardTitle>Detailed Checks</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 md:grid-cols-2">
              {Object.entries(readiness.checks).map(([key, check]) => {
                if (!check) return null;
                return (
                  <CheckCard
                    key={key}
                    title={key.charAt(0).toUpperCase() + key.slice(1)}
                    status={check.status}
                    latency={check.latency}
                    error={check.error}
                  />
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex justify-end">
        <button
          onClick={loadData}
          disabled={loading}
          className="text-sm text-primary-600 hover:text-primary-700 disabled:opacity-50"
        >
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>
    </div>
  );
}