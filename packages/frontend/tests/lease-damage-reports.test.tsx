import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LeaseDamageReports } from '@/features/leases/LeaseDamageReports';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), photo: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: { get: mocks.get, post: mocks.post } }));
vi.mock('@/lib/prepare-evidence-photo', () => ({ prepareEvidencePhoto: mocks.photo }));
afterEach(() => vi.resetAllMocks());

const record = {
  id: 'report-1', description: 'Synthetic door damage',
  recorder: 'UAT Administrator', recordedAt: '2026-12-11T02:00:00Z',
};

it('shows the tenant report without a staff submission form and loads evidence on request', async () => {
  mocks.get.mockResolvedValueOnce({ data: { reports: [record], hasMore: false } });
  mocks.get.mockRejectedValueOnce(new Error('offline'));
  render(<LeaseDamageReports leaseId="tagged-lease" canRecord={false} />);
  expect(await screen.findByText(record.description)).toBeInTheDocument();
  expect(screen.getByText(/Recorded by UAT Administrator.*Nairobi/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Record damage report' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'View evidence photo' }));
  await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(
    '/leases/tagged-lease/damage-reports/report-1/photo',
    expect.objectContaining({ responseType: 'blob' }),
  ));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the evidence photo.');
});

it('records a photo and description through the administrator form', async () => {
  mocks.get.mockResolvedValueOnce({ data: { reports: [], hasMore: false } });
  mocks.get.mockResolvedValue({ data: { reports: [record], hasMore: false } });
  mocks.photo.mockResolvedValue('aW1hZ2U=');
  mocks.post.mockResolvedValue({});
  render(<LeaseDamageReports leaseId="tagged-lease" canRecord />);
  await screen.findByText('No damage reports for this lease.');
  fireEvent.change(screen.getByLabelText('Damage description'), { target: { value: record.description } });
  fireEvent.change(screen.getByLabelText('Evidence photo'), {
    target: { files: [new File(['image'], 'uat-damage.png', { type: 'image/png' })] },
  });
  const form = screen.getByRole('button', { name: 'Record damage report' }).closest('form');
  expect(form).not.toBeNull();
  fireEvent.submit(form!);
  expect(await screen.findByText('Damage report recorded.')).toBeInTheDocument();
  expect(mocks.post).toHaveBeenCalledWith('/leases/tagged-lease/damage-reports', {
    description: record.description, photo: 'aW1hZ2U=',
  });
  expect(await screen.findByText(record.description)).toBeInTheDocument();
});
