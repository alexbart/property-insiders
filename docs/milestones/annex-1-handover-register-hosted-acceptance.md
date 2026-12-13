# Annex 1 handover register — hosted UAT acceptance

Accepted on 13 December 2026. [PR #141](https://github.com/alexbart/property-insiders/pull/141) merged at `ce1f21c2ab59bf5ad6a51e02d072223cb8337e58`. [Post-merge CI](https://github.com/alexbart/property-insiders/actions/runs/49078776898), the [production workflow](https://github.com/alexbart/property-insiders/actions/runs/49078776812), and both Vercel deployments passed on that commit.

| Check | Result on c4ld |
| --- | --- |
| Handover register | The table displayed Lease, Property / unit, Handover date, Status and Actions. Synthetic lease `LSE-2026-0002`, Move-in v1, showed **Signed and finalised**. |
| View modal | **View** opened the details for the selected lease and version. The findings table showed seven condition checks and the optional comment. |
| References and PDF control | The modal displayed the synthetic KES 150.00 deposit and KES 50.00 goodwill as separate references. **Download signed PDF** was visible. The PDF contents were verified in the [original handover UAT](annex-1-handover-hosted-acceptance.md). |
| Close | **Close** dismissed the modal and returned to the register. |

Live deposit and water posting, cutover, M006 and the PR #38 retry remain gated. The one-off listing fee stays last.
