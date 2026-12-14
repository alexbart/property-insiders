# Landlord creation with blank registration and email

The project owner accepted the hosted UAT retest on 14 December 2026. The retest ran on c4ld UAT after [PR #156](https://github.com/alexbart/property-insiders/pull/156) merged at `decaa3c9c4ac9e3ab7ad8675521f67e9d835b7aa`. [c4ld deployment](https://vercel.com/alexbart695gmailcoms-projects/property-insiders-c4ld/ECsqNdNG6UmUDGWHZNH2zfeXwAjv)

| Synthetic landlord | Observed result |
| --- | --- |
| `UAT-156-BLANK-A` | Saved through Add Landlord as an individual with a unique synthetic identification and blank registration number and email. The detail page opened. |
| `UAT-156-BLANK-B` | Saved with a different synthetic identification and the same blank optional fields. The detail page opened. |

Searching for `UAT-156-BLANK` in the landlord register returned both records as separate active individual landlords. This closes the hosted retest for the second-save failure, which the c4ld runtime logs traced to the unique email field.

Posting and all other release gates remain in place. The one-off landlord listing fee stays last.
