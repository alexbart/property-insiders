import ExcelJS from 'exceljs';
import { parse } from 'csv-parse/sync';
import { ValidationError } from '@middleware/error-handler';

export const columns = {
  Properties: ['key', 'name', 'classification', 'type'],
  Landlords: ['key', 'name', 'type', 'phone', 'identification', 'registrationNo'],
  Ownership: ['propertyKey', 'landlordKey', 'percentage', 'startDate'],
  Units: ['key', 'propertyKey', 'reference', 'unitType', 'monthlyRent'],
  Tenants: ['key', 'firstName', 'middleName', 'lastName', 'phoneNumber', 'identificationNumber', 'identificationType', 'identificationCountry', 'email'],
  Leases: ['unitKey', 'tenantKey', 'leaseType', 'startDate', 'endDate', 'monthlyRent', 'depositAmount', 'rentDueDay'],
} as const;

export type Sheet = keyof typeof columns;
export const sheets = Object.keys(columns) as Sheet[];
export const csvColumns = ['sheet', ...new Set<string>(Object.values(columns).flat())];
export type ImportRow = { sheet: Sheet; location: string; fields: Record<string, string> };
const maxRows = 2500;

function cellText(cell: ExcelJS.Cell): string {
  const value = cell.value;
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && /^0{2,}$/.test(cell.numFmt ?? '')) {
      return String(value).padStart(cell.numFmt.length, '0');
    }
    return String(value);
  }
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (value && typeof value === 'object' && 'richText' in value) {
    return value.richText.map((part) => part.text).join('').trim();
  }
  return '';
}

function isSheet(name: string): name is Sheet {
  return Object.prototype.hasOwnProperty.call(columns, name);
}

export async function makeWorkbook(rows: ImportRow[] = []) {
  const book = new ExcelJS.Workbook();
  for (const sheet of sheets) {
    const tab = book.addWorksheet(sheet, { views: [{ state: 'frozen', ySplit: 1 }] });
    tab.columns = columns[sheet].map((key) => ({ header: key, key, width: Math.max(19, key.length + 3), style: { numFmt: '@' } }));
    tab.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    tab.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF25435A' } };
    for (const row of rows.filter((row) => row.sheet === sheet)) tab.addRow(row.fields);
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

// XLSX is a ZIP archive. Check entry and expansion limits before ExcelJS inflates it.
function checkWorkbookZip(bytes: Buffer) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > bytes.length) throw new ValidationError('Upload a valid .xlsx workbook');
  const entries = bytes.readUInt16LE(end + 10);
  let offset = bytes.readUInt32LE(end + 16);
  let expanded = 0;
  if (entries > 800 || bytes.readUInt16LE(end + 4) !== 0 || bytes.readUInt16LE(end + 6) !== 0) {
    throw new ValidationError('Workbook archive exceeds import limits');
  }
  for (let index = 0; index < entries; index++) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) {
      throw new ValidationError('Workbook archive is invalid');
    }
    const local = bytes.readUInt32LE(offset + 42);
    if (local + 30 > end || bytes.readUInt32LE(local) !== 0x04034b50) throw new ValidationError('Workbook archive is invalid');
    const size = bytes.readUInt32LE(offset + 24);
    expanded += size;
    if (expanded > 24 * 1024 * 1024 || (bytes.readUInt16LE(offset + 8) & 1)) {
      throw new ValidationError('Workbook archive exceeds import limits or is encrypted');
    }
    offset += 46 + bytes.readUInt16LE(offset + 28) + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
}

async function readWorkbook(bytes: Buffer) {
  checkWorkbookZip(bytes);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  return book;
}

function bounded(rows: ImportRow[]) {
  if (!rows.length || rows.length > maxRows) throw new ValidationError('Provide between 1 and 2,500 data rows');
  return rows;
}

export async function parseRows(format: 'csv' | 'xlsx', bytes: Buffer): Promise<ImportRow[]> {
  const rows: ImportRow[] = [];
  if (format === 'csv') {
    const records = parse(bytes, { bom: true, trim: true, skip_empty_lines: true, info: true, max_record_size: 16000,
      columns: (header: string[]) => {
        if (!header.includes('sheet') || new Set(header).size !== header.length || header.some((name) => !csvColumns.includes(name))) {
          throw new ValidationError('CSV headers must match the download template');
        }
        return header;
      },
    }) as Array<{ record: Record<string, string>; info: { lines: number } }>;
    for (const { record, info } of records) {
      const { sheet = '', ...fields } = record;
      if (!isSheet(sheet)) throw new ValidationError(`CSV line ${info.lines} has an unknown sheet value`);
      for (const field of Object.keys(fields)) {
        if (fields[field] && !(columns[sheet] as readonly string[]).includes(field)) {
          throw new ValidationError(`CSV line ${info.lines} uses a field outside the selected sheet`);
        }
      }
      rows.push({ sheet, fields, location: `CSV line ${info.lines}` });
    }
    return bounded(rows);
  }
  const book = await readWorkbook(bytes);
  for (const tab of book.worksheets) {
    if (!isSheet(tab.name)) throw new ValidationError('Use the Excel template, or convert a legacy workbook first');
    const sheet = tab.name;
    const keys = columns[sheet];
    if (tab.getRow(1).cellCount !== keys.length || keys.some((key, i) => cellText(tab.getCell(1, i + 1)) !== key)) {
      throw new ValidationError(`${sheet} headers must match the download template`);
    }
    tab.eachRow((row, number) => {
      if (number === 1) return;
      const fields: Record<string, string> = {};
      row.eachCell((cell, index) => {
        const key = keys[index - 1];
        if (!key || cell.type === ExcelJS.ValueType.Formula) {
          throw new ValidationError(`${sheet} row ${number} contains a formula or extra column`);
        }
        fields[key] = cellText(cell);
      });
      if (Object.values(fields).some(Boolean)) rows.push({ sheet, fields, location: `${sheet} row ${number}` });
      if (rows.length > maxRows) bounded(rows);
    });
  }
  return bounded(rows);
}

function redName(cell: ExcelJS.Cell) {
  const color = cell.font?.color?.argb;
  if (!color || !/^[0-9a-f]{8}$/i.test(color)) return false;
  const rgb = Number.parseInt(color.slice(2), 16);
  const r = rgb >> 16;
  return r >= 96 && r > (rgb >> 8 & 255) + 60 && r > (rgb & 255) + 60;
}

function legacyPhone(value: string) {
  return /^7\d{8}$|^1\d{8}$/.test(value) ? `0${value}` : value;
}

export async function convertLegacy(bytes: Buffer) {
  const book = await readWorkbook(bytes);
  const rows: ImportRow[] = [];
  const skipped: string[] = [];
  const identities = new Map<string, string>();
  const ownershipLinks = new Set<string>();

  function existingIdentity(sheet: Sheet, identification: string, name: string, phone: string) {
    // Only combine rows with a strong identifier and matching populated contact fields.
    return /^\d{5,}$/.test(identification)
      ? JSON.stringify([sheet, identification, name.toLowerCase().replace(/\s+/g, ' '), phone])
      : undefined;
  }
  for (const tab of book.worksheets) {
    if (tab.state !== 'visible' || !tab.actualRowCount) continue;
    const header = Array.from({ length: Math.min(35, tab.rowCount) }, (_, i) => i + 1).flatMap((n) => {
      const labels = new Map<string, number>();
      tab.getRow(n).eachCell((cell, index) => labels.set(cellText(cell).toLowerCase().replace(/[^a-z]/g, ''), index));
      const name = labels.get('name');
      const phone = labels.get('phone');
      const amount = labels.get('amount');
      const id = labels.get('idnumber') ?? labels.get('idno');
      return name && phone && amount && id ? [{ n, name, phone, amount, id, pay: labels.get('payday'), deposit: labels.get('deposits') ?? labels.get('deposit') }] : [];
    })[0];
    if (!header) {
      skipped.push(tab.name);
      continue;
    }
    const propertyKey = `plot-${tab.id}`;
    const add = (sheet: Sheet, number: number, fields: Record<string, string>) => rows.push({ sheet, fields, location: `${tab.name} row ${number}` });
    add('Properties', header.n, { key: propertyKey, name: tab.name });
    let hasUnits = false;
    for (let n = header.n + 1; n <= tab.rowCount; n++) {
      const name = tab.getCell(n, header.name);
      const fullName = cellText(name);
      if (/^(?:sub\s*)?total\b|^(?:annual|a\.)\s*income\b/i.test(fullName)) break;
      const number = cellText(tab.getCell(n, header.name - 1));
      const identification = cellText(tab.getCell(n, header.id));
      const phone = legacyPhone(cellText(tab.getCell(n, header.phone)));
      if (!hasUnits && !number && fullName && redName(name) && !/^landlords?\b/i.test(fullName)) {
        const identity = existingIdentity('Landlords', identification, fullName, phone);
        const previous = identity && identities.get(identity);
        const landlordKey = previous || `${propertyKey}-owner-${n}`;
        if (!previous) {
          add('Landlords', n, { key: landlordKey, name: fullName, phone, identification });
          if (identity) identities.set(identity, landlordKey);
        }
        const pair = `${propertyKey}/${landlordKey}`;
        if (!ownershipLinks.has(pair)) {
          ownershipLinks.add(pair);
          add('Ownership', n, { propertyKey, landlordKey });
        }
      }
      if (!/^[1-9]\d{0,3}$/.test(number)) continue;
      hasUnits = true;
      const unitKey = `${propertyKey}-unit-${number}`;
      const monthlyRent = cellText(tab.getCell(n, header.amount));
      add('Units', n, { key: unitKey, propertyKey, reference: `${tab.name}/${number}`, monthlyRent });
      if (!fullName || /^(vacant|empty|unoccupied|available)$/i.test(fullName)) continue;
      const parts = fullName.split(/\s+/);
      const firstName = parts.shift() ?? '';
      const lastName = parts.pop() ?? '';
      const identity = existingIdentity('Tenants', identification, fullName, phone);
      const previous = identity && identities.get(identity);
      const tenantKey = previous || `${unitKey}-tenant`;
      if (!previous) {
        add('Tenants', n, { key: tenantKey, firstName, lastName, middleName: parts.join(' '), phoneNumber: phone, identificationNumber: identification });
        if (identity) identities.set(identity, tenantKey);
      }
      add('Leases', n, { unitKey, tenantKey, monthlyRent,
        depositAmount: header.deposit ? cellText(tab.getCell(n, header.deposit)) : '',
        rentDueDay: header.pay ? cellText(tab.getCell(n, header.pay)) : '',
      });
      if (rows.length > maxRows) bounded(rows);
    }
  }
  return { rows: bounded(rows), skipped };
}
