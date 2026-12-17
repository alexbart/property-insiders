import { isAxiosError } from 'axios';

export type Assignment = {
  assigneeId: string;
  assignee: string;
  deadline: string;
  outcome: string;
  promisedOn: string | null;
  revision: number;
  settled: boolean;
};

export type CollectionRow = {
  chargeId: string | null;
  reference: string | null;
  leaseId: string;
  leaseReference: string;
  tenantName: string;
  property: string | null;
  unitReference: string | null;
  periodStart: string;
  dueDate: string | null;
  billed: string | null;
  allocated: string | null;
  outstanding: string | null;
  status: string;
  overdue: boolean;
  pendingPayment: boolean;
  contactPhone: string | null;
  task: Assignment | null;
};

export type Employee = { id: string; fullName: string | null; email: string };

export const field =
  'block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm';
export const outcomeLabel: Record<string, string> = {
  OPEN: 'Open',
  CONTACTED: 'Contacted',
  PROMISED: 'Promised to pay',
  DISPUTED: 'Disputed',
};

const kes = new Intl.NumberFormat('en-KE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const amount = (value: string | null) =>
  value === null ? '—' : kes.format(Number(value));
export const employeeName = (employee: Employee) =>
  employee.fullName
    ? employee.fullName + ' (' + employee.email + ')'
    : employee.email;
export function errorText(error: unknown) {
  return isAxiosError<{ error?: { message?: string } }>(error)
    ? (error.response?.data?.error?.message ??
        'Rent collections request failed.')
    : 'Rent collections request failed.';
}
