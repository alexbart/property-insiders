# Tenant utility details hosted UAT acceptance

The owner accepted the hosted c4ld UAT for [PR #112](https://github.com/alexbart/property-insiders/pull/112). The tested merge commit was `b4be9306f2756ab7057498038c333ab2a19b3e82`.

## Migration verification

A read-only check of Prisma migration history in `propertyinsiders-uat` confirmed that all three migrations had finished and had no rollback recorded.

| Migration | Result |
| --- | --- |
| `20261211120000_add_water_meter_readings` | Applied |
| `20261211140000_add_water_reading_review` | Applied |
| `20261211160000_add_unit_power_meter` | Applied |

## Hosted browser results

| Check | Observed result |
| --- | --- |
| Administrator power meter details | Saved the existing synthetic power meter reference `000112-TEN-PM` on unit `M009S6-UAT-01`. Unit Details displayed the value with its leading zeros intact. |
| Tenant utility summary | The tagged tenant's dashboard displayed power meter `000112-TEN-PM` and water meter `UAT112-TEN-WM` for lease `LSE-2026-0002`. The summary was labeled **Reference only**. |
| Staff route isolation | The tenant received **Access Denied** on the staff Unit Details route and could view the utility summary on their own dashboard. |

This acceptance covers the tested hosted UAT workflows. M006 and the PR #38 deployment retry remain gated.
