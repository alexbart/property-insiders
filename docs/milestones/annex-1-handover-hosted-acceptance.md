# Annex 1 handover — hosted UAT acceptance

Accepted on 13 December 2026 on c4ld. The synthetic move-in handover for `LSE-2026-0002`, version 1, ran on the redeploy of [PR #140](https://github.com/alexbart/property-insiders/pull/140) merge commit `331e62982b597317adad582e2908d54a3bdd0f62`. The hosted UAT migration was `20261212210000_add_inspection_handovers`.

| Check | Observed result |
| --- | --- |
| Preparation and issue | The caretaker recorded seven checklist findings and an optional comment. An administrator finalised the inspection. A separate Finance Officer verified the references, and an administrator other than the draft preparer issued the handover. |
| Separate references | The deposit was KES 150.00 under `UAT-ANNEX-140-DEP-01`. Goodwill was KES 50.00 under `UAT-ANNEX-140-GW-01`. Both were synthetic references. |
| Tenant alert and acknowledgement | The linked tenant saw one handover awaiting acknowledgement, downloaded the issued PDF and acknowledged receipt at 09:30 EAT. The alert cleared. |
| Signatures | The tenant signed at 09:31 EAT. The designated agency signer countersigned, and c4ld showed **Signed and finalised**. Both marks were synthetic. |
| Signed PDF | The downloaded two-page PDF contained both signature marks and separate deposit and goodwill references. Its recorded issued-document SHA-256 matched the downloaded issued PDF. |
| Audit event | c4ld Audit Logs showed `INSPECTION_HANDOVER_SIGN_AGENCY` at 09:35:19 EAT for handover `f3116824-c44c-4dfa-b2b8-18c1b4fa292a`. |

The browser test used the PR #140 handover screen. The separate table and detail modal are tracked in [PR #141](https://github.com/alexbart/property-insiders/pull/141). The signed PDF is a separate printable document.

Live deposit and water posting, live cutover, M006 and the PR #38 retry remain gated. The one-off listing fee stays last.
