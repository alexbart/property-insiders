# M006 — Isolated database and key recovery drill

**Result: passed with synthetic data. Operational signoff is pending.**

- **Application baseline:** `a921c493aee5c40cea551879d879c4d0e43bd7de`.
- **Backup reference:** M006-TEST-BACKUP-01, a PostgreSQL custom-format dump of a synthetic source database with one verified and independently approved case and one encrypted CSV.
- **Key reference:** M006-TEST-KEY-01, a synthetic key recovered from a separate Windows DPAPI-protected test file. This exercised separate key recovery under the local operator account.
- **Isolation:** Loopback-only PostgreSQL, a fresh restore database, and in-process API requests with test identities. No external handoff was attempted.
- **Database restore:** 3.76 seconds, including destination database creation. The restore-to-verification sequence took 16.14 seconds locally.
- **Matching key:** The download returned HTTP 200. The recovered CSV matched its stored SHA-256 hash and created one staff-access event.
- **Missing and wrong keys:** Both download attempts returned HTTP 409, without a CSV response or a staff-access event.
- **Production guard:** The production-mode request returned HTTP 403 even with the release flag set inside the isolated test.
- **Review:** Database and security operations review is pending. This drill used a local test escrow and synthetic backup. Production escrow, custodian access, backup selection, and recovery objectives still require evidence and approval.

## Outstanding signoffs

1. Business, privacy, and security approval of the [recipient verification procedure](006-recipient-verification-procedure.md), evidence repository, staff responsibilities, and private delivery channel.
2. Database and security operations signoff on the approved escrow and isolated recovery process, including the production custodian and backup custodian, retained backup and key matching, key rotation, and incident response.
3. Legal and data-protection signoff on the proposed retention clocks, legal holds, exceptions, backup handling, and deletion responsibilities.
4. Finance and security signoff on the controlled private handoff and rollback rehearsal, followed by separate business, legal, security, and technical approval for any activation change.

Production disclosure, landlord and property-manager financial access, automatic deletion, and production penalty posting remain disabled.
