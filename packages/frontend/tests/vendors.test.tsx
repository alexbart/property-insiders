import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { VendorCoordination } from '@/features/vendors/VendorPages';

const calls = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  role: 'caretaker',
}));
vi.mock('@/lib/api', () => ({
  apiClient: { get: calls.get, post: calls.post },
}));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({
    hasPermission: (permission: string) =>
      permission ===
      (calls.role === 'manager' ? 'vendor:read' : 'vendor:coordinate'),
  }),
}));
const root = '/operations/work-orders/example/vendor-engagements';

beforeEach(() => {
  calls.get.mockReset();
  calls.post.mockReset();
  calls.role = 'caretaker';
});

it('shows caretaker coordination without planning or lifecycle controls', async () => {
  calls.get.mockResolvedValue({
    data: {
      items: [
        {
          id: 'engagement',
          vendorDisplayName: 'Valve Services',
          brief: 'Inspect valve',
          startsAt: '2026-12-02T09:00:00+03:00',
          endsAt: '2026-12-02T10:00:00+03:00',
          status: 'DISPATCHED',
        },
      ],
      nextCursor: null,
      canManage: false,
      workRevision: 2,
    },
  });
  render(<VendorCoordination workOrderId="example" ask />);
  fireEvent.click(
    screen.getByRole('button', { name: 'Load vendor engagements' }),
  );
  expect(await screen.findByText(/Valve Services/)).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Find eligible vendors' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Apply engagement action' }),
  ).not.toBeInTheDocument();
});

it('uses the approved access window and exact work revision when a manager plans a vendor engagement', async () => {
  calls.role = 'manager';
  calls.get.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith('/eligible')
        ? {
            items: [
              {
                id: 'approval',
                displayName: 'Valve Services',
                reference: 'ref-1',
              },
            ],
            nextCursor: null,
          }
        : { items: [], nextCursor: null, canManage: true, workRevision: 7 },
    }),
  );
  calls.post.mockResolvedValue({ data: {} });
  render(<VendorCoordination workOrderId="example" ask />);
  fireEvent.click(
    screen.getByRole('button', { name: 'Load vendor engagements' }),
  );
  fireEvent.change(await screen.findByLabelText('Access start (Nairobi)'), {
    target: { value: '2026-12-02T09:00' },
  });
  fireEvent.change(screen.getByLabelText('Access end (Nairobi, exclusive)'), {
    target: { value: '2026-12-02T10:00' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Find eligible vendors' }),
  );
  fireEvent.change(await screen.findByLabelText('Eligible vendor'), {
    target: { value: 'approval' },
  });
  fireEvent.change(screen.getByLabelText('External task brief'), {
    target: { value: 'Inspect valve' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Plan vendor engagement' }),
  );
  expect(calls.post).toHaveBeenCalledWith(root, {
    expectedWorkRevision: 7,
    approvalId: 'approval',
    brief: 'Inspect valve',
    startsAt: '2026-12-02T09:00:00+03:00',
    endsAt: '2026-12-02T10:00:00+03:00',
  });
});
