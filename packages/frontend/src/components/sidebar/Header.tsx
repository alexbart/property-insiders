import { NavLink, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { Dialog } from '@headlessui/react';
import { useNavigationSections } from './navigation';
import { twMerge } from 'tailwind-merge';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/features/auth/AuthContext';
import { User, LogOut, Menu, Bell, Moon, Sun, ChevronDown, Search, Settings, X } from 'lucide-react';

interface HeaderProps {
  onMenuClick: () => void;
  darkTheme: boolean;
  onToggleTheme: () => void;
}

export function Header({ onMenuClick, darkTheme, onToggleTheme }: HeaderProps): JSX.Element {
  const { user, logout, loading, hasPermission, hasRole } = useAuth();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const canReview = hasRole('ADMIN') && hasPermission('system:admin');
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [notificationError, setNotificationError] = useState(false);

  useEffect(() => {
    if (!canReview) {
      setPendingCount(null);
      setNotificationError(false);
      return;
    }
    let current = true;
    let latest = 0;
    async function refresh() {
      const request = ++latest;
      try {
        const { data } = await apiClient.get<{ count: number }>('/approvals/pending-count');
        if (current && request === latest) {
          setPendingCount(data.count);
          setNotificationError(false);
        }
      } catch {
        if (current && request === latest) {
          setPendingCount(null);
          setNotificationError(true);
        }
      }
    }
    void refresh();
    window.addEventListener('approval-inbox-changed', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      current = false;
      window.removeEventListener('approval-inbox-changed', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [canReview, notificationsOpen, user?.id]);


  const noticeStaff = hasRole('ADMIN') && hasPermission('lease:terminate');
  const noticeTenant = hasRole('TENANT') && hasPermission('maintenance:own');
  const [noticeSummary, setNoticeSummary] = useState<Partial<Record<'SUBMITTED' | 'ACCEPTED' | 'REJECTED', number>>>({});
  useEffect(() => {
    setNoticeSummary({});
    if (!notificationsOpen || (!noticeStaff && !noticeTenant)) return;
    let current = true;
    const endpoint = noticeStaff ? '/admin/tenant-notices' : '/tenant/notices';
    void apiClient.get<{ counts: typeof noticeSummary }>(endpoint + '/status-summary').then(
      ({ data }) => { if (current) setNoticeSummary(data.counts); },
      () => { if (current) setNoticeSummary({}); },
    );
    return () => { current = false; };
  }, [notificationsOpen, noticeStaff, noticeTenant, user?.id]);
  const pendingNotices = noticeSummary.SUBMITTED ?? 0;
  const acceptedNotices = noticeSummary.ACCEPTED ?? 0;
  const rejectedNotices = noticeSummary.REJECTED ?? 0;
  const hasNoticeSummary = pendingNotices + acceptedNotices + rejectedNotices > 0;

  const depositEnabled = import.meta.env.DEV || import.meta.env.VITE_HOSTED_UAT === 'true';
  const depositTenant = hasRole('TENANT');
  const depositAccess = depositEnabled && (depositTenant || ['ADMIN', 'FINANCE_OFFICER', 'CARETAKER', 'PROPERTY_MANAGER', 'LANDLORD'].some(role => hasRole(role)));
  const [depositAlerts, setDepositAlerts] = useState(0);
  useEffect(() => {
    setDepositAlerts(0);
    if (!notificationsOpen || !depositEnabled || !depositTenant) return;
    let current = true;
    void apiClient.get<{ count: number }>('/deposit-deductions/notifications').then(
      ({ data }) => { if (current) setDepositAlerts(data.count); },
      () => { if (current) setDepositAlerts(0); },
    );
    return () => { current = false; };
  }, [notificationsOpen, depositEnabled, depositTenant, user?.id]);
  const sections = useNavigationSections();
  const navigate = useNavigate();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const shortcuts = sections.flatMap((section) => section.items).filter((item) =>
    ['/dashboard', '/properties', '/finance', '/operational-dashboard', '/my-maintenance'].includes(item.href),
  );
  const matches = sections.flatMap((section) =>
    section.items.filter((item) => (item.name + ' ' + section.label).toLowerCase().includes(query.trim().toLowerCase())),
  );

  function openSearch() {
    setQuery('');
    setUserMenuOpen(false);
    setNotificationsOpen(false);
    setSearchOpen(true);
  }

  function closeSearch() {
    setSearchOpen(false);
  }

  const handleLogout = async () => {
    await logout();
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-2 h-16">
          {/* Left side - Mobile menu toggle & collapse toggle */}
          <div className="flex items-center gap-4">
            <button
              type="button"
              className="lg:hidden inline-flex items-center justify-center p-2 rounded-md text-slate-300 hover:bg-white/10 hover:text-white focus:outline-none focus:ring-2 focus:ring-inset focus:ring-teal-300"
              onClick={onMenuClick}
              aria-label="Open menu"
            >
              <Menu className="w-6 h-6" aria-hidden="true" />
            </button>

            <button type="button" onClick={openSearch}
              className="flex min-h-9 items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-2.5 text-sm text-slate-200 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-300"
              aria-label="Search pages" aria-haspopup="dialog">
              <Search className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Search pages</span>
            </button>
          </div>

          {/* Right side - Notifications, User menu */}
          <div className="flex items-center gap-2 sm:gap-3">
            <button type="button" onClick={onToggleTheme} aria-label="Dark theme" aria-pressed={darkTheme}
              title={darkTheme ? 'Switch to light theme' : 'Switch to dark theme'}
              className="rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-300">
              {darkTheme ? <Sun className="h-5 w-5" aria-hidden="true" /> : <Moon className="h-5 w-5" aria-hidden="true" />}
            </button>
            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                className="relative p-2 rounded-full text-slate-300 hover:bg-white/10 hover:text-white focus:outline-none focus:ring-2 focus:ring-teal-300"
                onClick={() => setNotificationsOpen(!notificationsOpen)}
                aria-label="Notifications"
                aria-expanded={notificationsOpen}
              >
                <Bell className="w-5 h-5" aria-hidden="true" />
                {canReview && Boolean(pendingCount) && <span aria-label="Pending approvals" className="absolute right-0 top-0 rounded-full bg-teal-400 px-1 text-xs font-semibold text-slate-950">{pendingCount}</span>}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-5rem)] bg-white rounded-lg shadow-lg border border-gray-200 py-2 z-50">
                  <div className="px-4 py-3 border-b border-gray-200">
                    <h3 className="text-sm font-semibold text-gray-900">Notifications</h3>
                  </div>
                  <div className="py-2">

                    {depositAlerts > 0 && <NavLink to="/deposit-deductions" onClick={() => setNotificationsOpen(false)}
                    className="block px-4 py-2 text-sm hover:bg-slate-100">
                    Deposit statements awaiting acknowledgement ({depositAlerts})
                  </NavLink>}
                  {hasNoticeSummary && (
                      <NavLink to={noticeStaff ? '/tenant-notices' : '/my-notices'} onClick={() => setNotificationsOpen(false)}
                        className="block px-4 py-2 text-sm font-medium text-primary-700">
                        {noticeStaff ? 'Tenant notices awaiting review (' + pendingNotices + ')' :
                          'Move-out notices · ' + pendingNotices + ' pending, ' + acceptedNotices + ' accepted, ' + rejectedNotices + ' rejected'}
                      </NavLink>
                    )}
                    {canReview && pendingCount ? (
                      <NavLink to="/approvals" onClick={() => setNotificationsOpen(false)} className="block px-4 py-2 text-sm font-medium text-primary-700">
                        Pending approvals ({pendingCount})
                      </NavLink>
                    ) : !hasNoticeSummary && depositAlerts === 0 && <p className="px-4 text-sm text-gray-500">
                      {canReview && notificationError ? 'Pending approvals unavailable' : canReview && pendingCount === null ? 'Loading notifications…' : 'No new notifications'}
                    </p>}
                  </div>
                </div>
              )}
            </div>

            {/* User menu */}
            <div className="relative">
              <button
                type="button"
                className="flex items-center gap-3 p-2 rounded-lg hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-teal-300"
                onClick={() => setUserMenuOpen(!userMenuOpen)}
                aria-label="User menu"
                aria-expanded={userMenuOpen}
                aria-haspopup="true"
              >
                <div className="w-8 h-8 rounded-full bg-primary-100 flex items-center justify-center">
                  <User className="w-5 h-5 text-primary-600" aria-hidden="true" />
                </div>
                <div className="hidden md:block text-left">
                  <p className="text-sm font-medium text-white truncate max-w-xs">{user?.email || 'User'}</p>
                  <p className="text-xs text-slate-300 truncate max-w-xs">
                    {user?.roles.length ? user.roles[0] : 'No role'}
                  </p>
                </div>
                <ChevronDown className="w-4 h-4 text-gray-400 hidden md:block" aria-hidden="true" />
              </button>

              {userMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setUserMenuOpen(false)}
                    aria-hidden="true"
                  />
                  <div className="absolute right-0 mt-2 w-56 bg-white rounded-lg shadow-lg border border-gray-200 py-2 z-50">
                    <div className="px-4 py-3 border-b border-gray-200">
                      <p className="text-sm font-medium text-gray-900 truncate">{user?.email}</p>
                      <p className="text-xs text-gray-500 truncate">
                        {user?.roles.length ? user.roles.join(', ') : 'No roles assigned'}
                      </p>
                    </div>
                    <nav className="py-1" aria-label="User menu">
                      <NavLink
                        to="/profile"
                        className="flex items-center gap-3 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
                        onClick={() => setUserMenuOpen(false)}
                      >
                        <User className="w-4 h-4" aria-hidden="true" />
                        Profile
                      </NavLink>
                      {hasRole('ADMIN') && hasPermission('system:admin') && (
                        <NavLink
                          to="/settings"
                          className="flex items-center gap-3 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
                          onClick={() => setUserMenuOpen(false)}
                        >
                          <Settings className="w-4 h-4" aria-hidden="true" />
                          Settings
                        </NavLink>
                      )}
                      {depositAccess && (
                        <NavLink to="/deposit-deductions" onClick={() => setUserMenuOpen(false)}
                          className="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
                          Deposit deduction review
                        </NavLink>
                      )}
                      <hr className="my-1 border-gray-200" />
                      <button
                        type="button"
                        className="flex items-center gap-3 w-full px-4 py-2 text-sm text-accent-600 hover:bg-gray-50"
                        onClick={() => { void handleLogout(); }}
                        disabled={loading}
                      >
                        <LogOut className="w-4 h-4" aria-hidden="true" />
                        Logout
                      </button>
                    </nav>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      {shortcuts.length > 0 && (
        <nav aria-label="Quick navigation" className="border-t border-white/10">
          <div className="mx-auto flex max-w-7xl gap-4 overflow-x-auto px-4 sm:px-6 lg:px-8">
            {shortcuts.map((item) => (
              <NavLink key={item.href} to={item.href} className={({ isActive }) => twMerge(
                'shrink-0 border-b-2 px-1 py-2.5 text-sm font-medium',
                isActive ? 'border-teal-300 text-teal-200' : 'border-transparent text-slate-300 hover:text-white',
              )}>{item.name}</NavLink>
            ))}
          </div>
        </nav>
      )}
      <Dialog open={searchOpen} onClose={closeSearch} initialFocus={searchInput} className="relative z-50">
        <div className="fixed inset-0 bg-slate-950/50" aria-hidden="true" />
        <div className="fixed inset-0 overflow-y-auto px-4 pt-[min(16vh,8rem)]">
          <Dialog.Panel className="mx-auto max-w-xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between px-4 pt-3">
              <Dialog.Title className="font-semibold text-slate-900">Search pages</Dialog.Title>
              <button type="button" aria-label="Close search" onClick={closeSearch} className="rounded p-2 text-slate-600 hover:bg-slate-100">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <form className="flex items-center gap-2 border-b border-slate-200 px-4 pb-2 text-slate-600" onSubmit={(event) => {
              event.preventDefault();
              if (!matches[0]) return;
              closeSearch();
              navigate(matches[0].href);
            }}>
              <Search className="h-5 w-5 shrink-0" aria-hidden="true" />
              <input ref={searchInput} value={query} onChange={(event) => setQuery(event.target.value)}
                aria-label="Find a page" placeholder="Find a page" type="search"
                className="h-11 min-w-0 flex-1 rounded-md px-2 text-sm text-slate-900 focus:outline-teal-700" />
            </form>
            {matches.length > 0 ? (
              <ul className="max-h-[45vh] overflow-y-auto p-2">
                {matches.map((item) => (
                  <li key={item.href}>
                    <NavLink to={item.href} onClick={closeSearch} className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-slate-800 hover:bg-teal-50 focus-visible:outline-teal-700">
                      <item.icon className="h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
                      {item.name}
                    </NavLink>
                  </li>
                ))}
              </ul>
            ) : <p role="status" className="p-4 text-sm text-slate-600">No matching pages.</p>}
          </Dialog.Panel>
        </div>
      </Dialog>
    </header>
  );
}