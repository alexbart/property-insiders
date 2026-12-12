import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { InspectionsPage } from '@/features/inspections/InspectionsPage';

const mock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  role: 'CARETAKER',
}));
vi.mock('@/lib/api', () => ({ apiClient: { get: mock.get, post: mock.post } }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({
    hasRole: (role: string) => mock.role === role,
    hasPermission: (permission: string) =>
      mock.role === 'ADMIN' || permission === 'inspection:read',
  }),
}));
const root = '/operations/inspections';
const inspection = {
  id: 'inspection',
  revision: 4,
  propertyId: 'property',
  buildingId: null,
  unitId: 'unit',
  assignmentId: 'assignment',
  status: 'FINALISED',
  startsAt: '2026-12-02T09:00:00+03:00',
  endsAt: '2026-12-02T10:00:00+03:00',
  template: {
    title: 'Unit condition',
    version: 1,
    items: [{ key: 'valve', label: 'Valve', required: true }],
  },
  findings: [
    {
      id: 'finding',
      itemKey: 'valve',
      revision: 2,
      condition: 'DEFECT',
      severity: 'HIGH',
      summary: 'Private finding',
    },
  ],
};

beforeEach(() => {
  mock.get.mockReset();
  mock.post.mockReset();
  mock.role = 'CARETAKER';
  mock.get.mockImplementation((path: string) =>
    Promise.resolve({
      data:
        path === root
          ? { items: [inspection], nextCursor: null }
          : path === root + '/templates'
            ? { items: [], nextCursor: null }
            : path === root + '/property-options'
            ? { options: [{ id: 'property', label: 'Park Court · PROP-001' }] }
            : /\/(history|findings)$/.test(path)
            ? { items: [], nextRevision: null }
            : {
                ...inspection,
                allowedActions: mock.role === 'ADMIN' ? ['REFER'] : [],
              },
    }),
  );
  mock.post.mockResolvedValue({ data: { requestId: 'request' } });
});

it('lets an assigned caretaker view the pinned checklist without referral or publication controls', async () => {
  render(<InspectionsPage />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Unit condition' }),
  );
  expect(
    await screen.findByRole('heading', { name: /Unit condition.*v1/ }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Create maintenance referral' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Publish checklist' }),
  ).not.toBeInTheDocument();
});

it('submits the exact finding ID and a separate approved referral summary', async () => {
  mock.role = 'ADMIN';
  render(<InspectionsPage />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Unit condition' }),
  );
  fireEvent.change(await screen.findByLabelText('Maintenance title'), {
    target: { value: 'Inspect the valve' },
  });
  const summary = screen.getByLabelText('Approved maintenance summary');
  expect(summary).toHaveValue('');
  fireEvent.change(summary, {
    target: { value: 'Approved operational summary' },
  });
  fireEvent.change(screen.getByLabelText('Maintenance category'), {
    target: { value: 'PLUMBING' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Create maintenance referral' }),
  );
  await waitFor(() =>
    expect(mock.post).toHaveBeenCalledWith(root + '/inspection/referrals', {
      expectedRevision: 4,
      findingId: 'finding',
      title: 'Inspect the valve',
      description: 'Approved operational summary',
      category: 'PLUMBING',
    }),
  );
  expect(
    await screen.findByText('Maintenance referral recorded. Request request'),
  ).toBeInTheDocument();
});

it('preloads scoped property choices and filters by the selected record', async () => {
  render(<InspectionsPage />);
  await screen.findByRole('option', { name: 'Park Court · PROP-001' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Filter by property' }), {
    target: { value: 'property' },
  });
  await waitFor(() => expect(mock.get).toHaveBeenCalledWith(root, {
    params: { propertyId: 'property' },
  }));
});

it('publishes the Annex 1 inspection checklist through the administrator form', async () => {
  mock.role = 'ADMIN';
  render(<InspectionsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Load Annex 1 checklist' }));
  expect(screen.getByLabelText('Template key')).toHaveValue('property-inspection-annex-1');
  expect(screen.getAllByLabelText('Item label').map((field) => (field as HTMLInputElement).value)).toEqual([
    'Door and window system', 'Electric appliances and accessories', 'Toilet area and accessories',
    'Wall and state of paints', 'Floor area and tiles', 'Door keys', 'Veranda', 'Other comments',
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Publish checklist' }));
  await waitFor(() => expect(mock.post).toHaveBeenCalledWith('/admin/inspection-templates', expect.objectContaining({
    templateKey: 'property-inspection-annex-1', version: 1,
  })));
});
