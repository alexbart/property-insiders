# Garbage fee preview hosted UAT acceptance

The owner accepted hosted UAT for [PR #118](https://github.com/alexbart/property-insiders/pull/118). Staff tested the December 2026 preview on c4ld from merge commit `496e69e9adacc95a287c0b592eb40e0abf73e141`, using synthetic residential property `PROP-2026-0001`. [Tested deployment](https://vercel.com/alexbart695gmailcoms-projects/property-insiders-c4ld/7h7r5ndN6iU5uaoKCxdP1VsM4UAu).

## Migration

Applied only `20261212130000_add_garbage_fee_preview_opt_in` to `propertyinsiders-uat`. Verified the `garbage_fee_opt_ins` table, enabled row-level security, and a completed Prisma migration entry.

## Hosted results

| Check | Observed result |
| --- | --- |
| Residential opt-in | The property appeared in the residential selector. Preview was disabled until the administrator confirmed December 2026 as the first month. |
| Full month | `LSE-2026-0003` showed 31 occupied days and a KES 200.00 tenant estimate. |
| Proration | `LSE-2026-0002` showed 23 occupied days and a KES 148.39 tenant estimate. The eight vacant days showed KES 51.61 as unallocated. |
| Full vacancy | `UAT-111-HANDOVER-UNIT` and `UAT112PM01` each showed 31 vacant days, a KES 0.00 tenant estimate, and KES 200.00 unallocated. |
| Repeat preview | Both previews showed identical rows. The property's rent-charge count stayed at one, and the property had one opt-in record after testing. |

The synthetic property remains opted in for UAT. The acceptance covers estimates only. The live cutover, M006, and the PR #38 deployment retry remain gated.

## UAT approval workflow

The KES 200 monthly garbage fee is a separate proposed charge on top of rent. The preview uses inclusive occupancy dates and rounds each lease amount to the nearest cent. Fully vacant units have no tenant amount. Vacancy is shown separately, and rounding each share independently can produce a small rounding variance across shares. A same-day handover attributes that day to the incoming lease. Unresolved overlaps block review.

Preparation and independent approval are available for closed months with resolved occupancy and at least one tenant estimate. The proposal stores the exact preview and its fingerprint. A changed preview requires a new proposal and review. Identical retries use the same proposal and approval. Both actions are audited.

The approval workflow defaults to disabled. After applying the proposal migration to the selected UAT database, use `GARBAGE_FEE_APPROVAL_UAT_ENABLED=true` alongside the existing hosted UAT marker or isolated local UAT mode. Approval does not post a charge or change statements. Posting and the existing release gates remain in place. The one-off landlord listing fee stays last.
