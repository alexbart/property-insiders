import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { FormerOwnerDisclosurePage } from '@/features/finance/FormerOwnerDisclosurePage';
const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({
  apiClient: { get: mocks.get, post: mocks.post },
}));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: () => true }),
}));
it('lets staff inspect the exact review artifact while release controls remain absent', async () => {
  const root = '/admin/former-owner-disclosures';
  const proof = {
    id: 'verification-version',
    personReference: 'verified-person',
    relationship: 'FORMER_OWNER',
    evidenceType: 'IDENTITY_DOCUMENT',
    evidenceReference: 'Protected evidence record',
    authorityReference: null,
    verifierId: 'independent-verifier',
    recordedAt: '2026-11-01T09:00:00Z',
    expiresAt: '2026-12-01T09:00:00Z',
    outcome: 'VERIFIED',
  };
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve({
      data:
        path === root
          ? { rows: [{ id: 'case-a', createdAt: '2026-11-01' }] }
          : path.endsWith('/review-artifact')
            ? {
                recipientVerification: proof,
                preview: '"Field","Value"\n"RENT_BILLED","100.00"',
              }
            : {
                id: 'case-a',
                state: 'UNDER_REVIEW',
                legalHold: false,
                request: { propertyId: 'property', recipientId: 'recipient' },
                artifact: { sha256: 'a'.repeat(64) },
                events: [],
                recipientVerifications: [proof],
              },
    }),
  );
  render(
    <MemoryRouter>
      <FormerOwnerDisclosurePage />
    </MemoryRouter>,
  );
  await screen.findByRole('option', { name: /case-a/ });
  fireEvent.change(screen.getByLabelText('Recent cases'), {
    target: { value: 'case-a' },
  });
  expect(await screen.findByRole('button', { name: 'Approve' })).toBeDisabled();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Preview exact CSV' }),
  );
  expect(
    await screen.findByText('Protected evidence record'),
  ).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  expect(await screen.findByText(/RENT_BILLED/)).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /release|download|delete/i }),
  ).not.toBeInTheDocument();
});
