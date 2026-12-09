# M009 milestone closure

**Status: Complete for the approved implementation and hosted UAT scope.** Closure recorded on 9 December 2026.

| Slice | Accepted scope |
| --- | --- |
| 1 | Operations Officer role and reviewed legacy role transition |
| 2 | Location and property scoping, including temporary exceptions |
| 3 | Approval workflow, attachments, review inbox and audit trail |
| 4 | Onboarding approvals, requisitions, dashboard shortcut and alerts |
| 5 | Reusable selectors and relationship validation |
| 6 | [Versioned tenant and landlord agreement acknowledgements](009-s6-hosted-uat-acceptance.md) |

## Hosted UAT officer verification

The read-only hosted inventory found two accounts holding only legacy system roles. After owner approval, an administrator replaced each role through User Management. Each replacement produced one `USER_ROLES_UPDATED` audit event with the exact previous and new roles.

| Before | Verified after |
| --- | --- |
| Active, `FINANCE_OFFICER` | Active, `OPERATIONS_OFFICER` only |
| Pending, `AGENT` | Pending, `OPERATIONS_OFFICER` only |

The Active officer signed in on c4ld. Assigned properties was empty, a direct URL to an unassigned synthetic property was denied, and Approvals showed only My requests. Searching for an unassigned property offered no selectable result, and Create draft remained disabled. Both accounts had zero property scope grants.

[PR #85](https://github.com/alexbart/property-insiders/pull/85) merged at `62a1beb392a066e0561450a778025ec8e4fc0dc7`. Post-merge CI, the deployment workflow and both Vercel deployments passed on that SHA. Only `20261210100000_backfill_operations_officer_catalogue` was then applied to hosted UAT. The completed Prisma ledger entry and all five catalogue links were verified.

- `auth:login`
- `auth:logout`
- `auth:me`
- `officer-property:read`
- `officer-approval:request`

The catalogue backfill preserved both account statuses and sole role assignments. M006 remains gated, and the PR #38 retry remains separately gated.
