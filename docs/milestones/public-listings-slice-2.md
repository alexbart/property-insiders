# Public listings — Slice 2 implementation

On a public listing detail page, choose **Enquire about this listing**. Select phone callback or email and provide the relevant contact detail. Browsing remains anonymous. The receipt provides a reference for correspondence. The public UI sends no confirmation email.

Staff use **Listing Enquiries**. Admins can triage any enquiry and assign it to an eligible manager. An admin grants `LISTING_ENQUIRY` on an existing property-management assignment through **Operations Assignments**. Existing assignments receive no new capability automatically. Managers see only enquiries tied to their own eligible assignment. The inbox shows a summary. Open the detail to see the requested contact method and contact details.

For a callback, call using the agency's business line and record the result. For email, send from the monitored agency mailbox and record the outcome in the inbox. An email record is a staff assertion. The app does not send mail or check delivery. Follow-ups use Nairobi time. History records staff actions, and general audit records omit customer contact details and notes.

Migration `20261210170000_add_listing_enquiries` adds the tables and assignment capability. Apply it only after hosted rollout approval. Confirm staff queue ownership, the agency mailbox and privacy procedures before accepting real enquiries. Use synthetic contact details for hosted UAT.

M006 and PR #38 remain gated.

## Hosted UAT acceptance

**Complete.** The owner approved Slice 2 on 10 December 2026. Hosted UAT applied only `20261210170000_add_listing_enquiries`. Prisma recorded it complete, and row-level security was enabled on both new tables.

| Scenario | Hosted c4ld result |
| --- | --- |
| Anonymous rental callback | Received a reference and persisted the enquiry. Staff recorded a simulated **No answer** outcome. |
| Anonymous land email enquiry | Received a reference and persisted the enquiry. Staff recorded a simulated **Staff reported sent** outcome. |
| Rental enquiry assignment | The original attempt exceeded Prisma's transaction timeout. After [PR #98](https://github.com/alexbart/property-insiders/pull/98) deployed, assignment succeeded on merge `8984b707cc634bc32d299a6a195c5c765504196b`. |
| Manager inbox isolation | The tagged manager could see and open the assigned rental enquiry. The land enquiry was absent and the Land filter returned no results. |
| Test cleanup | Both tagged listings were withdrawn. The temporary rental-only retest grant was revoked and verified in Operations Assignments. The earlier test grant also remained revoked. |

No calls were placed and no emails were sent. The [post-merge CI](https://github.com/alexbart/property-insiders/actions/runs/48618889307), [production workflow](https://github.com/alexbart/property-insiders/actions/runs/48618889480), and both Vercel deployments passed on the retest commit. M006 and PR #38 remain gated.
