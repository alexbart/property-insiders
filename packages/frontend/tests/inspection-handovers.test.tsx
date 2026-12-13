import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiClient: api }));
vi.mock('@/features/agreements/AgreementSigning', () => ({
  SignaturePad: ({ onChange }: { onChange: (value: number[][][]) => void }) =>
    <button onClick={() => onChange([[[0, 0], [1, 1]]])}>Draw test signature</button>,
}));

it('requires the issued PDF, then acknowledges and signs the exact handover version', async () => {
  vi.stubEnv('VITE_HANDOVER_UAT_ENABLED', 'true');
  vi.stubEnv('VITE_HOSTED_UAT', 'true');
  const { InspectionHandoversPage } = await import('@/features/inspections/InspectionHandoversPage');
  const hash = 'a'.repeat(64);
  const row = {
    id: 'case', lease: 'LSE-UAT', kind: 'MOVE_IN', version: 1, current: true, property: 'Synthetic property',
    unit: 'UAT-1', tenant: 'Synthetic tenant', handoverOn: '2026-01-01',
    findings: [{ key: 'door', label: 'Door and window system', condition: 'SATISFACTORY', summary: '' }],
    issuedHash: hash, signedHash: null, custodyVerified: true,
    deposit: { amountMinor: 15000, paidOn: '2026-01-01', reference: 'DEP-UAT' },
    goodwill: { amountMinor: 5000, paidOn: '2026-01-01', reference: 'GW-UAT', payer: 'Test tenant', payee: 'Test landlord' },
    actions: ['ACKNOWLEDGE'],
  };
  let acknowledged = false;
  api.get.mockImplementation((path: string) => Promise.resolve(path.endsWith('/document')
    ? { data: new Blob(['synthetic PDF']) }
    : { data: { items: [acknowledged ? { ...row, actions: ['SIGN_TENANT'], acknowledgedAt: '2026-01-01T12:00:00Z' } : row], next: null } }));
  api.post.mockImplementation((_path: string, body: { action: string }) => {
    if (body.action === 'ACKNOWLEDGE') acknowledged = true;
    return Promise.resolve({});
  });
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(() => 'blob:synthetic'), revokeObjectURL: vi.fn(),
  }));
  const click = vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(() => {});
  try {
    render(<MemoryRouter><InspectionHandoversPage /></MemoryRouter>);
    expect(await screen.findByRole('table')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'View handover LSE-UAT version 1' }));
    expect(await screen.findByRole('dialog', { name: /LSE-UAT/ })).toBeVisible();
    expect(screen.getByRole('table', { name: 'Inspection findings' })).toBeVisible();
    const acknowledge = await screen.findByRole('button', { name: 'Acknowledge receipt' });
    expect(acknowledge).toBeDisabled();
    expect(screen.getByText(/KES 150.00.*DEP-UAT/)).toBeVisible();
    expect(screen.getByText(/KES 50.00.*GW-UAT/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Download issued PDF' }));
    await waitFor(() => expect(acknowledge).toBeEnabled());
    fireEvent.click(acknowledge);
    const sign = await screen.findByRole('button', { name: 'Sign handover' });
    expect(sign).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Draw test signature' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /consent to sign/ }));
    fireEvent.click(sign);
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/inspection-handovers/case/actions', {
      action: 'SIGN_TENANT', hash, consent: true, strokes: [[[0,0],[1,1]]],
    }));
  } finally {
    click.mockRestore();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
}, 15000);
