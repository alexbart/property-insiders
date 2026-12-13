const monthlyCents = 20000;
export const monthlyAmount = '200.00';

export type Occupancy = {
  reference: string;
  start: Date;
  end: Date | null;
  invalid?: boolean;
};
const dayKey = (date: Date) => date.toISOString().slice(0, 10);
const money = (cents: number) => (cents / 100).toFixed(2);

export function garbageMonth(month: string) {
  const first = new Date(month + '-01T00:00:00Z');
  const next = new Date(first);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const monthDays = new Date(next.getTime() - 86400000).getUTCDate();
  return { first, next, monthDays };
}

export function previewGarbageUnit(month: string, leases: Occupancy[]) {
  const { monthDays } = garbageMonth(month);
  const periods = leases.map((lease) => ({
    ...lease,
    from: dayKey(lease.start),
    through: lease.end ? dayKey(lease.end) : null,
  }));
  const blocked = (reviewReason: string) => ({
    allocations: [],
    vacantDays: null,
    tenantEstimate: null,
    vacantEstimate: null,
    reviewReason,
  });
  if (
    periods.some(
      (lease) => lease.invalid || (lease.through && lease.through < lease.from),
    )
  ) {
    return blocked('Incomplete or inconsistent lease dates');
  }

  const counts = new Map<string, { days: number; startDate: string; endDate: string }>();
  let vacantDays = 0;
  for (let d = 1; d <= monthDays; d++) {
    const date = month + '-' + String(d).padStart(2, '0');
    const candidates = periods.filter(
      (lease) =>
        lease.from <= date && (!lease.through || lease.through >= date),
    );
    let occupant = candidates[0];
    if (candidates.length > 1) {
      const incoming = candidates.filter((lease) => lease.from === date);
      const outgoing = candidates.filter(
        (lease) => lease.from < date && lease.through === date,
      );
      if (
        candidates.length !== 2 ||
        incoming.length !== 1 ||
        outgoing.length !== 1
      ) {
        return blocked('Overlapping lease dates');
      }
      occupant = incoming[0];
    }
    if (!occupant) {
      vacantDays++;
      continue;
    }
    const previous = counts.get(occupant.reference);
    counts.set(occupant.reference, {
      days: (previous?.days ?? 0) + 1,
      startDate: previous?.startDate ?? date,
      endDate: date,
    });
  }

  const proratedCents = (days: number) =>
    Math.floor((2 * monthlyCents * days + monthDays) / (2 * monthDays));
  let tenantCents = 0;
  const allocations = [...counts].map(([leaseReference, period]) => {
    const cents = proratedCents(period.days);
    tenantCents += cents;
    return { leaseReference, ...period, estimate: money(cents) };
  });

  return {
    allocations,
    vacantDays,
    tenantEstimate: money(tenantCents),
    vacantEstimate: money(proratedCents(vacantDays)),
    reviewReason: null,
  };
}
