# Staging handoff

- Staging runs PR #165 merge commit `349a91860a05171cd0e5eddfdce34aea6da8d1ae` with the frontend storefront change on this branch. The frontend build and staging readiness passed after publication. Browser verification of the new layout remains pending.
- The About Us section spans the page directly below the search headline and location. The public storefront uses blue with red accents. Photos are stored in Cloudinary. PostgreSQL stores media references, and the app serves approved listing photos through its public photo endpoint.
- Only PR #160's three migrations were applied to the rehearsal database. The public storefront categories and unit amenity controls were verified. Contractor contacts, role visibility, and landlord water estimates still need tagged fixtures and suitable staging accounts.
- NGENDA property `PROP-2026-0005` retains 21 units and 16 draft leases with landlord and tenant IDs deferred. The remaining portfolio is awaiting completion of the local Excel review copy. No further imports are approved.
- The main domain, live Vercel deployments, and all release gates remain in place.
