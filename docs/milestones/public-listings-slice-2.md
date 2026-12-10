# Public listings — Slice 2 implementation

On a public listing detail page, choose **Enquire about this listing**. Select phone callback or email and provide the relevant contact detail. Browsing remains anonymous. The receipt provides a reference for correspondence. The public UI sends no confirmation email.

Staff use **Listing Enquiries**. Admins can triage any enquiry and assign it to an eligible manager. An admin grants `LISTING_ENQUIRY` on an existing property-management assignment through **Operations Assignments**. Existing assignments receive no new capability automatically. Managers see only enquiries tied to their own eligible assignment. The inbox shows a summary. Open the detail to see the requested contact method and contact details.

For a callback, call using the agency's business line and record the result. For email, send from the monitored agency mailbox and record the outcome in the inbox. An email record is a staff assertion. The app does not send mail or check delivery. Follow-ups use Nairobi time. History records staff actions, and general audit records omit customer contact details and notes.

Migration `20261210170000_add_listing_enquiries` adds the tables and assignment capability. Apply it only after hosted rollout approval. Confirm staff queue ownership, the agency mailbox and privacy procedures before accepting real enquiries. Use synthetic contact details for hosted UAT.

M006 and PR #38 remain gated.
