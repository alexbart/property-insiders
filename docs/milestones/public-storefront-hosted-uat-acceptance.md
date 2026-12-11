# Hosted storefront UAT acceptance

The owner accepted the c4ld hosted storefront UAT on 11 December 2026. The test used the synthetic parcel `PROP-2026-0005` after c4ld's server-only Cloudinary credential was updated and the app redeployed.

| Check | Observed result |
| --- | --- |
| Property photo upload | The synthetic PNG uploaded and rendered in the parcel gallery as the primary photo. |
| Explicit public selection | The photo started unchecked. Staff selected it before publishing the tagged draft. |
| Public cover | The approved image rendered at 480 × 270 on the public catalogue card. |
| Public gallery | The listing detail gallery rendered the same image through its listing-specific photo endpoint. |
| Cleanup | The tagged listing `UAT-107-PHOTO-20261211 Synthetic Land` (`f068a8e6-fb54-483c-acc0-691f629bfd08`) showed Withdrawn after verification. The photo remains attached to the synthetic parcel. |

This acceptance covers the public storefront. M006 and the PR #38 deployment retry remain gated.

## UAT follow-up — water meter readings

Meter assignment, manual monthly readings, and independent correction approval passed on the PR #109 c4ld preview on 11 December 2026. Billing remains preview-only while tariffs, vacant usage, and handover readings are pending. [Water-meter hosted UAT evidence](water-meter-uat.md).
