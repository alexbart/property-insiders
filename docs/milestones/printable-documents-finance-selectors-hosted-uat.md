# Printable documents and finance selectors hosted UAT acceptance

The owner accepted the hosted UAT results on 13 December 2026. Testing used tagged synthetic records on c4ld at PR #147 merge commit `9157b277f1f29dc14b22f11ffdbfa1a2ac87ae60`. The merge combined the printable documents and EAT changes with the finance selectors and restored the missing receipt formatter import and M-Pesa test fixture. [PR #145](https://github.com/alexbart/property-insiders/pull/145) · [PR #146](https://github.com/alexbart/property-insiders/pull/146) · [PR #147](https://github.com/alexbart/property-insiders/pull/147) · [c4ld deployment](https://vercel.com/alexbart695gmailcoms-projects/property-insiders-c4ld/EeGEHWdqciSFK5t6X7VTHuhKqxaL)

## Verified checks

| Check | Hosted result |
| --- | --- |
| Damage report PDF | Downloaded and rendered the one-page A4 export for `LSE-2026-0003-DMG-001`. It included the tagged description from `UAT-HOSTED-DAMAGE-116`, the embedded synthetic evidence photo and an EAT recorded timestamp. |
| Tenant notice PDF | Downloaded and rendered the one-page A4 export for the accepted `UAT-NOTICE-120` notice on `LSE-2026-0003`. It showed the requested move-out date, review message and EAT submission and decision timestamps. |
| Payment receipt PDF | Issued and downloaded the one-page A4 receipt `RCT-2026-000001` for the existing simulated payment `PAY-2026-000003`. The receipt showed KES 100 received, KES 40 allocated to rent and KES 60 unallocated. Its timestamps used EAT. Audit Logs showed the evidence review and `RECEIPT_ISSUED` events. |
| EAT labels | Verified the dashboard, Audit Logs, damage report, tenant notices and payment screens. Also verified EAT timestamps in all three PDFs. |
| Payment capture and allocation dropdowns | Tenants preloaded with names and references. Selecting the synthetic tenant loaded its scoped leases. Switching tenants cleared the selected lease and removed `LSE-2026-0004` from the available options. Full-name allocation search returned the expected eligible synthetic rent charge. |
| Receipt and financial correction dropdowns | Selecting the payment and tenant loaded the matching verified review `UAT-PDF-147-RECEIPT`. Changing the correction action from allocation reversal to payment reversal cleared the old target and loaded payment choices. |

The test created one tagged evidence review and one receipt for an existing simulated payment. The PDF checks covered download and rendered layout. Physical printing was outside the test scope.

## Open follow-up

The UAT receipt PDF uses company branding and has no visible UAT or simulated watermark. The PDF alone does not identify the transaction as synthetic. A visible UAT-only marker is an outstanding follow-up.

Live deposit and water posting, live cutover, M006 and the separate PR #38 deployment retry remain gated. The one-off landlord listing fee stays last.

## Receipt watermark follow-up accepted

On 13 December 2026, the owner accepted the c4ld watermark check for PR #149. The test used merge commit `050996dfce15d0956f12eb6dccfb9e55b632e149`. The existing synthetic receipt `RCT-2026-000001` was downloaded again and rendered as a single A4 page. The red **UAT - SIMULATED RECEIPT** watermark was clearly visible above the receipt header. The download used the existing receipt record. [PR #149](https://github.com/alexbart/property-insiders/pull/149) · [c4ld deployment](https://vercel.com/alexbart695gmailcoms-projects/property-insiders-c4ld/3QnQuxzaqzxQp5zQmUoJizqD3D5y)

The production-mode negative check passed in local integration testing. The hosted check covered c4ld UAT. Live deposit and water posting, live cutover, M006 and the separate PR #38 retry remain gated. The one-off landlord listing fee stays last.
