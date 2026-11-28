import type { ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';
import { useAuth } from '@/features/auth/AuthContext';
import { Button } from '@/components/ui/Button';
import { User, LogOut, Menu, X } from 'lucide-react';
import { useState } from 'react';

interface LayoutProps {
  children: ReactNode;
  className?: string;
}

export function Layout({ children, className }: LayoutProps): JSX.Element {
  const { user, logout, isAuthenticated, loading } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleLogout = () => {
    void logout();
  };

  return (
    <div className={twMerge('min-h-screen bg-gray-50 flex flex-col', className)}>
      <header className="bg-white border-b border-gray-200 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-primary-600 flex items-center justify-center">
                <span className="text-white font-bold text-sm">PI</span>
              </div>
              <span className="text-xl font-semibold text-gray-900">Property Insiders</span>
              <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded">v0.0.1</span>
            </div>

            <nav className="hidden md:flex items-center gap-6">
              {isAuthenticated ? (
                <>
                  <a href="/users" className="text-sm text-gray-600 hover:text-gray-900 font-medium">Users</a>
                  <a href="/roles" className="text-sm text-gray-600 hover:text-gray-900 font-medium">Roles</a>
                  <div className="flex items-center gap-3 pl-4 border-l border-gray-200">
                    {user && (
                      <div className="flex items-center gap-2">
                        <User className="w-4 h-4 text-gray-400" />
                        <span className="text-sm text-gray-700 font-medium">{user.email}</span>
                      </div>
                    )}
                    <Button variant="ghost" size="sm" onClick={handleLogout} disabled={loading}>
                      <LogOut className="w-4 h-4 mr-1" />
                      Logout
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <a href="/login" className="text-sm text-gray-600 hover:text-gray-900 font-medium">Sign in</a>
                </>
              )}
            </nav>

            <div className="md:hidden flex items-center">
              <button
                type="button"
                className="inline-flex items-center justify-center p-2 rounded-md text-gray-400 hover:text-gray-500 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary-500"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              >
                {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
              </button>
            </div>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-gray-200 py-4">
            <nav className="flex flex-col gap-4">
              {isAuthenticated ? (
                <>
                  <a href="/users" className="text-base text-gray-600 hover:text-gray-900 font-medium px-2 py-2">Users</a>
                  <a href="/roles" className="text-base text-gray-600 hover:text-gray-900 font-medium px-2 py-2">Roles</a>
                  <div className="flex items-center gap-3 px-2 py-2">
                    {user && (
                      <div className="flex items-center gap-2 flex-1">
                        <User className="w-5 h-5 text-gray-400" />
                        <span className="text-base text-gray-700 font-medium">{user.email}</span>
                      </div>
                    )}
                    <Button variant="outline" className="w-full" onClick={handleLogout} disabled={loading}>
                      <LogOut className="w-4 h-4 mr-2" />
                      Logout
                    </Button>
                  </div>
                </>
              ) : (
                <a href="/login" className="text-base text-gray-600 hover:text-gray-900 font-medium px-2 py-2">Sign in</a>
              )}
            </nav>
          </div>
        )}
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex-1">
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
  );
}