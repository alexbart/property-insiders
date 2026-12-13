import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReceiptsPage } from '@/features/finance/ReceiptsPage';
import { FinancialEvidencePage } from '@/features/finance/FinancialEvidencePage';
import { FinancialCorrectionsPage } from '@/features/finance/FinancialCorrectionsPage';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  permission: vi.fn(),
  userId: 'checker',
}));
vi.mock('@/lib/api', () => ({ apiClient: mocks }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({
    user: { id: mocks.userId },
    hasPermission: mocks.permission,
  }),
}));

const receipt = {
  id: 'receipt1',
  number: 'RCT-2026-000001',
  status: 'VOID',
  paymentReference: 'PAY-2026-000001',
  tenantName: 'Example Tenant',
  amount: '100.00',
  allocatedToRent: '0.00',
  unallocated: '100.00',
  issuedAt: '2026-11-30T07:20:00.000Z',
  void: { reference: 'REV-2026-000001' },
};
const proposal = {
  id: 'proposal1',
  makerId: 'maker',
  kind: 'ALLOCATION_REVERSAL',
  status: 'PENDING',
  fingerprint: 'fingerprint',
  instructions: {
    kind: 'ALLOCATION_REVERSAL',
    targetId: 'allocation1',
    reason: 'Incorrect target',
    evidenceReference: 'review-123',
  },
  preview: {
    reference: 'ALC-2026-000001',
    unallocatedBefore: '0.00',
    unallocatedAfter: '100.00',
    consequences: [
      {
        targetId: 'rent1',
        targetType: 'RENT',
        outstandingBefore: '0.00',
        outstandingAfter: '100.00',
      },
    ],
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockReturnValue(true);
  mocks.userId = 'checker';
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows an authorised tenant a void receipt copy without issuance controls', async () => {
  mocks.permission.mockImplementation(
    (permission: string) => permission === 'finance:receipt_read',
  );
  mocks.get.mockResolvedValue({ data: { rows: [receipt], hasMore: false } });
  render(<ReceiptsPage />, { wrapper: MemoryRouter });
  expect(await screen.findByText(receipt.number)).toBeInTheDocument();
  expect(
    screen.getByText('Voided by reversal REV-2026-000001'),
  ).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Issue a receipt' })).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Download void copy' }),
  ).toBeEnabled();
});

it('shows attribution disputes and retries issuance with the same key', async () => {
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/finance/ledger') return { data: { rows: [{ id: 'payment1', reference: 'PAY-001', amount: '100.00' }] } };
    if (path.startsWith('/tenants')) return { data: { tenants: [{ id: 'tenant1', reference: 'TEN-001', firstName: 'UAT', lastName: 'Tenant' }] } };
    if (path === '/finance/evidence-reviews') return { data: { rows: [{
      id: 'proof-1', kind: 'ATTRIBUTION', outcome: 'VERIFIED', tenantId: 'tenant1',
      documentReference: 'Evidence-001', reviewedAt: '2026-12-10T09:00:00Z',
    }] } };
    return { data: { rows: [], hasMore: false } };
  });
  mocks.post
    .mockRejectedValueOnce(
      new Error('A linked charge has an unresolved payment dispute'),
    )
    .mockResolvedValueOnce({ data: { receipt, replayed: false } });
  render(<ReceiptsPage />, { wrapper: MemoryRouter });
  fireEvent.click(screen.getByRole('button', { name: 'Issue a receipt' }));
  await screen.findByRole('option', { name: /PAY-001/ });
  fireEvent.change(screen.getByLabelText('Payment'), { target: { value: 'payment1' } });
  await screen.findByRole('option', { name: /TEN-001/ });
  fireEvent.change(screen.getByLabelText('Verified tenant'), { target: { value: 'tenant1' } });
  await screen.findByRole('option', { name: /Evidence-001/ });
  fireEvent.change(screen.getByLabelText('Verified attribution review'), { target: { value: 'proof-1' } });
  const issue = screen.getByRole('button', { name: 'Issue verified receipt' });
  expect(issue).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(issue);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'unresolved payment dispute',
  );
  expect(screen.queryByText(receipt.number + ' issued.')).toBeNull();
  fireEvent.click(issue);
  expect(
    await screen.findByText(receipt.number + ' issued.'),
  ).toBeInTheDocument();
  expect(mocks.post.mock.calls[0]?.[2]).toEqual(mocks.post.mock.calls[1]?.[2]);
});

it('previews a reversal balance and submits it for review without claiming posting', async () => {
  mocks.get.mockResolvedValue({ data: { rows: [], hasMore: false } });
  mocks.post
    .mockResolvedValueOnce({
      data: { fingerprint: proposal.fingerprint, amounts: proposal.preview },
    })
    .mockResolvedValueOnce({ data: { proposal } });
  render(
    <MemoryRouter
      initialEntries={[
        '/finance/corrections?kind=ALLOCATION_REVERSAL&targetId=allocation1',
      ]}
    >
      <FinancialCorrectionsPage />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText('Evidence reference'), {
    target: { value: 'review-123' },
  });
  fireEvent.change(screen.getByLabelText('Reason'), {
    target: { value: 'Incorrect target' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Preview correction' }));
  expect(
    await screen.findByText(/outstanding changes from KES 0.00 to KES 100.00/),
  ).toBeInTheDocument();
  const submit = screen.getByRole('button', { name: 'Submit proposal' });
  expect(submit).toBeDisabled();
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'Submit for independent review' }),
  );
  fireEvent.click(submit);
  expect(
    await screen.findByText('Proposal proposal1 is pending.'),
  ).toBeInTheDocument();
  expect(mocks.post.mock.calls[1]?.[1]).toMatchObject({
    fingerprint: proposal.fingerprint,
    instructions: { targetId: 'allocation1' },
  });
});

it('requires checker confirmation in the approval queue and shows confirmed execution', async () => {
  mocks.get.mockResolvedValue({ data: { rows: [proposal], hasMore: false } });
  mocks.post.mockResolvedValue({
    data: {
      proposal: {
        ...proposal,
        status: 'EXECUTED',
        decision: {
          checkerId: 'checker',
          reason: 'Verified',
          recordedAt: '2026-11-30',
          execution: {
            result: { reference: 'REV-2026-000001' },
            effectiveDate: '2026-11-30',
          },
        },
      },
    },
  });
  render(<FinancialCorrectionsPage />, { wrapper: MemoryRouter });
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Allocation reversal · ALC-2026-000001 · pending',
    }),
  );
  const approve = screen.getByRole('button', { name: 'Approve and post' });
  expect(approve).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Review reason'), {
    target: { value: 'Verified' },
  });
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'I reviewed the evidence and ledger impact',
    }),
  );
  fireEvent.click(approve);
  expect(
    await screen.findByText('Posted REV-2026-000001 on 2026-11-30'),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(mocks.post).toHaveBeenCalledWith(
      '/finance/corrections/proposal1/decision',
      {
        disposition: 'APPROVED',
        verified: true,
        reason: 'Verified',
        fingerprint: proposal.fingerprint,
      },
    ),
  );
});

it('hides review actions from the maker', async () => {
  mocks.userId = 'maker';
  mocks.get.mockResolvedValue({ data: { rows: [proposal], hasMore: false } });
  render(<FinancialCorrectionsPage />, { wrapper: MemoryRouter });
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Allocation reversal · ALC-2026-000001 · pending',
    }),
  );
  expect(
    screen.getByText('A different administrator must review this proposal.'),
  ).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Approve and post' })).toBeNull();
});

it('records evidence with an explicit manual review confirmation', async () => {
  mocks.get.mockResolvedValue({ data: { rows: [], hasMore: false } });
  mocks.post.mockResolvedValue({
    data: { id: 'review-1', outcome: 'VERIFIED' },
  });
  render(
    <MemoryRouter
      initialEntries={[
        '/finance/evidence-reviews?paymentId=payment1&tenantId=tenant1',
      ]}
    >
      <FinancialEvidencePage />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText('Document reference'), {
    target: { value: 'document-1' },
  });
  fireEvent.change(screen.getByLabelText('Review findings'), {
    target: { value: 'Independent records matched' },
  });
  const save = screen.getByRole('button', { name: 'Save evidence review' });
  expect(save).toBeDisabled();
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'I checked the evidence and confirm these findings',
    }),
  );
  fireEvent.click(save);
  expect(
    await screen.findByText(/Review review-1 recorded as verified/),
  ).toBeInTheDocument();
  expect(mocks.post).toHaveBeenCalledWith('/finance/evidence-reviews', {
    kind: 'ATTRIBUTION',
    outcome: 'VERIFIED',
    method: 'MANUAL_DOCUMENT_REVIEW',
    paymentId: 'payment1',
    tenantId: 'tenant1',
    documentReference: 'document-1',
    findings: 'Independent records matched',
  });
});
