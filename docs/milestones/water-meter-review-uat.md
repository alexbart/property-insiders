# Water-meter review, handovers, and tariff preview

This slice extends the [unit-owned meter workflow](water-meter-uat.md). The meter stays with its unit. Move-in and move-out readings identify the relevant lease without transferring the meter to the tenant.

## UAT configuration

Apply `20261211140000_add_water_reading_review` to the dedicated UAT database after the first water-meter migration. Enable `WATER_METER_UAT_ENABLED` and `WATER_METER_REVIEW_UAT_ENABLED` on the UAT API, and `VITE_HOSTED_UAT` and `VITE_WATER_METER_REVIEW_UAT` on the matching frontend. Set all four flags to `true` for that environment. Existing meter assignments and legacy readings remain available.

## Workflow

1. In **Maintenance → Water meters**, select a property and unit. Admins can assign or retire the unit's meter. Caretakers and property managers see properties with a current operations assignment that grants read access.
2. Submit a monthly, move-in, or move-out reading with a photo of the display. For handovers, choose the lease and use its recorded boundary date. A move-in uses the recorded move-in date or the lease start. A move-out uses the recorded actual end date or the lease end. Matching same-day readings can share a display value. The register keeps the photo private to the submitter and authorized reviewers.
3. A different admin or assigned property manager opens the photo and records approval or rejection with a reason. Approval adds the reading to the unit's register. The submission, actors, timestamps, reasons, and audit event remain available. Pending and rejected submissions do not become accepted readings.
4. To change the preview rate, open the unit's **Water tariffs** section. Enter the new KES per m³ rate, future Nairobi effective date, and reason. A new version preserves earlier rates. The fallback is **KES 70.00/m³**. An interval with a rate change inside it needs a reading at the boundary before it can show an estimate.
5. Check the **Billing preview**. Occupied intervals, vacant intervals, and intervals needing handover review appear separately. Vacant estimates are shown apart from tenant estimates. The preview holds a charge estimate if a handover is missing, readings are nonconsecutive, or a boundary correction is pending. No invoice, charge, or allocation is created.

## Hosted acceptance checks

- Use a caretaker and assigned property manager with separate accounts. Submit a readable meter photo and confirm the caretaker cannot approve it. Verify the reviewer can open the photo and approve the reading, and an out-of-scope account cannot open the record or photo.
- Capture move-in and move-out for a synthetic lease, with monthly readings on either side. Verify the original display values and approval events. Check that a 5 m³ occupied interval estimates KES 350.00 at the default and a 5 m³ vacant interval appears in its own section.
- Add a future rate as admin. Verify its audit event and that prior estimates retain their prior rate. Check that a missing handover or a reading interval spanning a rate change cannot produce a charge estimate.
- Confirm the preview never posts charges. Record the deployment and test evidence for each hosted run.

## Hosted handover UAT result — 11 December 2026

**Result — Pass for the caretaker-to-admin handover workflow.** Tested on the [exact rebuilt PR #111 c4ld preview](https://property-insiders-c4ld-ebvr48fgq-alexbart695gmailcoms-projects.vercel.app/water-meters/cmx8q7nrh0002cxbfrl77mu5y?unit=31181187-0016-409b-a8f9-4d6889239d64), deployment `HyD5Jq7KP2cyNx7sUbMa79fbb6fb`, commit `5bbbb92`, against `propertyinsiders-uat`. The migration and four water-meter flags were verified for this preview. The fixture used property `PROP-2026-0001`, unit `UAT-111-HANDOVER-UNIT`, expired zero-rent lease `UAT-111-ENDED-LEASE`, and meter `UAT-WM-111-HANDOVER`.

| Hosted check | Result | Observed evidence |
| --- | --- | --- |
| Caretaker uploads | Pass | The assigned caretaker submitted both handovers with labeled synthetic photos. Both images reopened. The caretaker had no approval controls, and neither pending reading produced a usage estimate. |
| Move-in | Pass | The administrator opened the matching photo and approved **125.000 m³** on **10 October 2026**. The reading persisted after reload. |
| Move-out | Pass | The administrator opened the matching photo and approved **135.000 m³** on **15 November 2026**. The reading persisted after reload. |
| Default rate and separate usage | Pass | At **KES 70.00/m³**, the occupied interval from **10 October to 15 November** showed **10 m³ / KES 700.00**. The vacant interval from **1 to 10 October** showed **5 m³ / KES 350.00** in the separate Vacant usage section. |

[Audit Logs](https://property-insiders-c4ld-ebvr48fgq-alexbart695gmailcoms-projects.vercel.app/audit-logs) recorded these events for meter ID `af6fdff4-4272-47a4-8fc2-23a8b9125532`. All times are Nairobi time (EAT) on 11 December 2026. The submitter and reviewer were different users.

| Reading | Caretaker submission `WATER_METER_READING_SUBMITTED` | Admin approval `WATER_METER_READING_APPROVED` |
| --- | --- | --- |
| Move-in | 14:29:13 | 14:35:48 |
| Move-out | 14:33:36 | 14:36:00 |

The hosted run used an administrator as reviewer and the default tariff. The assigned property manager path, access outside the assigned property, and scheduling a future rate were covered in the [PostgreSQL integration test](https://github.com/alexbart/property-insiders/actions/runs/48762828961).

**Billing remains preview-only.** The amounts above are estimates. The handover approvals posted no charges.

Power meter details and the tenant utility summary remain follow-up work. The KES 200 monthly garbage fee needs a separate decision and billing workflow. Damages are a later discussion.

## Hosted CHEWASCO tariff preview acceptance — 12 December 2026

The owner accepted [PR #122](https://github.com/alexbart/property-insiders/pull/122) for the tested hosted UAT scope. c4ld redeployed merge commit `c37593f327b6c576250ac73455914977b2616a0e` with `WATER_METER_REVIEW_UAT_ENABLED` and `VITE_WATER_METER_REVIEW_UAT` enabled for that project’s hosted UAT domain. Vercel reported the redeploy Ready. [Verified deployment](https://vercel.com/alexbart695gmailcoms-projects/property-insiders-c4ld/HtWAg1Funu9E2GhhEgiMHq4Q15DY).

Staff selected each schedule in the CHEWASCO preview for synthetic meter `UAT-122-CHEWASCO` on vacant unit `UAT112PM01`.

| Check | Observed result |
| --- | --- |
| Residential, 30 September to 31 October 2026 | 8 m³. The first 6 m³ at KES 50 and the next 2 m³ at KES 70 gave a water estimate of **KES 440.00**. |
| Commercial, 31 October to 30 November 2026 | 94 m³. The first 50 m³ at KES 85 and the next 44 m³ at KES 105 gave a water estimate of **KES 8,870.00**. |
| Vacancy | Both cycles displayed **KES 0.00** as the tenant estimate. |

The water estimates reconciled to the sample invoice water lines. The commercial invoice’s KES 50 meter rent was separate. Water charge posting, the live cutover, M006, and the PR #38 deployment retry remain gated.
