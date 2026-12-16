# Portfolio bulk import

Open **Properties → Bulk import** as an administrator. Download the Excel template or the CSV template. The Excel sheets and CSV `sheet` values are `Properties`, `Landlords`, `Ownership`, `Units`, `Tenants`, and `Leases`. Use unique row keys and use those keys to link related rows in the same file. Complete the template, preview the import, and confirm after resolving the reported errors.

**Convert legacy workbook** downloads a review workbook. In the legacy format the worksheet title becomes the property name, the unit number becomes part of the unit reference, and red names before the numbered units become landlord candidates. Matching legacy identities with the same ID, name, and phone share a row. Check the suggested names, units, amounts, and contacts. Fill in property classification and type, landlord type, ownership dates and percentages, unit types, tenant identification type and country where an ID was provided, and lease terms. Leave out ownership rows that lack verified shares. Monthly collection cells and annual totals are excluded.

Imports create new records in one transaction. Existing records are protected by duplicate checks and are not updated. Leases are always drafts. Files are limited to 2 MB and 2,500 data rows.

## Private VPS verification

Use the rehearsal checkout and its existing Auth configuration. Build the API and frontend, publish the compiled frontend to the existing Caddy directory, and restart the rehearsal API service. No new migration is required.

Use different synthetic plot names in an Excel file and a CSV file. For each, verify that the preview shows the linked records and makes no database changes. Confirm the import and check the ownership, unit, tenant and draft lease. Re-upload the same file and verify that a duplicate is blocked. In a separate file, use a lease that points to a missing unit key and verify the preview prevents confirmation.
