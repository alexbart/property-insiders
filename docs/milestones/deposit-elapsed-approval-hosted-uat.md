# Elapsed-window deposit approval — hosted UAT acceptance

The hosted test on c4ld was accepted on 12 December 2026. It followed the [early-approval check](deposit-dispute-hosted-uat.md) for `UAT-DEPOSIT-124`.

| Check | Observed result |
| --- | --- |
| Separate synthetic fixture | Seeded `UAT-DEPOSIT-ELAPSED-APPROVAL` on synthetic lease `LSE-2026-0004` at `PROP-2026-0001`. Its delivery timestamp simulated delivery 15 days earlier, so the 14-day response window had elapsed. |
| Approval | The independent administrator used **Approve statement** on the synthetic case in c4ld. The case changed from **Published** to **Approved**. |
| Audit | The application recorded `DEPOSIT_DEDUCTION_APPROVE` at 21:35:30 EAT on 12 December 2026. The audit actor matched the approver and was separate from the preparer and Finance Officer. |
| Original deadline | A read-only database check confirmed that the deadline for `UAT-DEPOSIT-124` on `LSE-2026-0003` remained 26 December 2026 at 11:37 EAT. |

Fixture setup simulated the elapsed window. The approval action and its audit event came from the application. No charge was posted.

Deposit and water posting, live cutover, M006, and the PR #38 deployment retry remain gated.
