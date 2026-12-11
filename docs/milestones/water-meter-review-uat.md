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
- Confirm the preview never posts charges. The check remains open until run on a configured hosted UAT deployment.

Power meter details and the tenant utility summary remain follow-up work. The KES 200 monthly garbage fee needs a separate decision and billing workflow. Damages are a later discussion.
