import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ApprovalsPage } from '../src/features/approvals/ApprovalsPage';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/lib/api', () => ({ apiClient: mocks }));
vi.mock('../src/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasRole: (role: string) => role === 'ADMIN', hasPermission: (permission: string) => permission === 'system:admin' }),
}));

it('shows the administrator inbox and sends the selected decision with the visible revision version', async () => {
  const summary = {
    id: 'approval-1', title: 'Tree House onboarding', kind: 'TENANT_ONBOARDING', status: 'SUBMITTED', version: 5, revision: 2,
    property: { name: 'Tree House', reference: 'TH-01' }, requester: { fullName: 'Officer One' },
  };
  const detail = { ...summary, details: 'Review the tenant details', canEdit: false, canReview: true, attachments: [], submissions: [], events: [] };
  mocks.get.mockImplementation(async (path: string) => ({ data: path === '/approvals' ? { items: [summary], next: null } : detail }));
  mocks.post.mockResolvedValue({});
  render(<ApprovalsPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Tree House onboarding' }));
  expect(await screen.findByText('Review the tenant details')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Decision'), { target: { value: 'RETURNED' } });
  fireEvent.change(screen.getByLabelText('Review comment'), { target: { value: 'Clarify references' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save decision' }));
  await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/approvals/approval-1/decision', {
    version: 5, decision: 'RETURNED', comment: 'Clarify references',
  }));
});
