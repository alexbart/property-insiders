# Water meter readings in UAT

Enable the backend route with `WATER_METER_UAT_ENABLED=true` on the UAT deployment after applying `20261211120000_add_water_meter_readings`. The hosted UAT banner setting exposes the links from unit details and an operations officer's assigned property.

- An administrator assigns a meter to a unit with its serial, date, and opening display. Retire it with the final display and reason before assigning a replacement. One active meter is allowed per unit.
- Administrators and scoped operations officers enter one cumulative reading per calendar month per meter. Dates follow Nairobi. The opening, prior, next, and closing readings bound accepted values.
- Propose a correction with a reason. A different administrator reviews it. The original reading, proposal, decision, dates, and actors stay in history. Assignments, retirements, captures and correction actions also appear in the audit log.
- Billing preview shows measured intervals and usage only. A missing previous month or pending correction blocks affected intervals. This slice creates no financial records. Tariffs, vacant-period usage, lease handovers, and shared-meter allocation remain out of scope.

For UAT, capture consecutive readings of 128.000 and 134.500 m³ after an opening of 120.000 m³. Approve a correction of the first reading to 126.000 m³ and verify that the two usage intervals change to 6.000 and 8.500 m³. Check the original reading, audit events, reviewer separation, and a skipped month, then verify a scoped officer cannot open an unassigned property.
