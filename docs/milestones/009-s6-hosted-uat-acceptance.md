# M009 Slice 6 — Hosted UAT acceptance

**Status: Complete.** Owner acceptance recorded on 9 December 2026.

- [PR #83](https://github.com/alexbart/property-insiders/pull/83) merged at `2aa4b7616a21e15a5e76610419ec373d5c5c84c1`. Only migration `20261210090000_add_portal_agreements` was applied to hosted UAT for this slice. The Prisma ledger recorded it as complete, and all three agreement tables had row-level security and immutability triggers.
- Agreement acknowledgements were enabled on c4ld hosted UAT. The [redeployment](https://vercel.com/alexbart695gmailcoms-projects/property-insiders-c4ld/AkZS3bVsZkn8zuKSpaWYwSNrJe2Z) was Ready and Current on the exact merge commit, and database readiness passed.
- **Tenant:** The linked test account saw the agreement prompt for synthetic lease `LSE-2026-0002`, downloaded the assigned PDF, recorded the acknowledgement, and continued to the tenant dashboard.
- **Landlord:** The linked test account saw the agreement prompt for synthetic property `PROP-2026-0003`, downloaded the assigned PDF, recorded the acknowledgement, and continued to the landlord portfolio dashboard.
- Both downloads matched their synthetic source PDFs by SHA-256. Hosted database verification found exactly one `AGREEMENT_ACKNOWLEDGED` audit event per test account. Each actor and PDF hash matched the acknowledgement for version `UAT-20261209-S6-01`.

## Approved template versions · 10 December 2026

**Result: Pass on hosted UAT.** Both approved PDFs were uploaded, published, and assigned to the designated test accounts. Microsoft Defender reported no threats for either exact PDF, and the stored document hashes matched the approved SHA-256 values.

| Agreement version | Test relationship | Effective date (Nairobi) | Acknowledged at (Nairobi) | Matching audit events |
| --- | --- | --- | --- | --- |
| `UAT-20261210-TENANT-01` | Tenant lease `LSE-2026-0002` | 10 Dec 2026 | 10 Dec 2026, 11:53:49 | 1 |
| `UAT-20261210-LANDLORD-01` | Verified ownership for `PROP-2026-0003` | 10 Dec 2026 | 10 Dec 2026, 11:59:54 | 1 |

Each test account downloaded its assigned version, recorded the read acknowledgement, and continued to its dashboard. The hosted [Acknowledgement register](https://property-insiders-c4ld.vercel.app/agreement-administration) showed **Acknowledged** for both versions. Each `AGREEMENT_ACKNOWLEDGED` event matched the account, assignment, version, and PDF hash.

## PR #90 hosted register retest · 10 December 2026

**Result: Pass on c4ld hosted UAT.** GitHub CI and deployment checks passed for the exact c4ld preview and for merge commit `8127f09aa97973220c7e407213629eefc40ffb39`. After the merge, the live administrator register displayed Agreement, Relationship, Effective date, Acknowledged at, and Status columns. [PR #90](https://github.com/alexbart/property-insiders/pull/90) · [c4ld preview](https://property-insiders-c4ld-git-2c4e29-alexbart695gmailcoms-projects.vercel.app) · [Merged deployment](https://vercel.com/alexbart695gmailcoms-projects/property-insiders-c4ld/F33AUyZ42pcqkTNB3T1yorQQm8Pc) · [Hosted register](https://property-insiders-c4ld.vercel.app/agreement-administration)

| Agreement version | Effective date | Acknowledged at (Nairobi, UTC+3) | Stored timestamp (UTC) | Register status |
| --- | --- | --- | --- | --- |
| `UAT-20261210-TENANT-01` | 10 Dec 2026 | 10 Dec 2026, 11:53:49 | `2026-12-10T08:53:49.954Z` | Acknowledged |
| `UAT-20261210-LANDLORD-01` | 10 Dec 2026 | 10 Dec 2026, 11:59:54 | `2026-12-10T08:59:54.726Z` | Acknowledged |

Both displayed timestamps matched the stored UTC instants at second precision in Nairobi time. Both effective dates matched the stored date `2026-12-10`.

Acceptance covers hosted UAT read acknowledgement for the synthetic fixtures and the two approved template versions. Contract execution, electronic signatures, and automation based on agreement terms remain separate scope decisions. Any migration of legacy officer role assignments still requires review and explicit approval of the mapping under the Slice 1 procedure.

M006 restrictions remain in place, and the PR #38 retry remains separately gated.
