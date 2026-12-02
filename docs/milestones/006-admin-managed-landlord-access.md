# M006 — Admin-managed landlord account and access lifecycle (implementation specification)

**Status: scoped change proposed; not production-activated and not a release signoff.** This document records the business instruction that landlord account provisioning, access grants, suspension, departure and later reapplication are administered by authorised staff, not self-service landlord account creation. All seven M006 operational gates and five production restrictions remain open/disabled.

## Approved business lifecycle

1. **Request and verification (manual):** An authorised administrator receives a landlord's request, validates the landlord's identity, property relationship and any company representative authority using approved procedures. An ordinary applicant does not self-assign the LANDLORD role or financial permissions.
2. **Account issuance (admin):** Only authorised administrators initiate identity-provider invitation/provisioning. The landlord sets their own secret through the provider's secure one-time invitation or password setup. Do **not** transmit plaintext credentials, choose a reusable password on behalf of the landlord, or record secrets in application/audit tables. Require confirmed provider identity before activating the application user.
3. **Link and grant (admin):** The administrator associates the verified identity with exactly one landlord record. Financial access, when separately approved for production, additionally requires explicit scoped, time-bounded, revocable property/ownership grants and its own independent checks. Creating an account or linking a landlord **must never automatically issue a financial grant**.
4. **Depart/revoke (admin):** Immediately disable the application user, revoke active sessions at the identity provider when technically supported, terminate relevant financial grants, and unlink the operational landlord-login association under audited, concurrency-safe actions. Keep historical ownership, grant events, disclosure cases, audit data and financial records intact. Revoke access; do **not** hard-delete historical records.
5. **Later request (manual):** A former landlord must contact staff for a new review. Re-verify current identity, intended account and the precise historical entitlement. Restore access only through a new authorised account-link decision and **new** scope-specific grant where applicable; old expired/revoked grants must not be reactivated or silently inherited.
6. **Emergency halt:** Authorised security/administrative personnel can disable the account and revoke grants without waiting for the former landlord's cooperation. Record actor, reason, affected account, action time and outcome.

## Existing repository baseline inspected

- `packages/backend/src/modules/users/user-service.ts`: admin-controlled user create currently inserts a **PENDING** profile with a placeholder `supabaseId`; it does **not** issue usable Supabase credentials. Admin status changes are supported.
- `packages/backend/src/middleware/authenticate.ts`: each API request requires a Supabase-authenticated identity that maps to an **ACTIVE** application user.
- `packages/backend/src/modules/landlords/landlord-service.ts`: landlord records support a `userId` link and status updates.
- `packages/backend/src/modules/landlord-grants/grant-service.ts`: financial grants are explicit, ownership/identity scoped, versioned and revocable.
- `packages/backend/src/modules/finance/landlord-reporting.ts`: read paths require current landlord identity and matching entitlement; production financial reporting remains disabled.
- `packages/backend/src/scripts/provision-account.ts`: existing bootstrap provisioning is specifically restricted to an **ADMIN** account and must not be repurposed to grant landlord access implicitly.

## Code implementation and acceptance requirements (NOT complete in this documentation change)

- Implement a staff-only landlord invitation/provisioning workflow using privileged server-side Supabase Admin APIs, with a secure invitation flow and verified identity binding. Never expose the Supabase service role key or temporary credentials in frontend responses.
- Restrict account-link, suspension, revocation and reapplication actions to an explicitly authorised administrator. Consider independent approval for sensitive financial grants and historical disclosures.
- Provide atomic database transitions and audit records for local state, and a safely recoverable/idempotent workflow for cross-system Supabase actions. Do not claim distributed atomicity between Supabase and PostgreSQL.
- Apply deterministic locks for the linked `User`, `Landlord`, and relevant grants; recheck account identity revisions and permissions after locks. Deny stale tokens immediately upon local account deactivation.
- Scope user status updates so deactivating an account does not erase historical ownership, original financial attribution, financial events or audit evidence.
- Add administrator-only React controls with explicit confirmation and reason; present disabled/active states, invite pending/failed states, and clearly distinguish account access from financial-grant approval.
- Add negative and race tests for non-admin issuance, invitation replay, role escalation, identity-link changes, revoked-token use, simultaneous grant issue/revocation, deactivation during access, and reapplication without restoration of old grants. Update strict OpenAPI and documentation.
- Run clean and populated migration checks only if schema changes are required, plus backend/frontend tests, lint, builds and CI. Submit the exact feature SHA for independent acceptance.

## M006 release boundary

**This admin-managed workflow is not a substitute for M006's seven gates.** Recipient and corporate authority verification, key custody and escrow, production-representative recovery, legal retention, private handoff and rollback, the separately authorised PR #38 retry, and capability-specific signed go/no-go decisions remain required as applicable.

Former-owner financial disclosure, landlord financial reporting, property-manager financial access, automatic deletion and production penalty posting remain **disabled**. No feature flag, production release guard, disclosure route or deletion policy is changed by this document.

M006 must **not** be marked closed until the applicable signed operational gates and production release checks have been independently verified.