# Annex 1 handover — UAT

The handover feature defaults off. For isolated UAT set server `HANDOVER_UAT_ENABLED=true`, configure `HANDOVER_UAT_AGENCY_USER_ID` to the active administrator appointed to countersign, and set frontend `VITE_HANDOVER_UAT_ENABLED=true`. Local UAT also uses `UAT_MODE=true`. Hosted UAT requires the existing `VITE_HOSTED_UAT=true` environment marker. These settings require a separate hosted activation decision. Apply the additive migration in the selected UAT environment first.

1. Publish the Annex 1 preset, then complete and independently finalise a unit inspection using that template. Open **Prepare Annex 1 handover**, select the lease, and pick move-in or move-out. The handover date is derived from the lease. A signed move-in version supplies the prior condition for move-out comparison.
2. Record deposit and goodwill references independently. Missing deposit remains **Unverified**. Missing goodwill means **Not applicable**. Use synthetic references in UAT. A Finance Officer who did not prepare the draft must verify any supplied references before a separate administrator can issue the fixed PDF.
3. The linked tenant opens the handover from Agreements or the notification bell, downloads the issued PDF and records receipt. A concern lists the affected checks and blocks signatures. Staff prepare a replacement with the resolution and reissue it. Existing versions and events stay in history.
4. The tenant signs the exact acknowledged PDF. The designated agency user downloads the same version and countersigns. Both parties can download the resulting signed PDF. The issued hash, signer identity and timestamp are retained for audit.

This slice captures authenticated tenant and agency signatures. Additional joint signatories require a verified lease relationship. Offline signed documents and supporting photos remain in their existing evidence workflows. The handover does not create a payment, charge, refund, deduction, or occupancy change.

Live deposit and water posting, live cutover, M006 and the PR #38 retry remain gated. The landlord listing fee stays last.
