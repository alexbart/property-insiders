# Deposit dispute review — hosted UAT

Tested `UAT-DEPOSIT-124` on synthetic lease `LSE-2026-0003` at `PROP-2026-0001` in c4ld UAT on 12 December 2026.

| Check | Observed result |
| --- | --- |
| Review scope | The property manager used a temporary **Read** and **Verify** assignment limited to `PROP-2026-0001`, scheduled to expire at 23:59 EAT on 12 December 2026. |
| Independent dispute review | The manager selected **Keep the disputed items** and recorded synthetic review reference `UAT-DEPOSIT-124-REVIEW-01`. The case returned from **Disputed** to **Published**, with the proposed KES 100.00 deduction retained. |
| Audit event | The hosted audit log recorded `DEPOSIT_DEDUCTION_RESOLVE` at 20:36:04 EAT on 12 December 2026. The actor matched the manager recorded on the case. |
| Early approval | The independent UAT administrator could view the published case. **Approve statement** was unavailable. A read-only database check confirmed that the administrator differed from the preparer, Finance Officer, and dispute reviewer, that the case was unapproved, and that the response window closes on 26 December 2026 at 11:37 EAT. |

The early-approval check covered the hosted browser and read-only database state. No approval request was submitted. Final approval after the response deadline was outside this check.

Deposit and water posting, live cutover, M006, and the PR #38 deployment retry remain gated.
