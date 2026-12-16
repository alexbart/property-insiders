# PR #160 hosted UAT acceptance

Accepted by the owner in hosted UAT on `property-insiders-c4ld` using synthetic records. The deployed merge commit was `87e223fb3c085736806b574915b6c681c4a184ea`. See [PR #160](https://github.com/alexbart/property-insiders/pull/160).

## Database and storefront

- Applied only `20261216180000_add_unit_parking_and_compound`, `20261216181000_add_property_listing_kind` and `20261216181100_allow_property_listing_source`. Verified each completed row and checksum in the hosted UAT Prisma migration ledger.
- Verified the About Us hero and the public Property category. Published the tagged synthetic Property listing and opened it from the public catalogue. Withdrew it after the check and verified that its public detail was unavailable.
- Saved Parking and Own compound on synthetic unit `UAT-PR160-01` under `PROP-2026-0007`. Both controls remained checked when the unit was reopened.

## Maintenance

- Submitted `UAT-PR160-CONTACT` through the tenant view on synthetic lease `LSE-2026-0004`. Contractor contact was hidden before approval. After admin approval and dispatch, the requesting tenant saw the assigned synthetic organisation and its telephone link during the engagement window. The test placed no call.
- Verified that the Finance Officer could read the property, unit, current status and status history. The description, tenant messages, internal reasons and contractor phone link were hidden. The detail exposed no edit or approval controls. This hosted check used the Finance Officer role.

## Landlord water estimates

- Recorded a temporary 1% ownership share for the landlord-only UAT account on `PROP-2026-0001` from 14 to 18 December 2026. The previous end-dated share was preserved.
- Assigned synthetic meter `UAT-PR160-WATER` to `M010S1-UAT-01` with a 100 m³ opening reading on 14 December. An independent reviewer approved the 108 m³ reading dated 16 December. The staff preview showed 8 m³ and KES 560.00.
- Verified that the landlord view showed the approved 108 m³ reading and a read-only KES 560.00 estimate for the owned property. A direct visit to the unowned `PROP-2026-0007` meter register returned **Property not found** and showed no meter data. The earlier expired ownership period on `PROP-2026-0001` denied access before the new share was saved.

## In-app notification follow-up

PR #160 did not connect maintenance approval or contractor dispatch, or water-reading review or approval, to the in-app notification bell. Hosted UAT verified the workflow pages and role boundaries. Bell alerts for these events remain a separate follow-up.

Water and deposit posting, live cutover, M006 and the historical PR #38 retry remain gated.
