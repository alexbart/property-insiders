import type { Lease } from '@prisma/client';
import { moneyString } from './money';

export const calendar = (date: Date) => date.toISOString().slice(0, 10);
const days = (start: string, end: string) =>
  Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;

export function billingMonth(month: string) {
  const first = month + '-01';
  const end = new Date(first);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { first, last: calendar(end), days: end.getUTCDate() };
}

const prorationDivisor = 30;

export function prorate(amount: bigint, billableDays: number) {
  if (!Number.isInteger(billableDays) || billableDays < 0 || billableDays > 31)
    throw new RangeError('Expected 0 to 31 occupied calendar days');
  if (billableDays >= prorationDivisor) return amount;
  const denominator = BigInt(prorationDivisor);
  return (
    (2n * amount * BigInt(billableDays) + denominator) / (2n * denominator)
  );
}

export function calculateRent(lease: Lease, month: string, today: string) {
  const { first, last, days: monthDays } = billingMonth(month);
  const start = calendar(lease.startDate);
  const endDate = lease.actualEndDate ?? lease.endDate;
  const end = endDate ? calendar(endDate) : last;
  const periodStart = start > first ? start : first;
  const periodEnd = end < last ? end : last;
  const skip = (status: 'SKIPPED' | 'REVIEW', reason: string) =>
    ({ status, reason }) as const;
  if (month < today.slice(0, 7))
    return skip('REVIEW', 'HISTORICAL_RECOVERY_DISABLED');
  if (first > today) return skip('SKIPPED', 'BILLING_MONTH_NOT_ALLOWED');
  const startsThisMonth = start.slice(0, 7) === month;
  const scheduled = lease.status === 'SCHEDULED' && startsThisMonth;
  if (
    !scheduled &&
    (!lease.activatedAt ||
      !['ACTIVE', 'TERMINATED', 'EXPIRED'].includes(lease.status))
  )
    return skip('SKIPPED', 'LEASE_NOT_ACTIVATED');
  if (periodStart > periodEnd) return skip('SKIPPED', 'OUTSIDE_CONTRACT');
  if (
    !lease.signedDate ||
    calendar(lease.signedDate) > today ||
    !lease.moveInDate ||
    calendar(lease.moveInDate) !== start ||
    lease.currency !== 'KES'
  )
    return skip('REVIEW', 'VERIFY_CONTRACTUAL_TERMS');
  const monthlyRent = lease.monthlyRent.toFixed(2);
  const monthlyRentMinor = BigInt(monthlyRent.replace('.', ''));
  const billableDays = days(periodStart, periodEnd);
  const partialMonth = billableDays < monthDays;
  const amount = partialMonth
    ? prorate(monthlyRentMinor, billableDays)
    : monthlyRentMinor;
  if (amount <= 0n) return skip('SKIPPED', 'ZERO_CHARGE');
  const normalDueDate =
    month +
    '-' +
    String(Math.min(monthDays, lease.rentDueDay)).padStart(2, '0');
  const deposit =
    startsThisMonth && !lease.previousLeaseId
      ? lease.depositAmount.toFixed(2)
      : null;
  const calculation = {
    leaseId: lease.id,
    unitId: lease.unitId,
    month,
    periodStart,
    periodEnd,
    billableDays,
    monthDays,
    monthlyRent,
    dueDate: start > normalDueDate ? start : normalDueDate,
    amount: moneyString(amount),
    ...(partialMonth ? { prorationDivisor } : {}),
    ...(deposit === null
      ? {}
      : {
          moveIn: {
            depositAmount: deposit,
            total: moneyString(amount + BigInt(deposit.replace('.', ''))),
          },
        }),
    policyVersion: 'fixed-30-day-partial-month-half-up-v2',
    signedDate: calendar(lease.signedDate),
  };
  if (periodStart > today || scheduled || !lease.activatedAt) {
    return {
      ...calculation,
      ...skip(
        'SKIPPED',
        periodStart > today ? 'LEASE_NOT_STARTED' : 'LEASE_NOT_ACTIVATED',
      ),
    };
  }
  return {
    ...calculation,
    status: 'ELIGIBLE' as const,
    activatedAt: lease.activatedAt.toISOString(),
  };
}
