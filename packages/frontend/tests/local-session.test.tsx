// @vitest-environment-options {"url":"https://127.0.0.1:3445/"}
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { App } from '@/App';

const dashboards = {
  ADMIN: 'Recent activity',
  LANDLORD: 'My portfolio',
  TENANT: 'My tenancies',
  PROPERTY_MANAGER: 'Managed properties',
  OPERATIONS_OFFICER: 'Assigned properties',
  AGENT: 'No operational dashboard is assigned to your role.',
  CARETAKER: 'No operational dashboard is assigned to your role.',
  FINANCE_OFFICER: 'No operational dashboard is assigned to your role.',
};

async function checkDashboard(heading: string) {
  const main = await screen.findByRole('main', {}, { timeout: 10000 });
  expect(await within(main).findByText(heading, {}, { timeout: 10000 })).toBeVisible();
}

function openDashboard() {
  return render(<MemoryRouter initialEntries={['/dashboard']}><App /></MemoryRouter>);
}

// Run only with the companion disposable backend fixture.
it.runIf(process.env.PI_SESSION_TEST === '1').each(Object.entries(dashboards))(
  'signs in, reloads and signs out %s over HTTPS', async (role, heading) => {
    const view = openDashboard();
    fireEvent.change(await screen.findByLabelText('Email address', {}, { timeout: 5000 }), { target: { value: role + '@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'synthetic fixture password' } });
    fireEvent.click(screen.getByText('Sign in'));
    await checkDashboard(heading);
    expect(document.cookie).not.toContain('pi_session');
    view.unmount();
    const restored = openDashboard();
    await checkDashboard(heading);
    fireEvent.click(screen.getByLabelText('User menu'));
    fireEvent.click(screen.getByText('Logout'));
    await screen.findByLabelText('Email address', {}, { timeout: 5000 });
    restored.unmount();
    openDashboard();
    await screen.findByLabelText('Email address', {}, { timeout: 5000 });
  }, 45000);
