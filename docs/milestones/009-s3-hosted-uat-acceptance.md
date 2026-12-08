# M009 Slice 3 — Hosted UAT acceptance

**Status: Complete.** The owner accepted Slice 3 after the hosted test with an independent reviewer.

- PR #76 merged at `46bf07ebf555d33b512fd7353bf64464e7835189`. Post-merge CI, the deployment workflow and both Vercel builds passed on that SHA. [PR #76](https://github.com/alexbart/property-insiders/pull/76) · [CI](https://github.com/alexbart/property-insiders/actions/runs/48135225696) · [Deployment](https://github.com/alexbart/property-insiders/actions/runs/48135225946)
- Hosted Supabase already recorded `20261208190000_add_officer_property_scope`. Only `20261208195000_add_approval_workflow` was applied. Both migration records were verified as finished.
- On c4ld, a landlord session was denied direct access to `/approvals`. An administrator then created **M009-UAT-20261208 Approval smoke test** against synthetic property `PROP-2026-0001`, uploaded and downloaded a synthetic PNG, and submitted revision 1. The request appeared in Review inbox.
- A different authorised actor approved the same request. Review history showed **Approved**. Audit Logs showed `APPROVAL_CREATED`, `APPROVAL_ATTACHMENT_ADDED`, `APPROVAL_SUBMITTED` and `APPROVAL_APPROVED` for `cmxf32heu0003ggd185k078iv`. The final event was recorded on 8 December 2026 at 22:33:22 Nairobi time with correlation ID `cf582407-3f54-47f8-b647-9e3ddb0e4f5c`. The submission and decision had different actor IDs.

The smoke test covered the approval workflow on c4ld. Approval recorded a decision on a synthetic request. Onboarding execution and requisition fulfilment belong to Slice 4. The requester supplied the second-reviewer session. No role grants or Auth settings were changed as part of this documentation work.

## Navigation and notifications

The [Approvals page](https://property-insiders-c4ld.vercel.app/approvals) is under **Administration → Review inbox** for eligible administrators and **Property Management → Approval requests** for eligible Operations Officers. The existing header bell displays a static empty state. Slice 3 did not connect approval activity to it. The dashboard shortcut and pending-approval alerts are proposed in the Slice 4 architecture.
