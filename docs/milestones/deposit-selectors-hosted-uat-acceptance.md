# Deposit selectors and damage references — hosted UAT acceptance

Hosted UAT on c4ld was accepted on 12 December 2026 for [PR #126](https://github.com/alexbart/property-insiders/pull/126), merged at `5979c4ed4e3ef241839d7407d1342bba46e20c0a`. The test used synthetic leases and evidence.

| Check | Observed result |
| --- | --- |
| Hosted migration | Applied only `20261212170000_add_lease_damage_references` to hosted UAT. Verified its successful Prisma migration record. The one existing report was preserved and backfilled as `LSE-2026-0003-DMG-001`. |
| Scoped lease dropdown | The caretaker saw three eligible synthetic leases from the assigned property. Searching by unit reference `M010S1-UAT-01` returned `LSE-2026-0004` and retained the selected lease. `LSE-2026-0003` already had a submitted deduction case and stayed out of the dropdown. |
| Sequential references | The UAT admin created two reports on `LSE-2026-0002` with synthetic photo evidence. `UAT-126-DMG-A` received `LSE-2026-0002-DMG-001` and `UAT-126-DMG-B` received `LSE-2026-0002-DMG-002`. |
| Damage report picker | The caretaker selected each tagged report in turn on `LSE-2026-0002`. Switching to `LSE-2026-0004` reset the picker to “No damage report” and removed both previous options. |

The hosted dataset had no eligible lease on another property for a negative browser check. The PostgreSQL regression covers denial for a caretaker without the required property assignment.

No deduction statement was submitted during the picker check. Deposit and water charge posting, live cutover, M006, and the PR #38 deployment retry remain gated.
