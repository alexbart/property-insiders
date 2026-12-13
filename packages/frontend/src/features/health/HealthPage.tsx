import { formatEat } from '@/lib/format-eat';
import { useState, useEffect } from 'react';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Alert';
import { RefreshCw } from 'lucide-react';
import { fetchHealth, fetchReadiness, type HealthStatus } from './api';

export function HealthPage(): JSX.Element {
  const { hasPermission } = useAuth();
  const [liveness, setLiveness] = useState<HealthStatus | null>(null);
  const [readiness, setReadiness] = useState<HealthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canRead = hasPermission('system:admin');

  const fetchHealthData = async () => {
    if (!canRead) return;
    try {
      setLoading(true);
      setError(null);
      const [livenessData, readinessData] = await Promise.all([
        fetchHealth(),
        fetchReadiness(),
      ]);
      setLiveness(livenessData);
      setReadiness(readinessData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch health data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHealthData();
  }, [fetchHealthData]);

  const getStatusBadge = (status: string) => {
    switch (status.toLowerCase()) {
      case 'ok':
      case 'healthy':
        return <Badge variant="success">OK</Badge>;
      case 'degraded':
        return <Badge variant="warning">Degraded</Badge>;
      case 'down':
      case 'unhealthy':
        return <Badge variant="danger">Down</Badge>;
      default:
        return <Badge variant="default">{status}</Badge>;
    }
  };

  const formatTimestamp = (timestamp: string) => {
    return formatEat(timestamp);
  };

  const formatLatency = (ms?: number | string) => {
    if (typeof ms === 'number') return `${ms}ms`;
    if (typeof ms === 'string') return ms;
    return 'N/A';
  };

  if (!canRead) {
    return (
      <div className="text-center py-12">
        <Lock className="w-12 h-12 text-gray-300 mx-auto mb-4" />
        <h3 className="text-lg font-medium text-gray-900">Access Denied</h3>
        <p className="text-gray-500 mt-1">You don't have permission to view system health.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">System Health</h1>
          <p className="mt-1 text-gray-600">Monitor the health and readiness of the Property Insiders API</p>
        </div>
        <Button variant="outline" onClick={fetchHealthData} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {error && (
        <Alert variant="danger" className="mb-6" dismissible onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="p-6 animate-pulse">
            <div className="h-6 bg-gray-200 rounded w-3/4 mb-4" />
            <div className="h-4 bg-gray-200 rounded w-1/2" />
          </Card>
          <Card className="p-6 animate-pulse">
            <div className="h-6 bg-gray-200 rounded w-3/4 mb-4" />
            <div className="h-4 bg-gray-200 rounded w-1/2" />
          </Card>
        </div>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <Card className="p-6">
              <div className="mb-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold text-gray-900">Liveness Probe</h3>
                  {liveness && getStatusBadge(liveness.status)}
                </div>
              </div>
              {liveness && (
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-600">Status</span>
                    <span className="font-medium capitalize">{liveness.status}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Timestamp</span>
                    <span className="font-medium">{formatTimestamp(liveness.timestamp)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Uptime</span>
                    <span className="font-medium">{liveness.uptime}s</span>
                  </div>
                </div>
              )}
            </Card>

            <Card className="p-6">
              <div className="mb-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold text-gray-900">Readiness Probe</h3>
                  {readiness && getStatusBadge(readiness.status)}
                </div>
              </div>
              {readiness && (
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-600">Status</span>
                    <span className="font-medium capitalize">{readiness.status}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Timestamp</span>
                    <span className="font-medium">{formatTimestamp(readiness.timestamp)}</span>
                  </div>
                  {readiness.checks && (
                    <>
                      {Object.entries(readiness.checks).map(([name, check]) => {
                        if (!check) return null;
                        return (
                          <div key={name} className="flex justify-between">
                            <span className="text-gray-600 capitalize">{name}</span>
                            <span className="font-medium">
                              {getStatusBadge(check.status)}
                              {check.latency && <span className="ml-2 text-gray-500">({formatLatency(check.latency)})</span>}
                            </span>
                          </div>
                        );
                      })}
                    </>
                  )}
                </div>
              )}
            </Card>
          </div>

          {readiness?.checks && (
            <Card className="p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4">Detailed Checks</h3>
              <div className="grid gap-4 md:grid-cols-2">
                {Object.entries(readiness.checks).map(([name, check]) => {
                  if (!check) return null;
                  return (
                    <Card key={name} variant="outlined" className="p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="font-medium text-gray-900 capitalize">{name}</h4>
                          <p className="text-sm text-gray-500">Status: {check.status}</p>
                        </div>
                        <div className="text-right text-sm text-gray-500">
                          <p>Latency: {check.latency || 'N/A'}</p>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

import { Lock } from 'lucide-react';