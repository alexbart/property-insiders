# M010 Slice 3 — Tenant move-out notices

Tenants open **My Move-out Notices** and select a currently active lease linked to their account. The minimum move-out date is the Nairobi submission date plus 30 calendar days, with the submission date as day zero. Tenants can withdraw a notice while it awaits review. One pending or accepted notice may exist for a lease at a time.

Administrators with lease termination permission open **Tenant Notices** to accept or reject a notice and leave a message for the tenant. The notification menu shows notices awaiting review for administrators and the tenant's own status totals. Staff arrange an exit inspection and close out the lease through the existing workflows. Accepting a notice leaves lease status, unit occupancy and the financial ledger intact.

The additive migration is required before hosted notice testing. Test the full journey with a synthetic tenant and lease, including the 29-day rejection, a 30-day submission, the notifications and audit trail, and rejection of a cross-tenant request.

Hosted calendar verification remains separate. PostgreSQL integration coverage exercises scheduled work orders, inspections, property scoping and the 42-day limit. The remaining c4ld walkthrough requires an authenticated UAT session.

M006 release decisions and the separately gated PR #38 retry are outside this slice.
