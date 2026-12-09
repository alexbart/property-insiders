# M009 Slice 6 — Versioned portal agreements

This release starts with the agreements feature disabled. The additive migration is included for review. After separate rollout approval and migration verification, set AGREEMENT_ACKNOWLEDGEMENTS_ENABLED=true on an authorised environment to enable the portal and administration endpoints. Agreement acknowledgement does not change sign-in, role assignments, financial access or ledger balances.

In Agreement administration, upload an approved tenant or landlord PDF and enter its approval reference. Download the draft to inspect the exact bytes. Record the malware scan evidence reference at publication. The reference records a staff check. The application validates the file size and PDF signature. A changed document requires a new version with its own approval and scan references.

Assign an eligible tenant lease or landlord ownership record. The landlord assignment also requires the reference to the verified premises management contract. Assignment pins the PDF to the linked portal account and relationship. A future assignment takes effect on its Nairobi date. For replacements, use a current effective date so the previous assignment stays in effect until staff supersede it. Withdrawal removes the pending gate and preserves the record.

Tenants and landlords with a pending assignment can access their agreements, Help and sign-out. Download the PDF and explicitly acknowledge reading that version. The acknowledgement and audit entry commit together. Past assignments and evidence remain available in the administrator register after replacement. The checkbox records acknowledgement of reading.

Use only synthetic PDFs and tagged records for initial UAT. Obtain approved PDFs and reviewed acknowledgement wording before client activation. Auth, existing role assignments, M006 and the separate PR #38 gate remain in effect.
