# Garbage fee approval hosted UAT acceptance

The project owner accepted the hosted UAT results on 14 December 2026. The test used synthetic property `UAT-GF152-P` on c4ld UAT for the closed November 2026 billing month after the application of `20261213220000_add_garbage_fee_proposals` and redeploy of `6cfdf7edf03c4e315963c2f0c542da97aa40e8fd`. The app accepts opt-ins from the current month onward, so the historical opt-in was seeded only for this synthetic fixture. [Implementation PR #152](https://github.com/alexbart/property-insiders/pull/152) · [c4ld redeploy](https://vercel.com/alexbart695gmailcoms-projects/property-insiders-c4ld/65NCkUSnrEVeDWqsGAgfLRoGkcvK)

| Check | Observed result |
| --- | --- |
| Proration | The KES 200 monthly rate yielded a KES 106.67 tenant estimate for 16 of 30 occupied days. The other 14 days accounted for KES 93.33 of unallocated vacancy. |
| Full vacancy | The fully vacant unit showed KES 0.00 for the tenant and KES 200.00 of unallocated vacancy. |
| Duplicate prevention | The preparer submitted the same preview from two tabs. A database count confirmed one pending proposal for the property and month. |
| Independent approval | The preparer saw no approval action. A different UAT administrator approved the same proposal, and the page displayed “Approved in UAT. Posting is disabled.” |
| Audit event | Audit Logs showed `GARBAGE_FEE_PROPOSAL_APPROVED` at 20:41:09 EAT on 14 December 2026 for proposal `c4c3e8de-e265-45e0-b8a4-c8637c7a87f1` and request `02a74e05-53ef-4d7e-aeda-f62fe22f7e52`. |

No charges were posted. Garbage, deposit and water posting, the live cutover, all M006 restrictions and the PR #38 retry remain gated. The one-off landlord listing fee stays last.
