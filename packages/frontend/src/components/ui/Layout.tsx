import type { ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';

interface LayoutProps {
  children: ReactNode;
  className?: string;
}

export function Layout({ children, className }: LayoutProps): JSX.Element {
  return (
    <div className={twMerge('min-h-screen bg-gray-50', className)}>
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-primary-600 flex items-center justify-center">
                <span className="text-white font-bold text-sm">PI</span>
              </div>
              <span className="text-xl font-semibold text-gray-900">Property Insiders</span>
              <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded">v0.0.1</span>
            </div>
            <nav className="flex items-center gap-4">
              <a href="/health" className="text-sm text-gray-600 hover:text-gray-900">Health</a>
              <a href="/api/docs" target="_blank" rel="noopener noreferrer" className="text-sm text-primary-600 hover:text-primary-700">API Docs</a>
            </nav>
          </div>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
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