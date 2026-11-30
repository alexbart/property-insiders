# M006 — Former-owner recipient verification procedure

**Draft for business, privacy, and security review. Use synthetic evidence for rehearsals.**

## 1. Open the case

The case preparer records the historical landlord, property, requested dates, requested fields, business purpose, intended recipient, and proposed private handoff destination. Record each item using the minimum information necessary. Put supporting documents in the approved restricted evidence repository and use opaque references in the case. Keep identity documents and contact details out of ordinary tickets, logs, and email threads.

## 2. Verify identity, historical ownership, and authority

A second administrator verifies the evidence and records its sources, review timestamp, outcome, expiry or recheck date, and the exact case, person, landlord, and intended recipient.

| Check | Proposed evidence and verification |
| --- | --- |
| Individual identity | Check a government-issued identity document through an approved review process. Match it to the person requesting disclosure. Confirm the delivery destination through a separately verified contact method. |
| Historical ownership | Check an authoritative property registry record or approved title or transfer records that support the landlord, property, ownership share, and exact dates. Route gaps, conflicts, and uncertain effective dates to reconciliation. |
| Corporate authority | Verify the entity against authoritative company records, verify the representative's identity, and validate a current mandate from the entity. Check that the mandate covers receiving the requested statement and confirm it through an independently sourced company contact. Record the authority reference separately. |
| Delivery destination | Confirm the recipient controls the approved private destination using an independently verified contact. Treat a new destination, changed representative, expired evidence, or conflicting evidence as a reason to stop and review again. |

Proposed source types and verification methods require approval before live use. Document the basis for each result. Record rejection or revoke the existing verification when evidence conflicts or becomes unreliable. Use a new verification version after a material change. Escalate unresolved attribution to internal reconciliation and hold disclosure while it remains unresolved.

## 3. Independently approve and hand off

A third administrator reviews the original evidence through the restricted repository and checks the exact verification version, authorised recipient, dates, fields, cutoffs, and CSV hash. Record approval or rejection. Changes to the recipient, verification version, scope, or artifact require fresh review.

An authorised release operator confirms the same verification, approval, destination, and artifact before using authenticated staff download and the separately approved private handoff channel. Log release authorisation, staff download, and recipient-confirmed delivery as three separate events. For delivery, retain a protected acknowledgement or other approved proof tied to the exact handoff. Escalate failed or misdirected delivery immediately, halt further releases on the case, and preserve the evidence trail for incident review.

## 4. Evidence handling and signoffs

The proposed retention schedule in the [release-readiness checklist](006-financial-disclosure-production-readiness.md) requires legal and data-protection signoff. Follow legal holds and applicable longer preservation obligations. Automatic deletion remains disabled.

Before live use, business operations must approve acceptable sources, staff responsibilities, fields, and the delivery channel. Privacy and security must approve evidence storage, access review, and incident handling. Finance and security must complete the controlled handoff and rollback rehearsal. This procedure does not grant production release authority.
