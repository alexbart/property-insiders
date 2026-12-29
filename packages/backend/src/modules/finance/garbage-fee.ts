const monthlyCents = 20000;

export type Occupancy = {
  tenantId: string;
  reference: string;
  start: Date;
  end: Date | null;
  invalid?: boolean;
};
const dayKey = (date: Date) => date.toISOString().slice(0, 10);
const money = (cents: number) => (cents / 100).toFixed(2);

export const monthlyAmount = money(monthlyCents);

export function garbageMonth(month: string) {
  const first = new Date(month + '-01T00:00:00Z');
  const next = new Date(first);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const monthDays = new Date(next.getTime() - 86400000).getUTCDate();
  return { first, next, monthDays };
}

type Rental = {
  tenantId: string;
  unitId: string;
  startDate: Date;
  moveInDate: Date | null;
  actualEndDate: Date | null;
  endDate: Date | null;
};

// One fee per concurrently rented unit at the monthly peak. A move reuses
// a paid fee. Resolve simultaneous starts consistently across property previews.
export function garbageFeeUnits(month: string, leases: Rental[]) {
  const { first, next } = garbageMonth(month);
  const tenants = new Map<string, Array<{ unitId: string; start: string; end: string }>>();
  const firstDay = dayKey(first);
  const handovers = new Set(
    leases.filter((lease) => dayKey(lease.moveInDate ?? lease.startDate) === firstDay)
      .map((lease) => lease.unitId),
  );
  for (const lease of leases) {
    const start = dayKey(lease.moveInDate ?? lease.startDate);
    const end = dayKey(lease.actualEndDate ?? lease.endDate ?? next);
    if (end < start || end < firstDay || start >= dayKey(next)) continue;
    // previewGarbageUnit assigns the handover day to the incoming lease.
    // The outgoing lease then has no allocatable days in this month.
    if (start < firstDay && end === firstDay && handovers.has(lease.unitId)) continue;
    const rentals = tenants.get(lease.tenantId) ?? [];
    rentals.push({ unitId: lease.unitId, start, end });
    tenants.set(lease.tenantId, rentals);
  }

  const billed = new Map<string, Set<string>>();
  for (const [tenantId, rentals] of tenants) {
    const units = new Set<string>();
    billed.set(tenantId, units);
    // A continuous renewal is not a move-out, even if another rental starts
    // on the last day of the old agreement.
    rentals.sort((a, b) => a.unitId.localeCompare(b.unitId) || a.start.localeCompare(b.start));
    const periods: typeof rentals = [];
    for (const rental of rentals) {
      const previous = periods[periods.length - 1];
      if (previous?.unitId === rental.unitId &&
          Date.parse(rental.start) <= Date.parse(previous.end) + 86400000) {
        if (previous.end < rental.end) previous.end = rental.end;
      } else {
        periods.push(rental);
      }
    }
    periods.sort((a, b) => a.start.localeCompare(b.start) || a.unitId.localeCompare(b.unitId));
    const active = new Map<string, typeof rentals[number]>();
    for (const rental of periods) {
      for (const [id, prior] of active) {
        // An outgoing lease ending on the move-in day is a handover.
        if (prior.end <= rental.start && prior.start < rental.start) active.delete(id);
      }
      const current = active.get(rental.unitId);
      if (!current || current.end < rental.end) active.set(rental.unitId, rental);
      if (active.size > units.size) {
        // A returning tenant may already have paid on the incoming unit.
        const unpaid = [...active.keys()].find((id) => !units.has(id))!;
        units.add(unpaid);
      }
    }
  }
  return billed;
}

export function previewGarbageUnit(
  month: string,
  leases: Occupancy[],
  alreadyPaid: ReadonlySet<string> = new Set(),
) {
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

  const tenants = new Map(leases.map((lease) => [lease.reference, lease.tenantId]));
  // This invocation covers exactly one unit and billing month.
  const countedTenants = new Set(alreadyPaid);
  let totalCents = 0;
  const allocations = [...counts].map(([leaseReference, period]) => {
    const tenantId = tenants.get(leaseReference)!;
    const alreadyCounted = countedTenants.has(tenantId);
    countedTenants.add(tenantId);
    if (!alreadyCounted) totalCents += monthlyCents;
    return {
      leaseReference,
      ...period,
      estimate: alreadyCounted ? '0.00' : monthlyAmount,
    };
  });

  return {
    allocations,
    vacantDays,
    tenantEstimate: money(totalCents),
    vacantEstimate: '0.00',
    reviewReason: null,
  };
}
