# Landlord deposit particulars — hosted UAT acceptance

Hosted browser UAT on c4ld was accepted for [PR #132](https://github.com/alexbart/property-insiders/pull/132), merged at `2a76aa3c789f65582ca556e32ffac943340f1006`.

Rakinyi signed in as the UAT landlord with the existing end-dated share on synthetic property `PROP-2026-0001`. In **Deposit deduction review**, the published case `UAT-DEPOSIT-128-ALERT` on lease `LSE-2026-0002` showed **Proposed deductions by item** with the simulated entry-door scuff and its proposed amount of **KES 100.00**.

The landlord view had no editing or decision controls. Evidence photos, deposit balances, and dispute details were hidden. The older case on `LSE-2026-0003` displayed **Disputed** status and its item particulars, with the dispute reason hidden. The browser check used the assigned synthetic property. Automated tests cover denial outside the landlord's property scope.

Deposit and water posting, live cutover, M006, and the PR #38 deployment retry remain gated.
