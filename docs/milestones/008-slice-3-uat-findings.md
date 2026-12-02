# M008 Slice 3 — Property and tenant lifecycle UAT


**Status: complete.** UAT-001 through UAT-003 were corrected and independently accepted through the merge of PR #56. Post-merge CI, the production workflow and both Vercel production deployments passed on `ab361e39c667ce5cf648fed3224ea4f65bdaf124`. [PR #56](https://github.com/alexbart/property-insiders/pull/56) · [CI](https://github.com/alexbart/property-insiders/actions/runs/46880588704) · [Production workflow](https://github.com/alexbart/property-insiders/actions/runs/46880588598) · [Primary Vercel](https://vercel.com/alexbart695gmailcoms-projects/property-insiders/GAZArJ9GZfghi8d8T2Enh9xNiMyX) · [Secondary Vercel](https://vercel.com/alexbart695gmailcoms-projects/property-insiders-c4ld/12C6vzQzVFWqzPgN4VxfFh3dWEx1)

Baseline 761040c5e24021331746d0c3a842e84c3c329560. Initial run `S3-74616c6f5` returned HTTP 404 when creating a property, building or unit. The writes rolled back. The detail read used the shared Prisma client while its write transaction was still open.

| Defect | Correction and regression |
| --- | --- |
| UAT-001 — Property create | Creation, edits and status responses read through the write transaction. The API regression checks HTTP 201, committed state and audit. |
| UAT-002 — Building create | Creation, edits and status responses use the same transaction client. Regression checks correct property linkage, committed state and audit. |
| UAT-003 — Unit create | Creation, edits and status responses use the same transaction client. Regression checks building and property linkage, committed state and audit. |

## Corrected local UAT run

Run `S3-FIX-7a8e9f5c` used the seeded administrator and tagged application-created records. It verified property creation, edit, activation and deactivation, building and unit creation and edits, tenant creation and edit, and landlord creation and ownership assignment. The API rejected unauthenticated directory access and attempts to link a unit to a building on another property.

The lease journey covered creation, activation and occupied unit status, rejection of an overlapping activation, renewal linkage, termination, pending handover, and four audit events on the original lease. The first rerun stopped at the duplicate tenant phone guard. The completed rerun used a unique synthetic number. Both runs left tagged records for traceability. A fingerprint across all 171 original portfolio rows matched before and after each run.

The timed expiry transition and non-admin scope were covered by the existing PostgreSQL lifecycle regressions. The local tagged rerun used the administrator and did not advance the clock or create additional test identities.

M006 remains open. All five production restrictions stay in place and the PR #38 retry remains separately gated.