# Financial year and inspection updates — hosted UAT acceptance

The owner accepted the c4ld browser checks on 12 December 2026. [PR #138](https://github.com/alexbart/property-insiders/pull/138) merged at `8c7243cc6a1ebcbfd70fe20aeef74ed9a7e9c576`. Post-merge CI, the production workflow and both Vercel deployments passed on that commit. No database migration was required.

| Check | Observed result |
| --- | --- |
| July–June financial-year preset | FY 2025/26 selected 1 July 2025 through 30 June 2026. FY 2026/27 to date ran for synthetic property `PROP-2026-0001` from 1 July through 12 December 2026. |
| Statement and CSV parity | The downloaded CSV matched the screen's date range, opening and closing recorded-through cutoffs, and both movements. Rent charge `RCH-2026-000001` of KES 1,000 less allocation `ALC-2026-000001` of KES 40 reconciled to KES 960 outstanding. |
| Annex 1 checklist | The admin form loaded all seven condition items and the optional comments field. The checklist was left unpublished. |
| Inspection property filter | Nine properties preloaded by name and reference without a search. Selecting `PROP-2026-0001` returned its two inspection records. |
| Recent activity | The dashboard displayed populated rows under Activity, Record and Time (EAT). |

Live deposit and water posting, live cutover, M006 and the PR #38 retry remain gated.
