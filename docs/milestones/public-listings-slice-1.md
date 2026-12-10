# Public listings — Slice 1

Customers can browse rentals and land at `/browse` and open shareable listing pages without signing in. The catalogue supports listing type, approximate area and price filters.

Administrators open **Property Listings**, select the rental unit or land parcel, and save public copy, price and optional photos as a draft. The review list displays the draft text and approved photo count before publishing. Use the property gallery to inspect photos before selection. Publish only material intended for anonymous visitors. Withdraw a listing to remove it immediately from catalogue results and close its direct listing and photo URLs. An unavailable source disappears from public results even while its staff publication record is retained.

For this slice, draft creation, publication and withdrawal all require an active administrator with system administration permission. The publish transaction checks that the selected source is active and eligible, including the absence of active or scheduled leases for rental units. The database permits at most one published listing per source. The public query also checks current availability and property/unit attribution. Price is the amount advertised in the listing.

The additive migration must be applied to the target environment before rollout. The public catalogue serves a dedicated projection and exposes only explicitly selected photo files through listing-scoped URLs as metadata-free WebP derivatives. Existing property photo administration retains its authentication checks.

Enquiry submission, the staff inbox and customer contact handling are reserved for Slice 2. M006 and the historical PR #38 retry remain gated.
