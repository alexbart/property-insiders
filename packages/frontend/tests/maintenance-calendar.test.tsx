import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { MaintenanceCalendarPage } from '@/features/operational-dashboard/MaintenanceCalendarPage';

const mock = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: mock }));

it('shows overnight work on both Nairobi dates and filters the read-only agenda', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T09:00:00Z'));
  mock.get.mockResolvedValue({
    data: {
      nextCursor: null,
      items: [{
        id: 'order-id', kind: 'work_order', property: 'Synthetic property',
        building: null, unit: 'Unit 1', status: 'SCHEDULED',
        startsAt: '2026-12-08T20:30:00.000Z', endsAt: '2026-12-08T22:00:00.000Z',
      }],
    },
  });

  try {
    render(<MemoryRouter><MaintenanceCalendarPage /></MemoryRouter>);
    await screen.findByRole('button', { name: '2026-12-08, 1 loaded scheduled items' });
    fireEvent.click(screen.getByRole('button', { name: '2026-12-09, 1 loaded scheduled items' }));
    expect(screen.getByRole('heading', { name: 'Schedule for 2026-12-09' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open work order' })).toHaveAttribute('href', '/work-orders?open=order-id');
    fireEvent.click(screen.getByRole('button', { name: 'Agenda', exact: true }));
    expect(screen.queryByLabelText('Month calendar')).not.toBeInTheDocument();

    expect(mock.get).toHaveBeenCalledWith('/operations/calendar', expect.objectContaining({
      params: expect.objectContaining({ from: '2026-11-30', until: '2027-01-11', status: 'active' }),
    }));
    mock.get.mockResolvedValue({ data: { items: [], nextCursor: null } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'cancelled' } });
    await waitFor(() => expect(mock.get).toHaveBeenLastCalledWith('/operations/calendar', expect.objectContaining({
      params: expect.objectContaining({ status: 'cancelled' }),
    })));
    expect(await screen.findByText('No scheduled items in this view.')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Open work order' })).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});
