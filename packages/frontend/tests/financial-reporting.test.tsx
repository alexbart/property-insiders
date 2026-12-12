import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FinancialReportingPage } from '@/features/finance/FinancialReportingPage';

const mocks = vi.hoisted(() => ({ get: vi.fn(), permission: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: { get: mocks.get } }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: mocks.permission }),
}));

afterEach(() => vi.useRealTimers());

it('renders signed statement movements, pins pagination cutoffs and gates downloads', async () => {
  vi.setSystemTime(new Date('2025-06-30T21:00:00Z'));
  const recordedThrough = '2025-06-30T20:59:59.999Z';
  mocks.permission.mockImplementation(
    (permission: string) => permission !== 'finance:statement_export',
  );
  mocks.get.mockImplementation(
    (path: string, input: { params?: { page?: number } }) => {
      if (path === '/finance/statements/properties') {
        return Promise.resolve({
          data: {
            rows: [{ id: 'property', name: 'Park House', reference: 'P-1' }],
          },
        });
      }
      if (path.endsWith('/options')) {
        return Promise.resolve({ data: { buildings: [], units: [] } });
      }
      return Promise.resolve({
        data: {
          property: { name: 'Park House', reference: 'P-1' },
          opening: {
            businessDate: '2024-06-30',
            recordedThrough: '2024-06-30T20:59:59.999Z',
          },
          closing: { businessDate: '2025-06-30', recordedThrough },
          generatedAt: recordedThrough,
          totals: [{ kind: 'RENT', opening: '100.00', closing: '75.00' }],
          warnings: [
            {
              code: 'LEASE_UNIT_FALLBACK',
              count: 1,
              signedOutstanding: '75.00',
            },
          ],
          rows: [
            {
              id: 'line',
              reference: 'R1',
              kind: 'RENT',
              type: 'ALLOCATION',
              effectiveDate: '2025-01-02',
              recordedAt: recordedThrough,
              impact: '-25.00',
              lateRecorded: false,
            },
          ],
          page: input.params?.page ?? 1,
          limit: 1,
          total: 2,
        },
      });
    },
  );
  const view = render(
    <MemoryRouter>
      <FinancialReportingPage statement />
    </MemoryRouter>,
  );
  await screen.findByRole('option', { name: 'Park House' });
  fireEvent.change(screen.getByLabelText('Property'), {
    target: { value: 'property' },
  });
  fireEvent.change(screen.getByLabelText('Start date'), {
    target: { value: '2025-01-02' },
  });
  fireEvent.change(screen.getByLabelText('End date'), {
    target: { value: '2025-01-03' },
  });
  expect(screen.getByLabelText('Property attribution')).toHaveValue(
    'CURRENT_ASSOCIATION',
  );
  fireEvent.change(screen.getByLabelText('Property attribution'), {
    target: { value: 'VERIFIED_HISTORICAL' },
  });
  fireEvent.change(screen.getByLabelText('Financial year (July–June)'), {
    target: { value: '2025' },
  });
  expect(screen.getByLabelText('Start date')).toHaveValue('2025-07-01');
  expect(screen.getByLabelText('End date')).toHaveValue('2025-07-01');
  fireEvent.change(screen.getByLabelText('Financial year (July–June)'), {
    target: { value: '2024' },
  });
  expect(screen.getByLabelText('Start date')).toHaveValue('2024-07-01');
  expect(screen.getByLabelText('End date')).toHaveValue('2025-06-30');
  fireEvent.click(screen.getByRole('button', { name: 'Run report' }));
  expect(await screen.findByText('-25.00')).toBeInTheDocument();
  expect(screen.getByText(/Billed unit missing/)).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Download CSV' }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await waitFor(() =>
    expect(mocks.get).toHaveBeenCalledWith(
      '/finance/statements/properties/property/lines',
      expect.objectContaining({
        params: expect.objectContaining({
          page: 2,
          startDate: '2024-07-01',
          endDate: '2025-06-30',
          recordedThrough,
          attributionMode: 'VERIFIED_HISTORICAL',
        }),
      }),
    ),
  );
  mocks.permission.mockReturnValue(true);
  view.rerender(<MemoryRouter><FinancialReportingPage statement /></MemoryRouter>);
  const createObjectURL = vi.fn(() => 'blob:synthetic');
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL, revokeObjectURL: vi.fn(),
  }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  mocks.get.mockResolvedValueOnce({ data: new Blob(['synthetic CSV']) });
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(mocks.get).toHaveBeenLastCalledWith('/finance/statements/properties/property/export',
      expect.objectContaining({ params: expect.objectContaining({
        startDate: '2024-07-01', endDate: '2025-06-30', recordedThrough,
      }) }));
  } finally {
    click.mockRestore();
    vi.unstubAllGlobals();
  }
});
