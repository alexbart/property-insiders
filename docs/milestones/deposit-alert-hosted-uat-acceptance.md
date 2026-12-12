# Tenant deposit alert — hosted UAT acceptance

Hosted UAT on c4ld was accepted on 12 December 2026 for [PR #128](https://github.com/alexbart/property-insiders/pull/128), merged at `daa35a8b11d1f746e0506157015347051bc79c53`.

The caretaker submitted synthetic case `UAT-DEPOSIT-128-ALERT` on lease `LSE-2026-0002`. A Finance Officer verified a simulated held deposit of KES 1,000.00 against a proposed deduction of KES 100.00 and published the case.

| Check | Observed result |
| --- | --- |
| Alert after publication | The linked tenant saw **Deposit statements awaiting acknowledgement (1)** in the bell, with a pending badge of 1. The link opened the deposit review page. |
| Acknowledgement | The tenant acknowledged delivery on the tagged case. The case displayed a response deadline of 26 December 2026 at 16:15 EAT (East African Time). |
| Alert clearance | After the notification refresh finished, the deposit alert and pending badge had cleared. The unrelated move-out notice remained visible. |

No deduction was posted. Deposit and water posting, live cutover, M006, and the PR #38 deployment retry remain gated.
