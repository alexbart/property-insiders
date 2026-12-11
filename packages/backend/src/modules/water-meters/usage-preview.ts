const defaultRate = 7000;

type LeasePeriod = { id: string; start: string; end: string | null };
type Handover = { kind: string; on: string; leaseId: string | null };
type Rate = { effectiveFrom: Date; minorPerM3: number };

export function splitPreview(
  from: string, to: string, usageLitres: number | null,
  leases: LeasePeriod[], handovers: Handover[], rates: Rate[],
) {
  const matching = leases.filter(lease => lease.start < to && (!lease.end || lease.end > from));
  const lease = matching[0];
  const needsBoundary = (kind: string, on: string | null, leaseId: string) =>
    (on === from || on === to) && !handovers.some(row => row.kind === kind && row.on === on && row.leaseId === leaseId);
  const incomplete = leases.some(period =>
    needsBoundary('MOVE_IN', period.start, period.id) || needsBoundary('MOVE_OUT', period.end, period.id),
  );
  const occupancy = incomplete || matching.length > 1 || (lease && (lease.start > from || (lease.end && lease.end < to)))
    ? 'HANDOVER_REQUIRED' : lease ? 'OCCUPIED' : 'VACANT';
  const rateDate = (rate: Rate) => rate.effectiveFrom.toISOString().slice(0, 10);
  const rate = [...rates].reverse().find(row => rateDate(row) <= from)?.minorPerM3 ?? defaultRate;
  const rateChanges = rates.some(row => rateDate(row) > from && rateDate(row) < to);
  return {
    occupancy: from === to ? 'SAME_DAY' : occupancy,
    rateMinorPerM3: rate,
    rateChanges,
    estimateMinor: from === to || usageLitres === null || occupancy === 'HANDOVER_REQUIRED' || rateChanges
      ? null : Math.round((usageLitres * rate) / 1000),
  };
}
