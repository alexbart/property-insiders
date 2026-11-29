import { ValidationError } from '@middleware/error-handler';

export const entryLimitMinor = 99999999999999n;

export function parseMoney(value: string): bigint {
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value)) {
    throw new ValidationError(
      'Enter a decimal KES amount with at most two fractional digits',
    );
  }
  const [whole, fraction = ''] = value.split('.');
  return entryAmount(BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0')));
}

export function entryAmount(minor: bigint): bigint {
  if (minor <= 0n || minor > entryLimitMinor) {
    throw new ValidationError(
      'Amount must be between KES 0.01 and KES 999,999,999,999.99',
    );
  }
  return minor;
}

export function moneyString(value: bigint | string): string {
  const minor = typeof value === 'bigint' ? value : BigInt(value);
  const magnitude = minor < 0n ? -minor : minor;
  return `${minor < 0n ? '-' : ''}${magnitude / 100n}.${String(magnitude % 100n).padStart(2, '0')}`;
}
