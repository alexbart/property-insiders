import { Routes, Route, Navigate } from 'react-router-dom';
import { Layout } from '@/components/ui/Layout';
import { HealthPage } from '@/features/health/HealthPage';
import { NotFoundPage } from '@/components/ui/NotFoundPage';

export function App(): JSX.Element {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to="/health" replace />} />
        <Route path="/health" element={<HealthPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Layout>
  );
}