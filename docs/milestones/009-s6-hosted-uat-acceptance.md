# M009 Slice 6 — Hosted UAT acceptance

**Status: Complete.** Owner acceptance recorded on 9 December 2026.

- [PR #83](https://github.com/alexbart/property-insiders/pull/83) merged at `2aa4b7616a21e15a5e76610419ec373d5c5c84c1`. Only migration `20261210090000_add_portal_agreements` was applied to hosted UAT for this slice. The Prisma ledger recorded it as complete, and all three agreement tables had row-level security and immutability triggers.
- Agreement acknowledgements were enabled on c4ld hosted UAT. The [redeployment](https://vercel.com/alexbart695gmailcoms-projects/property-insiders-c4ld/AkZS3bVsZkn8zuKSpaWYwSNrJe2Z) was Ready and Current on the exact merge commit, and database readiness passed.
- **Tenant:** The linked test account saw the agreement prompt for synthetic lease `LSE-2026-0002`, downloaded the assigned PDF, recorded the acknowledgement, and continued to the tenant dashboard.
- **Landlord:** The linked test account saw the agreement prompt for synthetic property `PROP-2026-0003`, downloaded the assigned PDF, recorded the acknowledgement, and continued to the landlord portfolio dashboard.
- Both downloads matched their synthetic source PDFs by SHA-256. Hosted database verification found exactly one `AGREEMENT_ACKNOWLEDGED` audit event per test account. Each actor and PDF hash matched the acknowledgement for version `UAT-20261209-S6-01`.

Acceptance covers the hosted UAT read-acknowledgement workflows for synthetic PDFs. Contract execution, electronic signatures, and automation based on agreement terms remain separate scope decisions. Any migration of legacy officer role assignments still requires review and explicit approval of the mapping under the Slice 1 procedure.

M006 restrictions remain in place, and the PR #38 retry remains separately gated.
