# Ownership share and landlord case summary — hosted UAT acceptance

Hosted UAT on c4ld was accepted on 12 December 2026 for [PR #130](https://github.com/alexbart/property-insiders/pull/130), merged at `a355fc56debeaf5912ea62cee37b546b3632d6ed`.

- A UAT administrator used **Add Ownership Share** on synthetic property `PROP-2026-0001` to save a 1% share for `rakinyi@property-insiders.com` for 12–13 December 2026. Property Details displayed the linked account, the date range, and 1.00% allocated.
- Signed in as Rakinyi, the **Deposit deduction review** page showed the synthetic property name, lease reference `LSE-2026-0002`, and **Published** status. It showed no deduction or deposit amounts, evidence photos, or dispute details. The older `LSE-2026-0003` case showed **Disputed** status while its dispute reason stayed hidden. The landlord view had no case editing actions.

## Requested follow-up

Extend the published case view for the landlord of the property to show item-level damage particulars, such as the affected door, and the proposed amount for each item. Keep the view read-only. Hosted UAT verified the summary above. Item-level visibility is a follow-up change.

Deposit and water posting, live cutover, M006, and the PR #38 deployment retry remain gated.
