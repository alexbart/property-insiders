# Water meter readings in UAT

Enable the backend route with `WATER_METER_UAT_ENABLED=true` on the UAT deployment after applying `20261211120000_add_water_meter_readings`. The hosted UAT banner setting exposes the links from unit details and an operations officer's assigned property.

- An administrator assigns a meter to a unit with its serial, date, and opening display. Retire it with the final display and reason before assigning a replacement. One active meter is allowed per unit.
- Administrators and scoped operations officers enter one cumulative reading per calendar month per meter. Dates follow Nairobi. The opening, prior, next, and closing readings bound accepted values.
- Propose a correction with a reason. A different administrator reviews it. The original reading, proposal, decision, dates, and actors stay in history. Assignments, retirements, captures and correction actions also appear in the audit log.
- Billing preview shows measured intervals and usage only. A missing previous month or pending correction blocks affected intervals. This slice creates no financial records. Tariffs, vacant-period usage, lease handovers, and shared-meter allocation remain out of scope.

For UAT, capture consecutive readings of 128.000 and 134.500 m³ after an opening of 120.000 m³. Approve a correction of the first reading to 126.000 m³ and verify that the two usage intervals change to 6.000 and 8.500 m³. Check the original reading, audit events, reviewer separation, and a skipped month, then verify a scoped officer cannot open an unassigned property.

## Hosted UAT evidence — 11 December 2026

**Result — Pass** for administrator meter assignment, manual monthly readings, and independent correction approval. Tested on the [exact PR #109 c4ld preview](https://property-insiders-c4ld-c59mx93bm-alexbart695gmailcoms-projects.vercel.app/water-meters/c95uat20261210rental00001?unit=c95uat20261210unit0000001), deployment `CE4d9YvPVw66NEY3BBqWqBVm6V5S` at commit `98d7d02`, against `propertyinsiders-uat`. The synthetic fixture was property `UAT-S1CAT-RENTAL`, unit `UAT-S1CAT-UNIT`, and meter `UAT-109-WM-20261211`.

| Hosted check | Result | Observed evidence |
| --- | --- | --- |
| Meter assignment | Pass | The 120 m³ opening on 1 September persisted. The unit showed one active meter and hid the assignment form. |
| Manual monthly readings | Pass | September 128 m³, October 134.5 m³, and December 145 m³ persisted with the recorder and Nairobi timestamps. A second October reading was rejected. The December interval flagged the missing November reading. |
| Audited correction | Pass | The proposer submitted 128 → 126 m³ with a reason and had no approval control. Both affected intervals showed “Correction pending”. A different administrator, Miriam Wanjiku, approved. After reloading, September still showed 128 m³ original and 126 m³ accepted, with both actors, timestamps, and reasons. |
| Billing preview | Pass | Approval recalculated the 1–30 September interval to 6 m³ and the 30 September–31 October interval to 8.5 m³. The missing-November warning remained. No charges posted. |

Audit Logs recorded these actions on 11 December 2026 for meter ID `b60672e6-e476-4526-a302-3f2b8cde486b`. All times are EAT.

| Audit action | Time |
| --- | --- |
| `WATER_METER_ASSIGNED` | 10:21:08 |
| `WATER_METER_READING_RECORDED` | 10:21:22, 10:21:29, 10:22:00 |
| `WATER_METER_CORRECTION_PROPOSED` | 10:22:15 |
| `WATER_METER_CORRECTION_APPROVED` | 10:37:25 |

Officer property scope and meter retirement/replacement are covered by the [PostgreSQL integration test in CI](https://github.com/alexbart/property-insiders/actions/runs/48733083024). The hosted run used two administrators and recorded one active meter.

## PR #110 hosted navigation and maintenance retest — 11 December 2026

**Result — Pass (4 of 4).** A UAT administrator tested the [exact rebuilt c4ld preview](https://property-insiders-c4ld-i037bti94-alexbart695gmailcoms-projects.vercel.app/maintenance), deployment `ChfaGphJ9FvfT2kCkoaizGG7ppXr` at commit `3e0ea22`, connected to `propertyinsiders-uat`.

| Hosted check | Result | Observed evidence |
| --- | --- | --- |
| Grouped sidebar | Pass | Groups expanded and collapsed. Tenant Notices appeared under Tenants, Operations Assignments under Operations with the Operational Dashboard, and Listing Enquiries and Property Listings under Public Website. |
| Water meters link | Pass | Maintenance → Water meters opened the register. Selecting property `UAT-S1CAT-RENTAL` and unit `UAT-S1CAT-UNIT` displayed meter `UAT-109-WM-20261211`. |
| Property dropdown | Pass | Maintenance triage listed nine properties by name and reference. Selecting `UAT-S1CAT-RENTAL` returned an empty state. Selecting `PROP-2026-0001` returned its matching synthetic request. |
| Maintenance tables | Pass | Requests, status history, Work Orders, Inspections, and the calendar agenda displayed populated tables with Nairobi time columns. The request details displayed the property name and unit reference. |

The meter preview displayed measured usage of 6 m³ and 8.5 m³ and flagged the missing November reading. No charges were posted. Water billing remains preview-only until tariffs, vacant usage, and handover readings are agreed.

## Billing release decision

Keep billing preview-only until tariffs, vacant usage, and handover readings are agreed. For future billing, propose an admin-editable flat KES-per-m³ rate with a property default, effective dates, and an audit history. Leave the default amount unset until approved. Agree who pays for vacant usage and how to handle a missing handover reading before posting any charges.

### Proposed configuration and reading workflow

**Tariff.** Use KES 70.00 per m³ as the suggested property default. In the proposed **Maintenance → Water meters → Property → Tariffs** screen, an administrator selects **Add rate**, enters the amount, chooses the next billing period's start date, adds a reason, and saves the rate. The table shows the rate, effective dates, status, and who changed it and when. A new rate closes the previous version at the start of the new period and preserves earlier previews. At KES 70.00, the verified 6 m³ and 8.5 m³ intervals would preview at KES 420.00 and KES 595.00 respectively. These are examples only. The current preview displays usage without amounts or posting.

**Occupancy.** Label each reading `Occupied` or `Vacant` using the lease in effect on its Nairobi reading date. Review conflicts with the lease or handover records. On vacant rounds, confirm the linked meter serial and record the display when available to preserve continuity. A serial-only check records a vacancy observation with the date and photo, without substituting a zero reading. Keep measured vacant usage separately in the preview and exclude it from tenant totals. Who pays for vacant usage remains a policy decision.

**Handover.** Capture and approve the cumulative display when keys are returned or handed over, with the meter serial, timestamp, photo, and relevant lease. Use a single shared reading for immediately consecutive handovers, or separate closing and opening readings when there is a vacancy between them. Split the interval at those readings. If a boundary reading is missing or disputed, hold the affected portion for review and leave the allocation blank.

| Role | Proposed access |
| --- | --- |
| Caretaker | On assigned properties, select the unit and its meter, enter the display, and attach a clear meter photo from a phone. Submit for review. |
| Admin | Manage meter assignments and tariff versions. Approve or reject submitted readings and correction requests. |
| Property manager | Approve or reject readings and correction requests for assigned properties. |
| Finance | Review the register and request a correction with a proposed value and reason. Approval applies the new value while preserving the original. |
| Tenant | Read approved readings for their own unit during their tenancy. |
| Landlord | Read approved readings for properties covered by their ownership access. |

Require a different user to approve a submission. Record submitter, reviewer, dates, reasons, and original and accepted values in the audit history. Keep meter photos private to authorized reviewers. Rate editing, caretaker photo capture, approvals for initial readings, and the additional role access are proposed changes to the existing UAT workflow.
