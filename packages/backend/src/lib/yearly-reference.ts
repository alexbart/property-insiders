export function nairobiDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export async function yearlyReference(
  prefix: string,
  year: number,
  increment: (year: number) => Promise<{ value: number }>,
  digits = 4
) {
  const counter = await increment(year);
  return `${prefix}-${year}-${String(counter.value).padStart(digits, '0')}`;
}
