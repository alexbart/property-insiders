# Tuesday UAT follow-up

## Accepted

- Deposit deductions Slice 2 passed isolated local UAT for synthetic posting, reconciliation and full reversal. Hosted UAT preserved all three existing cases with posting disabled. [Hosted evidence](deposit-posting-hosted-uat.md)
- July–June financial-year reporting and CSV parity passed hosted UAT, along with the Recent activity table and scoped inspection property filter. [Hosted evidence](fy-inspection-activity-hosted-uat.md)
- Annex 1 handover is complete for the approved hosted UAT scope. The tenant alert, acknowledgement, both signatures, separate deposit and goodwill references, signed PDF and audit event passed. The register and View modal also passed. Joint signatories and offline signed-copy import remain outside this acceptance. [Handover evidence](annex-1-handover-hosted-acceptance.md) · [Register evidence](annex-1-handover-register-hosted-acceptance.md)

## Mid-month rent UAT accepted

The owner accepted the walkthrough on 13 December 2026. Testing used synthetic lease `UAT-MIDMONTH-LEASE` in a disposable loopback PostgreSQL database on baseline `5db5beaf48ed0b659801ab9bd84e68c7fa0be72f`. The lease started on 15 September 2026 at KES 30,000 per month. Each posting ran on its simulated EAT business date.

| Billing period | Billable days | Posted rent | Charge |
| --- | ---: | ---: | --- |
| 15–30 September 2026 | 16 of 30 | KES 16,000.00 | `RCH-2026-000001` |
| 1–31 October 2026 | 31 of 31 | KES 30,000.00 | `RCH-2026-000002` |

- Replaying each posting with the same request key returned its original run. A fresh request for each billed period returned `ALREADY_BILLED` and generated no additional charge. Exactly two charges remained.
- The September–October administrator statement showed KES 0.00 opening, KES 46,000.00 billed and KES 46,000.00 closing, with zero net allocations. The October statement showed KES 16,000.00 opening, KES 30,000.00 billed and KES 46,000.00 closing. The two-month CSV matched both charge references and the closing balance.
- The audit trail showed one `RENT_CHARGE_POSTED` event per charge, one creation and one completion event for each posting or duplicate-skip run, and a `FINANCIAL_STATEMENT_EXPORTED` event for the verified export.
- The first simulated post was blocked by the financial date guard because the database clock still showed December. After aligning the application and database clocks in the isolated harness, both posting runs passed with the guard enabled. The temporary clock was removed afterward.

## Remaining work

| Item | Next step |
| --- | --- |
| Water meter OCR | Assess suggestion-only OCR if staff report that manual entry is a bottleneck. Keep independent review of each reading. |
| KES 200 garbage fee | The preview is accepted. Any charge implementation requires separate approval. |
| Water and deposit posting | Live posting stays gated. Deposit refunds, transfers and external settlement remain separate scope. |
| One-off landlord listing fee | Keep last. Confirm the fee policy before implementing a preview. |

Live deposit and water posting, live cutover, M006 and the PR #38 retry remain gated. Cutover still depends on recoverable backup and isolated restore evidence. Further UAT work awaits direction.
