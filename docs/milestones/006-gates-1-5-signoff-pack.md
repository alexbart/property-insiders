# M006 signoff pack — Gates 1–5

**Draft for owner assignment and evidence review.** All gates are open. Record names, dates and evidence references in the approved restricted review register. Use opaque references for identity records, backup and key identifiers, and audit events. Keep evidence payloads and secrets in their approved custody systems.

## Forms

### Named-owner assignment

Enter a named accountable lead, a backup, each required approver and the independent verifier. Have each person acknowledge their role. For rehearsals, record operators separately from witnesses and approvers.

| Gate | Proposed accountable role | Required participants | Named lead / backup | Named approvers / independent verifier | Acknowledged / target date |
| --- | --- | --- | --- | --- | --- |
| 1 — Recipient verification | Business operations | Privacy, security, finance operations, independent witness | ___ | ___ | ___ |
| 2 — Key custody and escrow | Security operations | Primary and backup custodians, independent access approver, security engineering, database operations | ___ | ___ | ___ |
| 3 — Representative recovery | Database operations | Restore operator, security, privacy, both custodian paths, independent observer | ___ | ___ | ___ |
| 4 — Retention | Data protection | Legal, records operations, hold and exception owners, backup owner | ___ | ___ | ___ |
| 5 — Handoff and rollback | Finance operations | Separate preparer, verifier and approver, authorised release operator, security witness, release and halt owners | ___ | ___ | ___ |

### Evidence review and closure

Copy this form for each reviewer and each gate. Attach one result per condition. Record closure only after an independent verifier confirms every condition and the accountable approvers sign the closure decision.

| Field | Entry |
| --- | --- |
| Gate, scope and exclusions | ___ |
| Evidence title, exact version or SHA, restricted reference | ___ |
| Reviewer, role and decision date | ___ |
| Decision and rationale | Approve / Conditional / Reject · ___ |
| Condition, remediation owner and due date | ___ |
| Verification result, reference, independent verifier and date | ___ |
| Final closure decision, approvers and date | Open / Closed · ___ |

### Rehearsal result

Copy per exercise. Record scenario ID, environment and data authorisation, operator and witness, dates, expected and actual outcomes, redacted log or audit references, discrepancies, remediation owner and due date, cleanup evidence, and witness decision. Keep a failed or aborted scenario open for retest. Abort if isolation fails, provenance is uncertain, or secrets or restricted evidence are exposed. Preserve incident evidence through the approved escalation process.

## Gate 1 — Recipient verification

- **Review evidence.** Exact procedure version, approved source register with issuer, independent validation method, freshness and escalation criteria, evidence-custody access rules, and proposed delivery channel controls.
- **Rehearsal.** Use synthetic individual and corporate cases. Verify identity, historical ownership dates, representative authority and delivery destination through approved independent sources. Introduce contradictory ownership evidence, a requester-supplied mandate without corroboration, expired verification and a destination change.
- **Pass evidence.** The valid case identifies the exact recipient and evidence version. Each exception blocks progression and records escalation. The witness confirms that access is restricted and logs contain references only.
- **Next action.** Assign business, privacy and security reviewers and submit the source register for their decisions.

## Gate 2 — Production key custody and escrow

- **Review evidence.** Approved escrow and access procedure, named custodians and independent approver, backup-to-key inventory, access and revocation logs, and rotation and compromise plan that preserves recovery of retained ciphertext and backups.
- **Rehearsal.** Walk through requests, independent approvals and temporary retrieval in an isolated exercise. Repeat with the primary custodian unavailable. Exercise an unauthorised request and demonstrate how access is revoked. Walk through suspension during a key incident and the evidence needed before key retirement.
- **Pass evidence.** Both approved paths have attributable audit records. The unauthorised attempt is denied. Record key references only. Separately capture formal approval of actual production custody and escrow arrangements.
- **Next action.** Name the custodians and independent approver, then obtain security approval of the procedure before Gate 3.

## Gate 3 — Production-representative recovery

- **Review evidence.** Accepted synthetic baseline, approved representative dataset and isolation, matched backup and key references, pre-agreed RTO and RPO, and a witnessed run record. Use a production-sized representative dataset where possible. Actual production data requires separate explicit scope, custody and cleanup approval.
- **Rehearsal.** Disable outbound delivery and public access. From simulated declaration, verify and restore the backup, retrieve its matching key through escrow, and compare a representative sample of decrypted artifacts with stored SHA-256 hashes. Test missing and wrong keys and the production-mode release block in the isolated harness. Exercise backup custodian recovery and revoke temporary access at cleanup.
- **Pass evidence.** Record elapsed time through verified recovery, achieved restore point against both objectives, sample counts and hash results, denial with zero CSV bytes and no successful access audit, fallback-path results, and witnessed cleanup.
- **Next action.** Close the custody prerequisites, approve dataset and objectives, then schedule the isolated drill with an independent observer.

## Gate 4 — Retention and legal signoff

- **Review evidence.** Signed policy version and effective date covering proposed 90-day delivered CSV, 30-day unreleased draft, two-year supporting evidence and seven-year audit and metadata clocks. Obtain decisions on undelivered copies, backups, holds, longer obligations, and responsibility for exceptions.
- **Rehearsal.** Use isolated synthetic cases for confirmed delivery, unconfirmed delivery, rejection, an active legal hold, and a longer preservation obligation. Walk through the due-date calculation, hold precedence, exception approval, and a simulated deletion record.
- **Pass evidence.** Witnessed decisions match the approved policy across every scenario. Underlying ledger and independently required source records are preserved. Automatic deletion remains disabled.
- **Next action.** Assign legal, data-protection and records owners, and submit the proposed schedule and exception scenarios for review.

## Gate 5 — Controlled handoff and rollback

- **Review evidence.** Approved private channel, staff role matrix, scoped synthetic case, supervised rehearsal record, and named halt and incident owners.
- **Rehearsal.** In isolation, use separate administrators to prepare, verify and approve and an authorised operator to release. Match the approved recipient, verification version, scope, cutoffs and exact CSV hash. Record release, authenticated download and simulated recipient-confirmed delivery separately. Exercise changed recipients, revoked verification, later attribution disputes, and a hash mismatch. Invoke the halt procedure and simulate a misdirected copy.
- **Pass evidence.** Each invalid case is denied. The witness verifies that rollback stops further handoffs and retrieval, preserves audit evidence, and escalates any already delivered copy through the approved incident process.
- **Next action.** Confirm Gate 1 procedure inputs and channel approval, then schedule the witnessed rehearsal with finance and security.

## Release boundaries

Gate 6, the PR #38 deployment retry, remains separately gated. Gate 7 requires capability-specific release decisions. Former-owner disclosures, landlord financial reporting, property-manager financial access, automatic deletion, and production penalty posting remain disabled.
