# PR #162 hosted UAT acceptance

The owner accepted all four notification bell checks on hosted UAT at `property-insiders-c4ld`. The deployed merge commit was `8223f2c91def3ce8fe31bce6c2209088b6b10d37`. See [PR #162](https://github.com/alexbart/property-insiders/pull/162).

| Bell alert | Hosted result |
| --- | --- |
| Maintenance request approved | The original UAT tenant opened the alert and landed on `UAT-PR160-CONTACT`. The request timeline showed the approval. |
| Maintenance contractor dispatched | During the fresh `UAT-PR162-DISPATCH` engagement, the original tenant opened the alert and landed on `UAT-PR160-CONTACT`. The detail showed UAT-PR160 Synthetic Plumbing and its synthetic call link. |
| Water reading awaiting review | The independent UAT reviewer opened the alert and the browser focused the pending 56 m³ reading for `UAT-PR162-WATER`, unit `UAT-PR160-01` on `PROP-2026-0007`. |
| Water reading approved | The original submitter opened the alert and the browser focused the approved 108 m³ reading for `UAT-PR160-WATER` on `PROP-2026-0001`. |

## Alert clearance

- The previous synthetic dispatch alert was absent after its engagement expired at 21:43 EAT on 16 December 2026. That engagement was recorded as interrupted before the fresh dispatch. The fresh engagement was dispatched for 22:03–23:33 EAT on the same day, and its alert was verified during that window.
- After the independent reviewer approved the tagged 56 m³ reading, the reviewer reopened the bell and verified that the exact reading alert had cleared. An unrelated pending alert remained visible.

The tests used synthetic records. No contractor call or water charge was made. All existing release and posting gates remain in place, including live cutover, M006 and the historical PR #38 retry.
