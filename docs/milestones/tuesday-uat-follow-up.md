# Tuesday UAT follow-up

## Accepted

- Deposit deductions Slice 2 passed isolated local UAT for synthetic posting, reconciliation and full reversal. Hosted UAT preserved all three existing cases with posting disabled. [Hosted evidence](deposit-posting-hosted-uat.md)
- July–June financial-year reporting and CSV parity passed hosted UAT, along with the Recent activity table and scoped inspection property filter. [Hosted evidence](fy-inspection-activity-hosted-uat.md)
- Annex 1 handover is complete for the approved hosted UAT scope. The tenant alert, acknowledgement, both signatures, separate deposit and goodwill references, signed PDF and audit event passed. The register and View modal also passed. Joint signatories and offline signed-copy import remain outside this acceptance. [Handover evidence](annex-1-handover-hosted-acceptance.md) · [Register evidence](annex-1-handover-register-hosted-acceptance.md)

## Remaining work

| Item | Next step |
| --- | --- |
| Mid-month rent | Run a synthetic walkthrough from move-in through the prorated first month and the next full month. Check the statement, duplicate prevention and audit trail. |
| Water meter OCR | Assess suggestion-only OCR if staff report that manual entry is a bottleneck. Keep independent review of each reading. |
| KES 200 garbage fee | The preview is accepted. Any charge implementation requires separate approval. |
| Water and deposit posting | Live posting stays gated. Deposit refunds, transfers and external settlement remain separate scope. |
| One-off landlord listing fee | Keep last. Confirm the fee policy before implementing a preview. |

**Recommendation:** Run the mid-month rent walkthrough next. Actual-day proration already exists. Verify the client scenario before opening more development work.

Live deposit and water posting, live cutover, M006 and the PR #38 retry remain gated. Cutover still depends on recoverable backup and isolated restore evidence. Further UAT work awaits direction.
