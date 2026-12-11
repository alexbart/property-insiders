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

  const counts = new Map<string, number>();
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
    if (occupant)
      counts.set(occupant.reference, (counts.get(occupant.reference) ?? 0) + 1);
    else vacantDays++;
  }

  // Distribute leftover cents by largest remainder across tenant and vacancy buckets.
  const buckets = [
    ...[...counts].map(([leaseReference, days]) => ({ leaseReference, days })),
    ...(vacantDays ? [{ leaseReference: null, days: vacantDays }] : []),
  ].map((bucket) => ({
    ...bucket,
    cents: Math.floor((monthlyCents * bucket.days) / monthDays),
    remainder: (monthlyCents * bucket.days) % monthDays,
  }));
  buckets.sort(
    (a, b) =>
      b.remainder - a.remainder ||
      (a.leaseReference ?? '').localeCompare(b.leaseReference ?? ''),
  );
  const remaining =
    monthlyCents - buckets.reduce((sum, bucket) => sum + bucket.cents, 0);
  buckets.slice(0, remaining).forEach((bucket) => bucket.cents++);
  const vacantCents =
    buckets.find((bucket) => bucket.leaseReference === null)?.cents ?? 0;
  return {
    allocations: buckets.flatMap(({ leaseReference, days, cents }) =>
      leaseReference === null
        ? []
        : [{ leaseReference, days, estimate: money(cents) }],
    ),
    vacantDays,
    tenantEstimate: money(monthlyCents - vacantCents),
    vacantEstimate: money(vacantCents),
    reviewReason: null,
  };
}
