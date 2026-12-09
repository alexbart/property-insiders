import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AgreementGate, AgreementsPage } from '../src/features/agreements/AgreementsPage';

const mock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: mock }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'tenant' }, hasRole: (role: string) => role === 'TENANT' }),
}));

it('opens the assigned agreement before the dashboard and acknowledges the displayed hash', async () => {
  const sha256 = 'a'.repeat(64);
  let acknowledged = false;
  mock.get.mockImplementation(async (path: string) => {
    if (path === '/agreements/status') return { data: { enabled: true, pending: !acknowledged } };
    if (path.endsWith('/document')) return { data: new Blob(['%PDF-test']) };
    return { data: { next: null, items: [{
      id: 'assignment', title: 'Tenancy terms', version: '2', kind: 'TENANT',
      sha256, relationship: 'Lease 01', acknowledgedAt: acknowledged ? '2026-12-09' : null,
    }] } };
  });
  mock.post.mockImplementation(async () => { acknowledged = true; });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:agreement'; }
    static revokeObjectURL() {}
  });
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    render(<MemoryRouter initialEntries={['/dashboard']}><Routes>
      <Route element={<AgreementGate />}>
        <Route path="/dashboard" element={<h1>Dashboard fixture</h1>} />
        <Route path="/agreements" element={<AgreementsPage />} />
      </Route>
    </Routes></MemoryRouter>);
    expect(await screen.findByText('Lease 01 · Version 2')).toBeVisible();
    expect(screen.queryByText('Dashboard fixture')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Download agreement PDF' }));
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled());
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Record acknowledgement' }));
    expect(await screen.findByText('Acknowledged')).toBeVisible();
    expect(mock.post).toHaveBeenCalledWith('/agreements/assignment/acknowledge', { read: true, sha256 });
    fireEvent.click(screen.getByRole('link', { name: 'Continue to dashboard' }));
    expect(await screen.findByText('Dashboard fixture')).toBeVisible();
  } finally { download.mockRestore(); }
});
