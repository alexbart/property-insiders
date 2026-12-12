# Deposit posting — local UAT

Start with a fresh, isolated loopback PostgreSQL database named `property_insiders_uat` and synthetic records. Replay migrations there. Set backend `UAT_MODE=true`, `DEPOSIT_POSTING_UAT_ENABLED=true` and `DEPOSIT_POSTING_UAT_PROPERTY_IDS` to the comma-separated IDs of the synthetic properties. Set frontend `VITE_DEPOSIT_POSTING_UAT=true` for the development UI. The server rejects hosted environments, databases outside the local UAT target, and properties outside this list. The UI flag alone grants no access.

Use a newly approved synthetic case. Existing cases approved before the snapshot migration remain reviewable and cannot post. Finance prepares a reconciled opening position with a unique custody reference and restricted evidence reference. A different Finance Officer checks the source and verifies the position. A separate Finance Officer posts the exact preview. The posting reduces the held deposit and records the corresponding damage-recovery clearing amount in the deposit subledger. It creates no rent, payment, payout or cash movement.

To correct a posting, Finance proposes a full reversal with an evidence reference in the reason. An independent administrator approves and executes it. Check the original posting and the reversal in Finance reconciliation and check the net movement in the bound tenant view. Actual cash refunds, transfers, external settlement and general-ledger integration require separate scope. Use only synthetic custody positions with no external movements in this slice.

The live posting, cutover, M006 and PR #38 gates remain in place.
