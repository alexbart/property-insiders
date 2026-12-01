import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { WorkOrdersPage } from '@/features/work-orders/WorkOrdersPage';

const calls = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  role: 'CARETAKER',
}));
vi.mock('@/lib/api', () => ({
  apiClient: { get: calls.get, post: calls.post },
}));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({
    hasRole: (value: string) => calls.role === value,
    hasPermission: () => true,
  }),
}));
const endpoint = '/operations/work-orders';
const order = {
  id: 'order-1',
  propertyId: 'property-1',
  unitId: 'unit-1',
  brief: 'Inspect valve',
  status: 'IN_PROGRESS',
  revision: 4,
  scheduledStart: null,
  scheduledEnd: null,
  needsReassignment: false,
};

beforeEach(() => {
  calls.get.mockReset();
  calls.post.mockReset();
  calls.role = 'CARETAKER';
  calls.get.mockImplementation((path: string) =>
    Promise.resolve({
      data:
        path === endpoint
          ? { items: [order], nextCursor: null }
          : path.endsWith('/history')
            ? { items: [], nextRevision: null }
            : { ...order, allowedActions: ['SUBMIT_COMPLETION'] },
    }),
  );
  calls.post.mockResolvedValue({ data: order });
});
const renderPage = (url = '/work-orders') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <WorkOrdersPage />
    </MemoryRouter>,
  );

it('renders only the caretaker execution actions returned by the scoped API', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect valve' }));
  fireEvent.change(await screen.findByLabelText('Completion evidence'), {
    target: { value: 'Valve inspected' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply action' }));
  expect(calls.post).toHaveBeenCalledWith(endpoint + '/order-1/actions', {
    action: 'SUBMIT_COMPLETION',
    expectedRevision: 4,
    evidence: 'Valve inspected',
  });
  expect(
    screen.queryByRole('option', { name: 'Verify completion' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Create work order' }),
  ).not.toBeInTheDocument();
});

it('preloads the source and revision for administrator conversion and requires a fresh operational brief', async () => {
  calls.role = 'ADMIN';
  renderPage('/work-orders?requestId=source-1&revision=3');
  expect(screen.getByLabelText('Request ID')).toHaveValue('source-1');
  expect(screen.getByLabelText('Request revision')).toHaveValue(3);
  fireEvent.change(screen.getByLabelText('Approved operational brief'), {
    target: { value: 'Isolate valve' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create work order' }));
  expect(calls.post).toHaveBeenCalledWith(endpoint + '/convert', {
    requestId: 'source-1',
    expectedRevision: 3,
    brief: 'Isolate valve',
  });
  expect(
    await screen.findByRole('heading', { name: 'Inspect valve' }),
  ).toBeInTheDocument();
});

it('shows the audited handoff action and requires its reason and replacement worker', async () => {
  calls.role = 'PROPERTY_MANAGER';
  calls.get.mockImplementation((path: string) =>
    Promise.resolve({
      data:
        path === endpoint
          ? { items: [order], nextCursor: null }
          : path.endsWith('/history')
            ? { items: [], nextRevision: null }
            : path.endsWith('/assignees')
              ? {
                  items: [
                    {
                      id: 'prior',
                      name: 'Prior Worker',
                      staffRole: 'CARETAKER',
                      userId: 'old',
                    },
                    {
                      id: 'next',
                      name: 'Replacement Worker',
                      staffRole: 'CARETAKER',
                      userId: 'new',
                    },
                  ],
                }
              : {
                  ...order,
                  assignmentId: 'prior',
                  allowedActions: ['HANDOFF'],
                },
    }),
  );
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect valve' }));
  expect(
    await screen.findByRole('option', { name: 'Hand off active work' }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('option', { name: /prior worker/i }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('option', { name: 'Assign worker' }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Eligible worker'), {
    target: { value: 'next' },
  });
  fireEvent.change(screen.getByLabelText('Reason'), {
    target: { value: 'Shift ended' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply action' }));
  expect(calls.post).toHaveBeenCalledWith(endpoint + '/order-1/actions', {
    action: 'HANDOFF',
    expectedRevision: 4,
    assignmentId: 'next',
    reason: 'Shift ended',
  });
});
