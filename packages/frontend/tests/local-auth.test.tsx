import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { App } from '@/App';
import { apiClient } from '@/lib/api';

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function mount(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
}

const password = 'test1234';
const email = 'sample@example.test';
const token = 'a'.repeat(64);

it.each(['activation', 'recovery'])('requests and confirms %s without auto-login', async purpose => {
  const get = vi.spyOn(apiClient, 'get').mockRejectedValue({ status: 401 });
  const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { delivery: purpose === 'activation' ? 'email' : 'outbox' } });
  mount(purpose === 'activation' ? '/auth/activate' : '/auth/forgot-password');
  await screen.findByLabelText('Email address');
  fill('Email address', email);
  fireEvent.click(screen.getByText('Request code'));
  await screen.findByLabelText('One-time code');
  expect(screen.getByText(purpose === 'activation' ? /check your email/ : /private local outbox/)).toBeVisible();
  expect(post).toHaveBeenCalledWith('/auth/password/' + purpose, { email }, expect.anything());
  expect(screen.getByLabelText('New password')).toHaveAttribute('minlength', '8');
  fireEvent.click(screen.getByLabelText('Show new password'));
  expect(screen.getByLabelText('New password')).toHaveAttribute('type', 'text');
  expect(screen.getByLabelText('Confirm new password')).toHaveAttribute('type', 'password');
  fireEvent.click(screen.getByLabelText('Hide new password'));
  fireEvent.click(screen.getByLabelText('Show password confirmation'));
  expect(screen.getByLabelText('Confirm new password')).toHaveAttribute('type', 'text');
  expect(screen.getByLabelText('New password')).toHaveAttribute('type', 'password');
  fill('One-time code', token);
  fill('New password', password);
  fill('Confirm new password', password + 'x');
  const submit = screen.getByRole('button', { name: purpose === 'activation' ? 'Activate account' : 'Reset password' });
  fireEvent.click(submit);
  expect(await screen.findByText(/do not match/)).toBeVisible();
  expect(post).toHaveBeenCalledTimes(1);
  fill('Confirm new password', password);
  post.mockRejectedValueOnce(new Error('Invalid or expired password request'));
  fireEvent.click(submit);
  await screen.findByText(/Invalid or expired/);
  fireEvent.click(submit);
  expect(await screen.findByText(/Your password is ready/)).toBeVisible();
  expect(post).toHaveBeenLastCalledWith('/auth/password/' + purpose + '/confirm', { token, password }, expect.anything());
  expect(get).toHaveBeenCalledTimes(1);
});

afterEach(() => { vi.mocked(apiClient.get).mockRestore(); vi.mocked(apiClient.post).mockRestore(); });

it('requires temporary password rotation, restores the session and handles expiry', async () => {
  const profile = { email, roles: ['AGENT'], permissions: [] };
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: profile }).mockRejectedValueOnce({ status: 401 });
  const post = vi.spyOn(apiClient, 'post').mockRejectedValueOnce({ code: 'PASSWORD_CHANGE_REQUIRED' })
    .mockResolvedValue({ data: null });
  const view = mount('/dashboard');
  await screen.findByLabelText('Email address');
  fill('Email address', email);
  fill('Password', password);
  fireEvent.click(screen.getByText('Sign in'));
  await screen.findByLabelText('New password');
  fill('New password', password + '2');
  fill('Confirm new password', password + '2');
  fireEvent.click(screen.getByText('Change password and sign in'));
  await screen.findByText(/No operational dashboard/);
  expect(post).toHaveBeenLastCalledWith('/auth/login', { email, password, newPassword: password + '2' }, expect.anything());
  view.unmount();
  mount('/dashboard');
  await screen.findByText(/No operational dashboard/);
  fireEvent(window, new CustomEvent('session:expired'));
  await screen.findByLabelText('Email address');
});

it('requests an administrator OTP only after password verification', async () => {
  vi.spyOn(apiClient, 'get').mockRejectedValueOnce({ status: 401 })
    .mockResolvedValue({ data: { email, roles: ['ADMIN'], permissions: [] } });
  const post = vi.spyOn(apiClient, 'post').mockRejectedValueOnce({ code: 'MFA_REQUIRED' })
    .mockResolvedValue({ data: null });
  mount('/login');
  await screen.findByLabelText('Email address');
  fill('Email address', email);
  fill('Password', password);
  expect(screen.queryByLabelText('Authenticator code')).toBeNull();
  fireEvent.click(screen.getByText('Sign in'));
  await screen.findByLabelText('Authenticator code');
  fill('Authenticator code', '012345');
  fireEvent.click(screen.getByText('Sign in'));
  await screen.findByText(/No operational dashboard/);
  expect(post).toHaveBeenLastCalledWith('/auth/login', expect.objectContaining({ email, password, otp: '012345' }), expect.anything());
});
