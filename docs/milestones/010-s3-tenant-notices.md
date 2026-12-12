# M010 Slice 3 — Tenant move-out notices

Tenants open **My Move-out Notices** and select a currently active lease linked to their account. The minimum move-out date is the Nairobi submission date plus 30 calendar days, with the submission date as day zero. Tenants can withdraw a notice while it awaits review. One pending or accepted notice may exist for a lease at a time.

Administrators with lease termination permission open **Tenant Notices** to accept or reject a notice and leave a message for the tenant. The notification menu shows notices awaiting review for administrators and the tenant's own status totals. Staff arrange an exit inspection and close out the lease through the existing workflows. Accepting a notice leaves lease status, unit occupancy and the financial ledger intact.

The PostgreSQL integration suite covers cross-tenant rejection. The hosted walkthrough below used a linked synthetic tenant and an administrator.

Hosted calendar verification remains separate. PostgreSQL integration coverage exercises scheduled work orders, inspections, property scoping and the 42-day limit. The remaining c4ld walkthrough requires an authenticated UAT session.

M006 release decisions and the separately gated PR #38 retry are outside this slice.

## Hosted UAT acceptance

The owner approved the c4ld results for synthetic lease `LSE-2026-0003`. The successful submission and review used [PR #120](https://github.com/alexbart/property-insiders/pull/120) at merge commit `fbae2442c5a20a4d2e8d0a4b0fe73689250c744d`.

| Check | Verified result |
| --- | --- |
| Migration | Applied only `20261210150000_add_tenant_notices` to `propertyinsiders-uat`. Verified the table, row-level security, transition trigger and completed Prisma migration entry. |
| 29-day rejection | On 11 December 2026 Nairobi time, the browser form rejected 9 January 2027 and no notice appeared. |
| 30-day submission | After the date submission fix, the tenant requested 10 January 2027. The notice showed **Awaiting review**, with 11 December 2026 as its received date. |
| Admin acceptance | The administrator accepted the notice with a message tagged `UAT-NOTICE-120`. The inbox showed **Accepted**. |
| Alert clearance | The admin menu showed **Tenant notices awaiting review (1)** before acceptance. The pending alert cleared after acceptance. |

Audit Logs recorded both events for notice `36a6e6ea-5b95-4a87-8bb5-044275d2471c` under distinct tenant and administrator actors.

| Audit event | Nairobi time on 11 December 2026 |
| --- | --- |
| `TENANT_NOTICE_SUBMITTED` | 23:54:58 |
| `TENANT_NOTICE_ACCEPTED` | 23:58:04 |

The live cutover, M006, and the PR #38 retry remain gated.
