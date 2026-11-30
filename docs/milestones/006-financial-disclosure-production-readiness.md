# M006 — Financial Disclosure Production Readiness

**For review. Production activation is on hold.** M005 development and technical verification are complete. This checklist records the evidence and approvals needed for a separate release decision.

## 1. Recipient and ownership evidence

- [ ] **Business operations and privacy.** Approve a written procedure that identifies acceptable sources for personal identity, historical ownership, and corporate representative authority. Define how staff validate the source, the relevant ownership dates, the representative's authority, the intended recipient, and the private delivery destination.
- [ ] **Security operations.** Approve the restricted evidence repository, access roles, and review logs. Store secure references in disclosure cases and keep copies of identity documents out of tickets, logs, and delivery records.
- [ ] **Finance operations.** Rehearse with distinct administrators for preparation, verification, and approval, plus an authorised release operator. Verify that the approver sees the exact evidence version, recipient, statement scope, cutoffs, and CSV hash. Exercise expired or revoked evidence, changed representatives, unresolved attribution, and legacy approvals. Record release authorisation, staff download, and recipient delivery as separate events.
- [ ] **Business owner.** Approve the staff roles, permitted financial fields, and private handoff channel. Define how staff verify the destination, record delivery confirmation, and escalate a failed or misdirected handoff.

## 2. Encryption key custody and recovery

- [ ] **Security operations.** Document the production key custodian and backup custodian, restricted escrow location, access approval procedure, and how key access is logged. Record the key reference and exercise date in the review packet. Keep key material in approved secret storage.
- [ ] **Database and security operations.** Run an isolated database-and-key restoration drill with outbound delivery disabled. Restore a representative backup, recover the matching key through the approved process, decrypt sample artifacts, and compare plaintext SHA-256 hashes with stored hashes. Record the backup and key references, artifact counts, results, elapsed recovery time, and reviewer. Test that a missing or wrong key prevents release of CSV bytes. Clean up temporary restored copies in accordance with the approved procedure.
- [ ] **Security engineering.** Approve the rotation and compromise response procedure. The current single-key format requires a separately reviewed change to rotate retained ciphertext. Document how retained backups stay recoverable, when older keys may be retired, and how release is suspended during a key incident.

## 3. Retention and legal signoff

- [ ] **Legal and data protection.** Sign off on the applicable policy version, the retention clocks below, and exceptions for longer legal, contractual, accounting, tax, or litigation obligations. Record the approvers, decision date, and effective date.

| Record | Proposed period | Starting event |
| --- | --- | --- |
| Delivered CSV | 90 days | Confirmed recipient delivery |
| Unreleased CSV draft | 30 days | Rejection, cancellation, or expiry |
| Supporting identity and historical ownership evidence | 2 years | Case closure, subject to longer obligations |
| Disclosure audit trail and artifact hash, scope, cutoffs, and release metadata | 7 years | Last recorded case event |

- [ ] **Privacy and records operations.** Assign owners for legal holds, exceptions, overdue delivery follow-up, and documented deletion. Define how to handle released CSVs without confirmed delivery, and how retention applies to evidence copies and backups. Rehearse a hold, a retention exception, and a deletion audit record in isolation. Preserve underlying ledger and independently required source records. Any automatic deletion requires separate approval.

## 4. Release decision and rollback

- [ ] **Finance operations and security.** Rehearse a scoped disclosure with synthetic evidence. Record approved scope, exact CSV binding, independent review, private handoff, and delivery confirmation. Demonstrate that revoked verification and later disputes block release.
- [ ] **Release owner.** Document who can halt disclosure, how staff stop handoffs immediately, how engineering disables the release path, and how the team confirms denial after rollback. Preserve evidence and audit records. Include a response procedure for a copy already delivered.
- [ ] **Business, legal/data protection, and security owners.** Sign the release decision with the exact scope, evidence references, remediation owners, and approval date. Production former-owner disclosure requires a separately reviewed code change because the API rejects production release even when its flag is set. Review the activation change and rollback plan separately.

**Release scope separation.** Approval to activate former-owner historical disclosures applies only to that capability. Landlord portal financial reporting, property-manager financial access, production penalty posting, and automatic deletion each require their own documented security, legal, business, and technical release decision. Completion of one capability's checklist confers no approval for another.

Production former-owner disclosures, landlord and property-manager financial access, automatic deletion, and production penalty posting remain disabled. This checklist records review criteria and grants no activation authority.
