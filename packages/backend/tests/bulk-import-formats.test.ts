import ExcelJS from 'exceljs';
import { expect, it } from 'vitest';
import { convertLegacy, csvColumns, makeWorkbook, parseRows, type ImportRow } from '../src/modules/bulk-import/formats';

it('round-trips text identifiers in both template formats', async () => {
  const fixture: ImportRow = {
    sheet: 'Tenants', location: 'synthetic',
    fields: { key: 'person-1', firstName: 'Synthetic', lastName: 'Tenant', phoneNumber: '0712000001', identificationNumber: '000123' },
  };
  const csv = Buffer.from(csvColumns.join(',') + '\n' + csvColumns.map((name) => name === 'sheet' ? fixture.sheet : fixture.fields[name] ?? '').join(','));
  for (const rows of [await parseRows('csv', csv), await parseRows('xlsx', await makeWorkbook([fixture]))]) {
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sheet: fixture.sheet, fields: fixture.fields });
  }
});

it('converts red landlord candidates, numbered and vacant units, and draft lease inputs', async () => {
  const legacy = new ExcelJS.Workbook();
  const tab = legacy.addWorksheet('PL.NO 14 KISARGET');
  tab.getRow(11).values = [undefined, undefined, 'Name', 'ID number', 'Pay Day', 'Phone', 'Deposits', 'Amount', 'January'];
  tab.getCell('C13').value = 'Synthetic Owner A';
  tab.getCell('C14').value = 'Synthetic Owner B';
  tab.getCell('C13').font = { color: { argb: 'FF800000' } };
  tab.getCell('C14').font = { color: { argb: 'FF800000' } };
  tab.getRow(16).values = [undefined, 1, 'Synthetic Tenant', '00014', 5, '0712000001', 50, 100];
  tab.getRow(17).values = [undefined, 2, 'Vacant'];
  tab.getCell('C22').value = 'Red note after numbered rows';
  tab.getCell('C22').font = { color: { argb: 'FFC00000' } };
  const { rows, skipped } = await convertLegacy(Buffer.from(await legacy.xlsx.writeBuffer()));
  expect(skipped).toEqual([]);
  expect(rows.filter(row => row.sheet === 'Landlords')).toHaveLength(2);
  expect(rows.filter(row => row.sheet === 'Ownership').every(row => !row.fields['percentage'])).toBe(true);
  expect(rows.filter(row => row.sheet === 'Units').map(row => row.fields['reference']))
    .toEqual(['PL.NO 14 KISARGET/1', 'PL.NO 14 KISARGET/2']);
  const tenant = rows.find(row => row.sheet === 'Tenants');
  expect(tenant?.fields['identificationNumber']).toBe('00014');
  const leases = rows.filter(row => row.sheet === 'Leases');
  expect(leases).toHaveLength(1);
  expect(leases[0]?.fields).toMatchObject({ unitKey: 'plot-1-unit-1', tenantKey: 'plot-1-unit-1-tenant', rentDueDay: '5' });
  expect(leases[0]?.fields['startDate']).toBeUndefined();
});
