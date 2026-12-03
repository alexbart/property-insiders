import type { ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';
import { useAuth } from '@/features/auth/AuthContext';
import { Sidebar } from '@/components/sidebar/Sidebar';
import { Header } from '@/components/sidebar/Header';
import { useEffect, useState } from 'react';

interface AppLayoutProps {
  children: ReactNode;
  className?: string;
}

export function AppLayout({ children, className }: AppLayoutProps): JSX.Element {
  const { isAuthenticated, loading } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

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
    return <>{children}</>;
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
        />
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {children}
        </main>
        <footer className="bg-white border-t border-gray-200 mt-auto">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
            <p className="text-center text-sm text-gray-500">
              Property Insiders Commercial Agency Ltd. &copy; {new Date().getFullYear()}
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