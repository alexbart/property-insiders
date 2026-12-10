import type { HTMLAttributes } from 'react';
import { forwardRef } from 'react';
import { twMerge } from 'tailwind-merge';

interface TableProps extends HTMLAttributes<HTMLTableElement> {
  scrollLabel?: string;
}

export const Table = forwardRef<HTMLTableElement, TableProps>(
  ({ className, children, scrollLabel, ...props }, ref) => (
    <div
      className={twMerge(
        'overflow-x-auto',
        scrollLabel && 'rounded-lg border border-gray-200 focus-ring dark:border-slate-700'
      )}
      role={scrollLabel ? 'region' : undefined}
      aria-label={scrollLabel}
      tabIndex={scrollLabel ? 0 : undefined}
    >
      <table
        ref={ref}
        className={twMerge('w-full caption-bottom text-sm', className)}
        {...props}
      >
        {children}
      </table>
    </div>
  )
);

Table.displayName = 'Table';

export function RegisterTable({
  label,
  children,
}: {
  label: string;
  children: TableProps['children'];
}) {
  return (
    <Table
      aria-label={label}
      scrollLabel={label + ' register'}
      className="min-w-[54rem] text-left [&_td]:py-3 [&_th]:h-auto [&_th]:py-3 [&_th]:font-semibold [&_th]:text-gray-700 [&_thead]:bg-gray-50 [&_thead_tr]:hover:bg-transparent dark:[&_thead]:bg-slate-800 dark:[&_th]:text-slate-200 dark:[&_tr]:border-slate-700 dark:[&_tbody_tr]:hover:bg-slate-800/60"
    >
      {children}
    </Table>
  );
}

interface TableHeaderProps extends HTMLAttributes<HTMLTableSectionElement> {}

export const TableHeader = forwardRef<HTMLTableSectionElement, TableHeaderProps>(
  ({ className, children, ...props }, ref) => (
    <thead ref={ref} className={twMerge('[&_tr]:border-b', className)} {...props}>
      {children}
    </thead>
  )
);

TableHeader.displayName = 'TableHeader';

interface TableBodyProps extends HTMLAttributes<HTMLTableSectionElement> {}

export const TableBody = forwardRef<HTMLTableSectionElement, TableBodyProps>(
  ({ className, children, ...props }, ref) => (
    <tbody ref={ref} className={twMerge('[&_tr:last-child]:border-0', className)} {...props}>
      {children}
    </tbody>
  )
);

TableBody.displayName = 'TableBody';

interface TableRowProps extends HTMLAttributes<HTMLTableRowElement> {}

export const TableRow = forwardRef<HTMLTableRowElement, TableRowProps>(
  ({ className, children, ...props }, ref) => (
    <tr
      ref={ref}
      className={twMerge('border-b border-gray-200 transition-colors hover:bg-gray-50 data-[state=selected]:bg-primary-50', className)}
      {...props}
    >
      {children}
    </tr>
  )
);

TableRow.displayName = 'TableRow';

interface TableHeadProps extends HTMLAttributes<HTMLTableCellElement> {
  width?: string;
}

export const TableHead = forwardRef<HTMLTableCellElement, TableHeadProps>(
  ({ className, width, children, ...props }, ref) => (
    <th
      ref={ref}
      style={{ width }}
      className={twMerge('h-12 px-4 text-left align-middle font-medium text-gray-500 [&:has([role=checkbox])]:pr-0', className)}
      {...props}
    >
      {children}
    </th>
  )
);

TableHead.displayName = 'TableHead';

interface TableCellProps extends HTMLAttributes<HTMLTableCellElement> {
  colSpan?: number;
}

export const TableCell = forwardRef<HTMLTableCellElement, TableCellProps>(
  ({ className, children, ...props }, ref) => (
    <td
      ref={ref}
      className={twMerge('p-4 align-middle [&:has([role=checkbox])]:pr-0', className)}
      {...props}
    >
      {children}
    </td>
  )
);

TableCell.displayName = 'TableCell';

interface TableCaptionProps extends HTMLAttributes<HTMLTableCaptionElement> {}

export const TableCaption = forwardRef<HTMLTableCaptionElement, TableCaptionProps>(
  ({ className, children, ...props }, ref) => (
    <caption ref={ref} className={twMerge('mt-4 text-sm text-gray-500', className)} {...props}>
      {children}
    </caption>
  )
);

TableCaption.displayName = 'TableCaption';