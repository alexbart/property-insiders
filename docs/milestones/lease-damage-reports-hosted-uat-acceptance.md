# Lease damage reports hosted UAT acceptance

The owner accepted the c4ld hosted UAT for [PR #116](https://github.com/alexbart/property-insiders/pull/116) on 11 December 2026. The tested deployment was built from merge commit `a243a8296416a1ed27ce09bf9c43ac9758c0fead`.

## Migration

Applied only `20261212120000_add_lease_damage_reports` to `propertyinsiders-uat`. Verification confirmed the `lease_damage_reports` table, enabled row-level security, an enabled immutability trigger, and a completed entry in Prisma migration history.

## Hosted browser results

| Check | Observed result |
| --- | --- |
| Administrator report creation | Saved `UAT-HOSTED-DAMAGE-116` on synthetic lease `LSE-2026-0003`. The portal displayed the recorded administrator and Nairobi timestamp. |
| Photo upload | Uploaded a synthetic PNG, reopened the saved evidence as an administrator, and verified that it rendered at 480 × 270 pixels. |
| Tenant visibility | The linked test tenant opened the report and rendered the same photo on their lease. The staff submission control was absent. |

The tagged report remains on the synthetic lease as UAT evidence. Deposit deductions are outside the accepted scope. The live cutover, M006, and the PR #38 deployment retry remain gated.
