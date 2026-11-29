import type { Row } from './portfolio-service';

export function csvCell(value: string | number | null) {
  const original = String(value ?? '');
  const first = Array.from(original).find(
    (character) => character.trim() && character.charCodeAt(0) > 31
  );
  const safe =
    typeof value === 'string' &&
    ((first && /^[=+@-]$/.test(first)) || /^[\t\r\n]/.test(original))
      ? "'" + original
      : original;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function csv(columns: readonly string[], rows: Row[]) {
  return (
    [
      columns.map(csvCell).join(','),
      ...rows.map((row) =>
        columns.map((column) => csvCell(row[column] ?? null)).join(',')
      ),
    ].join('\r\n') + '\r\n'
  );
}
