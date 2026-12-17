# Portfolio bulk import

Open **Properties → Bulk import** as an administrator. Download the Excel template or the CSV template. The Excel sheets and CSV `sheet` values are `Properties`, `Landlords`, `Ownership`, `Units`, `Tenants`, and `Leases`. Use unique row keys and use those keys to link related rows in the same file. Complete the template, preview the import, and confirm after resolving the reported errors.

**Convert legacy workbook** downloads a review workbook. In the legacy format the worksheet title becomes the property name, the unit number becomes part of the unit reference, and red names before the numbered units become landlord candidates. Matching legacy identities with the same ID, name, and phone share a row. Check the suggested names, units, amounts, and contacts. Fill in property classification and type, landlord type, ownership dates and percentages, unit types, tenant identification type and country where an ID was provided, and lease terms. Leave out ownership rows that lack verified shares. Monthly collection cells and annual totals are excluded.

Imports create new records in one transaction. Existing records are protected by duplicate checks and are not updated. Leases are always drafts. Files are limited to 2 MB and 2,500 data rows.

## Private VPS verification

Use the rehearsal checkout and its existing Auth configuration. Build the API and frontend, publish the compiled frontend to the existing Caddy directory, and restart the rehearsal API service. No new migration is required.

Use different synthetic plot names in an Excel file and a CSV file. For each, verify that the preview shows the linked records and makes no database changes. Confirm the import and check the ownership, unit, tenant and draft lease. Re-upload the same file and verify that a duplicate is blocked. In a separate file, use a lease that points to a missing unit key and verify the preview prevents confirmation.

## Link existing Supabase users on VPS staging

Enable `VPS_REHEARSAL_UID_LINK=true` in the rehearsal API environment. Keep `CORS_ORIGIN=https://staging.property-insiders.co.ke`. The API also needs the staging Auth project's `SUPABASE_URL` and its server-only `SUPABASE_SERVICE_ROLE_KEY`. Use the same Auth project as the staging sign-in screen.

Build the rehearsal frontend with `VITE_VPS_REHEARSAL_UID_LINK=true`, publish it to the rehearsal web root and restart the rehearsal API. In **Users**, an administrator can select **Link and activate** on a pending user and enter the existing Supabase Auth UID. The confirmed Auth email must match the application email. Verify that the row becomes **Active** and shows the intended role. Continue password setup through Supabase.

## PR #159 staging UAT acceptance

Verified on `staging.property-insiders.co.ke` against the separate VPS rehearsal database using synthetic records and the [PR #159 merge baseline](https://github.com/alexbart/property-insiders/commit/5f2e097bbbb4cfcfe3b1f8158464fb77ea4885f3). The administrator signed in and opened Bulk import. Staging included a frontend-only adjustment so sign-in errors remained visible.

| Format | Synthetic property | Property reference | Draft lease |
| --- | --- | --- | --- |
| Excel (.xlsx) | STG-PR159-XLSX | PROP-2026-0003 | LSE-2026-0003 |
| CSV (.csv) | STG-PR159-CSV | PROP-2026-0004 | LSE-2026-0004 |

- Both previews showed one row in each of the six record categories. Read-only checks confirmed that the tagged property count stayed at zero during the Excel preview and at one during the CSV preview, before their respective confirmations.
- After confirmation, the rehearsal database contained two tagged properties. Each had one linked landlord with a 100% ownership share, one unit, and one draft lease linking that unit to its tenant at KES 4,000 monthly rent.
- Re-uploading each file flagged the existing property name and disabled confirmation.
- A separate CSV with a lease pointing to an unknown unit key showed “Enter a key from the Units sheet” on line 7 and disabled confirmation. The invalid fixture created no records.

The tagged records remain in staging for review. The main domain, live Vercel deployments, and all release gates remain unchanged.

## NGENDA staging import acceptance

The approved NGENDA import ran on the VPS rehearsal environment. The preview accepted an individual landlord with an ID deferred and 16 tenants with ID details deferred. Existing identifiers remain in the source workbook. The upload copy had the tenant ID number, type and issuing country blank, and dates were formatted as YYYY-MM-DD without changing their values.

A read-only database check verified property `PROP-2026-0005`, 21 linked units, one linked landlord with a 100% ownership share, and 16 draft leases linking 16 distinct units to 16 tenants. The landlord ID and all 16 tenants' ID numbers, document types and issuing countries were blank after import.

On staging, entering a tenant ID number in the form displayed `KE` as the issuing-country default. Entering `UG` replaced that default without saving a test tenant. Corporate landlord registration validation and the standard landlord creation requirements remain in place. The original workbook and all release gates remain in place.
