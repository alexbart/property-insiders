# M009 Slice 4 — Onboarding approvals and requisitions

**Status: Architecture approved. Implementation under review.**

## Apply approved requests

Extend the Slice 3 request with a validated, typed payload pinned to its submitted revision. Start with tenant, landlord and vendor onboarding and internal requisitions. Reuse existing entity validation and creation services. Operations Officers can prepare and submit only for a property in their effective scope. Recheck that scope and the reviewer’s entitlement when applying an approval. Keep the reviewer independent of the maker.

For onboarding, show the approved payload to an authorised administrator before an explicit **Apply approval** action. Validate current property and related records, check for duplicates and create the entity, application result and audit event in one transaction. Bind the result to the exact approved revision and enforce one result per request. An identical retry returns the recorded entity. Validation or audit failure leaves the approval available for review and creates no partial entity. If the approved data need to change, resubmit for a fresh decision. Existing Slice 3 free-form approvals remain readable and require a new structured submission before execution.

A financial requisition records the property, purpose, amount in KES, supporting documents and decision. Proposed Slice 4 scope ends at the authorised requisition record. Any spending or posting follows its separately authorised workflow. Keep approval attachments private and avoid copying them into unrelated records. Existing onboarding permissions continue to govern direct administrator workflows.

## Dashboard and in-app notifications

Add an **Approvals** shortcut to dashboard management shortcuts using the same access rules as the page. Administrators with review access land in **Review inbox**. Scoped Operations Officers land in **My requests**. Users without approval access see no shortcut and remain denied by the API.

Start with a live **Pending approvals** item and count in the existing notification bell. Derive it from submitted revisions the current administrator can review, excluding their own requests. Refresh on bell open and after a decision. Link to Review inbox. Return the count and label without request titles, recipient details or attachment links. A revoked role or lost scope removes access on the next server check. Propose state-based alerts for this slice, with persistent read receipts and requester decision alerts deferred.

## Verification before acceptance

- PostgreSQL coverage for all three onboarding types, valid requisitions, stale and changed approvals, duplicate and concurrent application, audit rollback, independent review, and role or property-scope changes.
- Regressions proving existing Slice 3 history stays readable and requisitions leave payment and ledger records intact.
- Desktop and mobile UAT for dashboard shortcut visibility, bell counts and inbox links as administrator, officer and unauthorised user. A decision should remove the request from the pending count.
- Keep Auth and existing role assignments unchanged. Maintain the five M006 restrictions and leave PR #38 separately gated.

Review decisions requested: confirm explicit administrator application after onboarding approval, requisitions ending at the approved record, and a live pending-review count for the first notification release.
