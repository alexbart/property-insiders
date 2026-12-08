# M009 Slice 5 — Reusable entity selectors and relationship validation

**Status: Architecture approved. Implementation under review.**

## Initial workflows

| Workflow | Selector and server behavior |
| --- | --- |
| Vendor approvals and work orders | Select a property by name or reference. Offer vendors and approvals eligible for the selected property, category and work order. Recheck the exact vendor approval, property and category before engagement. |
| Lease creation and editing | Select an eligible tenant, property, optional building and unit. Clear dependent selections when a parent changes. Keep the existing locked unit and tenant eligibility checks. Derive the property and building from the selected unit server-side. Renewal keeps the existing lease relationships. |
| M009 approvals and requisitions | Reuse the property picker in the draft form. Eligible administrators and scoped Operations Officers use their existing access paths. Submit and apply continue to recheck the property and actor. |
| Payment allocation | Search by full tenant name or reference. Show name and reference together to distinguish similar names. After selection, use the existing eligible-charge route for the payment and tenant. Clear selected charges and any preview when the tenant changes. Confirm against the existing ledger rules. |

Start with the vendor, lease and approval forms, then introduce the same selector in payment allocation within this slice after focused regression coverage. Keep other screens on their current selectors until a later review.

## Reusable picker and read contracts

Use a labelled search field paired with a keyboard-accessible native select. Show loading, no matches and retry feedback for explicit server searches. The vendor engagement picker filters its loaded eligible pages and retains the existing pagination control. Show human-readable labels and stable references. Forms submit the selected ID. Search input only filters the list. In edit mode, resolve the existing selection through the same authorised read path and show it even when it falls outside the first results page. Preserve historical labels for read-only views. If an existing choice becomes ineligible, show the reason and require reselection when the workflow allows a change.

Use typed adapters for existing property, unit, tenant and vendor search routes. Add a narrowly scoped lookup only where existing list endpoints cannot express the required eligibility. Match case-insensitively by reference and name, including full names across tenant name fields. Return minimal fields with bounded page size, deterministic sorting and an opaque or existing validated cursor. Apply permissions and filters before search, counts or pagination. Reject responses from older searches when the query or parent changes. Keep cached results scoped to the session, selector and parent context.

## Relationship validation and concurrency

Reuse existing workflow services as the authority at submission and confirmation. For required parent–child relationships, derive the parent from the selected record when possible. When the existing API accepts both IDs, verify their relationship server-side and keep previously supported request shapes. Validate current eligibility in the transaction that performs the write, using existing row locks where the relationship or state can change concurrently. Reuse the payment allocation preview and transaction-level confirmation checks.

Return a generic unavailable response for unknown and inaccessible records. For an accessible but incompatible or stale selection, return a field-specific validation or conflict response so the user can select again. Keep dependency and eligibility rules specific to each workflow. The shared picker should handle search and selection, while each server endpoint enforces its own authorization.

## Verification and review decisions

Test exact references, full-name matches, similar names, paging, accessible keyboard and mobile interaction, stale search responses, parent changes and existing record editing. PostgreSQL tests should cover forged IDs, cross-property and cross-role isolation, mismatched relationships, revoked scope, concurrent eligibility changes, and failed payments or work-order actions leaving financial and operational records intact. Preserve existing leases, vendor engagements, audit records and API callers.

Proposed implementation uses existing read routes and write-side validators wherever possible. This design assumes no migration. Review any index or integrity constraint separately if query profiling or a data audit establishes a need.

Approval requested for the initial workflow order and the inclusion of payment allocation in Slice 5. The architecture leaves Auth, role assignments and the five M006 restrictions in place. PR #38 remains separately gated.
