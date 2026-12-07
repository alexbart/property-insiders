import { BookOpen, MapPin, Phone } from 'lucide-react';
import type { ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';
import { useAuth } from '@/features/auth/AuthContext';
import { Sidebar } from '@/components/sidebar/Sidebar';
import { CompanyLogo } from '@/components/ui/CompanyLogo';
import { Header } from '@/components/sidebar/Header';
import { useEffect, useState } from 'react';

interface AppLayoutProps {
  children: ReactNode;
  className?: string;
}

function HostedUatBanner(): JSX.Element | null {
  if (import.meta.env.VITE_HOSTED_UAT !== 'true') return null;

  return (
    <aside aria-label="Test environment" className="border-b border-amber-800 bg-amber-100 px-4 py-2 text-center text-sm text-amber-950">
      <strong>UAT environment</strong> · Use test records and simulated transactions only.
    </aside>
  );
}

export function AppLayout({ children, className }: AppLayoutProps): JSX.Element {
  const { isAuthenticated, loading } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [darkTheme, setDarkTheme] = useState(() => {
    try {
      return window.localStorage.getItem('property-insiders-theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!isAuthenticated) return;
    document.documentElement.dataset['appTheme'] = darkTheme ? 'dark' : 'light';
    try {
      window.localStorage.setItem('property-insiders-theme', darkTheme ? 'dark' : 'light');
    } catch {
      // The toggle still works for this session when storage is unavailable.
    }
    return () => { delete document.documentElement.dataset['appTheme']; };
  }, [darkTheme, isAuthenticated]);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    function closeMobileNavigation(event: MediaQueryListEvent) {
      if (event.matches) setSidebarOpen(false);
    }
    desktop.addEventListener('change', closeMobileNavigation);
    return () => desktop.removeEventListener('change', closeMobileNavigation);
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary-600 border-t-transparent" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <><HostedUatBanner />{children}</>;
  }

  const handleMenuClick = () => setSidebarOpen(true);
  const handleSidebarClose = () => setSidebarOpen(false);
  const handleToggleSidebarCollapse = () => setSidebarCollapsed((value) => !value);

  return (
    <div className={twMerge('min-h-screen bg-gray-50 flex', className)}>
      <Sidebar
        isOpen={sidebarOpen}
        onClose={handleSidebarClose}
        onToggleCollapse={handleToggleSidebarCollapse}
        collapsed={sidebarCollapsed}
      />
      <div className="flex-1 flex flex-col min-w-0">
        <Header
          onMenuClick={handleMenuClick}
          darkTheme={darkTheme}
          onToggleTheme={() => setDarkTheme((value) => !value)}
        />
        <HostedUatBanner />
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {children}
        </main>
        <footer className="mt-auto border-t border-slate-200 bg-white">
          <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6 lg:px-8">
            <div className="flex items-center gap-3">
              <CompanyLogo className="h-12 w-12" />
              <p className="font-semibold text-slate-900">Building Value, Securing Your Future.</p>
            </div>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-600">
              Property Insiders Commercial Agency Ltd. connects you with verified plots, commercial spaces, and construction solutions across Eldama Ravine.
            </p>
            <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700" aria-label="Company contact information">
              <li className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4 text-teal-700" aria-hidden="true" />Eldama Ravine, Kenya</li>
              <li>
                <a href="tel:+254723030033" className="inline-flex items-center gap-1.5 hover:underline">
                  <Phone className="h-4 w-4 text-teal-700" aria-hidden="true" />+254 723 030 033
                </a>
              </li>
              <li>
                <a href="https://www.facebook.com/p/Property-Insiders-Commercial-Agency-Ltd-100063897944108/"
                  className="inline-flex items-center gap-1.5 hover:underline">
                  <BookOpen className="h-4 w-4 text-teal-700" aria-hidden="true" />Facebook
                </a>
              </li>
            </ul>
            <p className="mt-5 border-t border-slate-200 pt-4 text-xs text-slate-600">
              © {new Date().getFullYear()} Property Insiders Commercial Agency Ltd.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}

// Keep the old Layout for public pages (login, etc.)
export function Layout({ children, className }: AppLayoutProps): JSX.Element {
  const { loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary-600 border-t-transparent" />
      </div>
    );
  }

  return <AppLayout className={className ?? ''}>{children}</AppLayout>;
}