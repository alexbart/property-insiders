# Deposit posting — hosted UAT acceptance

Accepted on 12 December 2026. This hosted check covered the schema upgrade, preservation of existing review cases, and the disabled posting path. The posting and full-reversal tests used synthetic funds in [isolated local UAT](deposit-posting-local-uat.md).

## Migration and preserved cases

Applied only `20261212190000_add_deposit_posting` from [PR #136](https://github.com/alexbart/property-insiders/pull/136), merged at `c5fc617ebf4945321954b8b8781db28e24e6865b`, to Supabase `propertyinsiders-uat`. Prisma migration history showed one completed entry for the migration. A before-and-after fingerprint of the existing case fields matched for all three records. Row-level security was enabled on both new tables.

All three cases loaded in [c4ld Deposit deduction review](https://property-insiders-c4ld.vercel.app/deposit-deductions).

| Lease | Verified status |
| --- | --- |
| `LSE-2026-0002` | Published |
| `LSE-2026-0003` | Published |
| `LSE-2026-0004` | Approved |

## Posting gate

The approved case exposed no accounting or posting controls on c4ld. The deposit positions and movements tables each contained zero rows after the upgrade. The server restricts posting to explicitly enabled loopback local UAT.

Live deposit and water posting, live cutover, M006 and the PR #38 retry remain gated.
