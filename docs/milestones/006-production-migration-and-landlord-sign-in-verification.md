# Production migration recovery and hosted landlord sign-in verification

**Status** Verified operational repair. M006 remains open.

## Production schema recovery

Hosted Supabase authentication issued an administrator token, but the Vercel application returned HTTP 500 on authenticated profile and landlord requests. Database readiness returned 200. Read-only checks found two columns required by deployed code missing from the public schema. The migration history contained 14 of the 28 migrations on main.

With explicit approval, the public application schema was exported to access-restricted local application-data storage. The compressed archive was hash-verified and restored into PostgreSQL bound to local loopback. The restored copy contained 33 public tables, 14 applied migrations, one application user and zero landlords. All 14 pending migrations applied successfully to the restored copy. Its PostgreSQL instance was stopped after verification. This was a scoped application-schema restore. Supabase Auth and production key escrow were outside the exercise.

The same migration batch was then applied to production Supabase using the session pooler. Prisma verified 28 of 28 migrations and reported the schema up to date. On the c4ld production project, database readiness and authenticated administrator profile both returned 200 after migration.

## Hosted landlord sign-in

The first hosted attempt exposed a server-side Supabase verification configuration issue and then a transaction visibility error in landlord creation. The c4ld project was redeployed with the server-only verification configuration. [PR #50](https://github.com/alexbart/property-insiders/pull/50) corrected the transaction read and added a PostgreSQL regression.

The verified merge commit was `56a5736c990cb20245c455f21fddb8382e2dd0e5`. [Main CI](https://github.com/alexbart/property-insiders/actions/runs/46831035185) · [Production workflow](https://github.com/alexbart/property-insiders/actions/runs/46831035287) · [Primary deployment](https://vercel.com/alexbart695gmailcoms-projects/property-insiders/FPFUYxMqRmRqYZyEGocJoKGtA9Ar) · [c4ld deployment](https://vercel.com/alexbart695gmailcoms-projects/property-insiders-c4ld/3cTPweyiXaDGeGwdSRBoEzZx4JZL)

CI, the production workflow and both Vercel deployment checks passed on that commit. The lifecycle test was run through the hosted c4ld API using a dedicated synthetic landlord.

| Check | Observed result |
| --- | --- |
| Administrator authentication and database readiness | HTTP 200 for both |
| Administrator creates landlord and provisions confirmed Auth identity | HTTP 201 for creation and 200 for provisioning |
| Landlord signs in after provisioning | Auth token issued and application profile returned HTTP 200 |
| Landlord attempts an administrator-only action | HTTP 403 |
| Administrator revokes sign-in | HTTP 200, then existing session rejected with HTTP 401 |
| Administrator restores sign-in | HTTP 200, then fresh landlord session and application profile returned HTTP 200 |
| Landlord financial reporting before revocation and after restoration | HTTP 404 in both checks |
| Test cleanup | Application access revoked again, session rejected with HTTP 401, and Supabase test identity disabled |

## Release boundaries

This evidence supports the scoped migration repair and the hosted sign-in lifecycle. Gate closure still requires the formal evidence and approvals in the [M006 readiness checklist](006-financial-disclosure-production-readiness.md). The PR #38 deployment retry remains separately gated.

Former-owner disclosures, landlord financial reporting, property-manager financial access, automatic deletion and production penalty posting remain disabled.