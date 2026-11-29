import { ChevronLeft, ChevronRight } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  className?: string;
  showPageNumbers?: boolean;
  maxPageNumbers?: number;
}

export function Pagination({
  currentPage,
  totalPages,
  onPageChange,
  className,
  showPageNumbers = true,
  maxPageNumbers = 5,
}: PaginationProps): JSX.Element | null {
  if (totalPages <= 1) return null;

  const pages = getPageNumbers(currentPage, totalPages, maxPageNumbers);

  return (
    <nav
      className={twMerge('flex items-center justify-center gap-2', className)}
      aria-label="Pagination"
    >
      <button
        type="button"
        onClick={() => onPageChange(currentPage - 1)}
        disabled={currentPage === 1}
        className={twMerge(
          'p-2 rounded-lg text-gray-500 hover:text-gray-700 hover:bg-gray-100',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          'focus:outline-none focus:ring-2 focus:ring-primary-500',
          'transition-colors duration-150'
        )}
        aria-label="Previous page"
        aria-disabled={currentPage === 1}
      >
        <ChevronLeft className="h-5 w-5" />
      </button>

      {showPageNumbers && (
        <div className="flex items-center gap-1" role="navigation" aria-label="Page numbers">
          {pages.map((page, index) => {
            if (page === '...') {
              return (
                <span key={`ellipsis-${index}`} className="px-2 text-gray-400">
                  ...
                </span>
              );
            }
            return (
              <button
                key={page}
                type="button"
                onClick={() => onPageChange(page)}
                className={twMerge(
                  'h-10 w-10 rounded-lg text-sm font-medium transition-colors duration-150',
                  'focus:outline-none focus:ring-2 focus:ring-primary-500',
                  page === currentPage
                    ? 'bg-primary-600 text-white'
                    : 'text-gray-500 hover:text-gray-700 hover:bg-gray-100'
                )}
                aria-label={`Page ${page}`}
                aria-current={page === currentPage ? 'page' : undefined}
              >
                {page}
              </button>
            );
          })}
        </div>
      )}

      <button
        type="button"
        onClick={() => onPageChange(currentPage + 1)}
        disabled={currentPage === totalPages}
        className={twMerge(
          'p-2 rounded-lg text-gray-500 hover:text-gray-700 hover:bg-gray-100',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          'focus:outline-none focus:ring-2 focus:ring-primary-500',
          'transition-colors duration-150'
        )}
        aria-label="Next page"
        aria-disabled={currentPage === totalPages}
      >
        <ChevronRight className="h-5 w-5" />
      </button>
    </nav>
  );
}

function getPageNumbers(currentPage: number, totalPages: number, maxPages: number): Array<number | '...'> {
  if (totalPages <= maxPages) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const half = Math.floor(maxPages / 2);
  const start = Math.max(1, currentPage - half);
  const end = Math.min(totalPages, start + maxPages - 1);

  const pages: Array<number | '...'> = [];

  if (start > 1) {
    pages.push(1);
    if (start > 2) pages.push('...');
  }

  for (let i = start; i <= end; i++) {
    pages.push(i);
  }

  if (end < totalPages) {
    if (end < totalPages - 1) pages.push('...');
    pages.push(totalPages);
  }

  return pages;
}