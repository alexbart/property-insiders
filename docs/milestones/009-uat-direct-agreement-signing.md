# Direct agreement signing preview

Hosted UAT uses two signers per draft.

| Agreement | Counterparty | Agency |
| --- | --- | --- |
| Tenant | Linked tenant account | Designated MD |
| Landlord | Linked corporate landlord representative account | Designated MD |

Agreement acknowledgement and signing use separate records. An administrator picks a published PDF and the existing relationship binding, then opens the exact prepared PDF and reviews the two signing roles. The workflow adds a signing page containing the two signature boxes and an agency stamp box. The counterparty draws a signature using a mouse, touchscreen, or stylus. The MD can draw or select a previously uploaded PNG and may explicitly apply the company stamp. The signed copy includes both marks, Nairobi dates and times, and the prepared document SHA-256. The register highlights the signing status and links to the signed PDF.

## Review deployment

1. Apply `20261210120000_add_uat_agreement_signing` to the verified UAT database.
2. On the c4ld UAT deployment set `AGREEMENT_ACKNOWLEDGEMENTS_ENABLED=true` and `AGREEMENT_SIGNING_UAT_ENABLED=true`. Set `AGREEMENT_SIGNING_UAT_MD_USER_ID` to the existing active, linked UAT administrator account designated as MD. Use the application user ID.
3. Leave `AGREEMENT_SIGNING_UAT_RELEASE_ENABLED` unset or false for review. Prepare the new tenant and landlord versions with the approved PDFs and their upload evidence. Open each prepared draft from Agreement administration to review the source pages and the two-signer page. Confirm the linked landlord account belongs to the intended corporate representative. Use synthetic marks and stamps.
4. After the owner authorizes a signing run, enable the release flag and release each exact prepared PDF individually. Verify both parties can sign for their own accounts, and that the existing acknowledgement register is unchanged by signing.

This flag pair controls the synthetic UAT workflow. Production use requires a separately approved signing method and release process.

