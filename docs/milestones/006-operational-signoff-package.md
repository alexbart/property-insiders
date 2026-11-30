# M006 — Operational signoff package

**Decision requested:** approve the operating procedure and recovery drill plan for their stated scope. Record approval, conditional approval, or rejection with the reviewer’s role, name, date, evidence references, and any conditions. All decisions below are pending.

## Recipient verification procedure

Review the [draft operator procedure](006-recipient-verification-procedure.md) against the following criteria. Use synthetic scenarios for reviewer walkthroughs.

| Reviewer | Decision and evidence required |
| --- | --- |
| Business operations | Approve an authoritative-source register for individual identity, historical property ownership, and corporate authority. For each source, record its issuer, how staff independently authenticate it, acceptable age, and escalation path. Approve staff responsibilities, permitted financial fields, the private handoff channel, and what counts as confirmed delivery. |
| Privacy | Approve the minimum information collected, the restricted evidence location, access and review responsibilities, and the failed or misdirected delivery response. Record retention and hold dependencies for separate legal and data-protection approval. |
| Security | Approve evidence repository access, role separation, review logging, and independent destination verification. Demonstrate that changed representatives, revoked or expired verification, destination changes, and contradictory evidence stop the handoff and trigger review. |
| Finance operations | Rehearse with separate preparer, verifier, and approver, plus an authorised release operator. Match the exact verification version, recipient, dates, fields, cutoffs, and CSV hash. Record release authorisation, download, and recipient-confirmed delivery separately. |

A requester-supplied company mandate is supporting material. Staff must check its issuer and scope through an independently sourced company contact or other approved authoritative channel. If staff cannot substantiate a material fact, record the reason and stop the case pending resolution.

## Production key custody and recovery drill plan

**Draft for database and security operations approval.** The [synthetic recovery result](006-isolated-recovery-drill.md) is the technical baseline. Production recovery objectives, custodians, and escrow references are pending.

### Before the drill

1. Name the primary and backup key custodians, independent access approver, database restore operator, and observer. Define who can request, approve, retrieve, and revoke access. Specify the approved escrow, audited retrieval method, emergency access procedure, and how the backup custodian will demonstrate recovery if the primary is unavailable.
2. Record an opaque backup identifier, its capture time and integrity check, the matching key reference, and the backup and key retention relationship. Store key material separately from database backups. Approve the recovery time objective and recovery point objective before running the exercise.
3. Obtain privacy and security approval for a production-representative backup. Use a production-sized representative dataset with encrypted specimens where possible. Any use of production data requires explicit approval of dataset scope, custody, access, cleanup, and the isolated restore environment.
4. Prepare an isolated restore target with no outbound delivery, no public endpoints, and scoped temporary access. Confirm the production database, production configuration, and live delivery channels are outside the exercise. Define abort conditions for isolation failures, uncertainty about backup provenance, and key or secret exposure.

### Execute and record

1. Start timing at the simulated recovery declaration. Verify the selected backup and restore into the isolated target. Record backup capture time, restore point, restore start and finish, integrity results, and any recovery gaps.
2. Have an authorised custodian retrieve the matching key through escrow under independent approval. Record the key reference and access audit event. Inject the key through approved secret handling and keep its value out of the evidence packet.
3. Recover a representative sample of artifacts across the backup and key references in scope. Authenticate and decrypt each artifact and compare its plaintext SHA-256 with its stored hash. Record counts and outcomes without including CSV content.
4. In the isolated harness, verify that missing and wrong keys return no CSV and create no successful access record. Verify that production mode blocks release. Capture status codes and redacted audit references. Exercise the backup custodian path separately.
5. Record elapsed time through verified recovery, achieved recovery point, and comparison to the agreed objectives. Record discrepancies and remediation owners. Revoke temporary access and handle restored data, test secrets, and working copies under the approved cleanup or hold procedure. Have the independent observer verify the record.

### Acceptance and remaining decisions

Database and security operations sign off on the observed recovery time and point, sample integrity, negative tests, custody audit, and cleanup evidence. A missed objective, failed hash, untested fallback, or missing custody evidence requires documented remediation and review.

The current single-key format requires a separately reviewed change to rotate retained ciphertext. Security must approve a rotation and compromise response covering disclosure suspension, retained backup recovery, and when old keys can be retired.

Legal retention approval, the controlled handoff and rollback rehearsal, and any capability-specific activation decision remain separate. Former-owner disclosures, landlord financial reporting, property-manager financial access, automatic deletion, and production penalty posting remain disabled.
