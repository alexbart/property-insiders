import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { PropertyCreatePage } from '@/features/properties/PropertyCreatePage';

const mocks = vi.hoisted(() => ({ create: vi.fn(), post: vi.fn(), admin: vi.fn() }));
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ hasPermission: () => true, hasRole: mocks.admin }),
}));
vi.mock('@/features/properties/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/features/properties/api')>(),
  createProperty: mocks.create,
  listLandlordsForSelection: async () => [],
}));
vi.mock('@/lib/api', () => ({ apiClient: { post: mocks.post } }));

function Detail() {
  const { state } = useLocation();
  return <><h1>Saved property</h1>{state?.photoFailures?.map((failure: string) => <p key={failure}>{failure}</p>)}</>;
}

function show() {
  render(<MemoryRouter initialEntries={['/properties/new']}><Routes>
    <Route path="/properties/new" element={<PropertyCreatePage />} />
    <Route path="/properties/:id" element={<Detail />} />
  </Routes></MemoryRouter>);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockReturnValue(true);
  mocks.create.mockResolvedValue({ id: 'property-1' });
});

it('creates the property once and reports a failed photo separately', async () => {
  mocks.post.mockResolvedValueOnce({ data: { id: 'photo-1' } }).mockRejectedValueOnce(new Error('offline'));
  show();
  fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Example Court' } });
  const files = [
    new File(['image'], 'front.png', { type: 'image/png' }),
    new File(['image'], 'rear.png', { type: 'image/png' }),
  ];
  fireEvent.change(screen.getByLabelText('Choose property photos'), { target: { files } });
  fireEvent.click(screen.getByRole('button', { name: 'Create Property' }));
  await screen.findByRole('heading', { name: 'Saved property' });
  expect(mocks.create).toHaveBeenCalledTimes(1);
  expect(mocks.post).toHaveBeenCalledTimes(2);
  expect(mocks.post).toHaveBeenNthCalledWith(1, '/properties/property-1/photos', files[0], {
    params: { name: 'front.png' },
    headers: { 'Content-Type': 'image/png' },
  });
  expect(screen.getByText(/rear.png: Photo upload failed/)).toBeInTheDocument();
});

it('keeps the upload field private to users eligible for the gallery endpoint', () => {
  mocks.admin.mockReturnValue(false);
  show();
  expect(screen.queryByLabelText('Choose property photos')).not.toBeInTheDocument();
});
