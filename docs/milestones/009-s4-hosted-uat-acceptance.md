# M009 Slice 4 — Hosted UAT acceptance

**Status: Complete for the accepted hosted UAT scope.** The owner approved Slice 4 on 8 December 2026.

- PR #77 merged at `00e104e566b85c3d1d92272ccd2adf043a06df03`. CI, the production workflow and both Vercel deployments passed on that commit. [PR #77](https://github.com/alexbart/property-insiders/pull/77) · [CI](https://github.com/alexbart/property-insiders/actions/runs/48149384120) · [Deployment](https://github.com/alexbart/property-insiders/actions/runs/48149384349)
- Only `20261208200000_apply_approval_workflow` was applied to hosted UAT Supabase. The ledger showed it finished alongside the two earlier M009 migrations.
- On c4ld, the **Approvals** dashboard shortcut opened the Review inbox. The maker submitted **M009-S4-UAT-20261208 Vendor onboarding** and **M009-S4-UAT-20261208 Requisition**. The maker’s bell excluded their own submissions. The independent administrator’s bell linked to the inbox and showed **2 → 1 → 0** across the two decisions.
- The vendor request was approved and applied to vendor record `a78e1691-045b-4050-8581-aa7871937f5d`. Its activity showed the approval and application on revision 1.
- The reviewer confirmed the submitted requisition amount of **KES 1,250.50** and recorded approval. The app reported no payment or ledger entry created. Both requests showed **Approved** in Review history, and the bell showed **No new notifications**.

The hosted smoke test included vendor onboarding. Tenant and landlord onboarding were covered by the disposable PostgreSQL integration tests. The hosted requisition check verified the application result; ledger isolation was covered by the integration tests.

Auth, role assignments and M006 remained in place. PR #38 remained separately gated.
