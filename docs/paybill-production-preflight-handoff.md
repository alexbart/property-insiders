# Production C2B preflight handoff

## Current decision

Resume with the read-only production Paybill preflight. The rollout design is approved. Registration, URL changes or deletion, live transactions, production activation, database migrations, and changes to existing release gates require separate authorisation. Keep live Vercel and the organisation's Daraja app untouched during preflight.

## Verified baseline

- PR #169 recorded a real personal Daraja **sandbox** receipt, ULH030GVQW, for KES 17.00. App dashboard shortcode 174379 was rejected by C2B. The selected app's C2B simulator used sandbox shortcode 600987.
- PR #170 added matching by exact lease or unit reference, including the property-name and numbered-unit format. Payer phone and name are comparison signals. Synthetic staging receipt UAT1700ED3616F matched lease L170-C46CFE7B. Duplicate callbacks produced one receipt.
- PR #172 added verified receipt linking and pending capture. VPS staging is on merge 94a02d3d8ae917c368b85837fef6b02c462f1d9e with existing storefront styling. The synthetic PAY-2026-000001 was independently confirmed, has one matching PAYMENT_CONFIRMED audit event, and has zero allocations. PR #173 documented the accepted result. Main at verification was 48545bf007040dbc0f2edbb3801ccbe4477b99cb, with post-merge CI, production workflow and both Vercel deployments green.
- Current sandbox intake and capture are separate from the future production rollout. The rehearsal flags and sandbox credentials are never used for production. See [the staging runbook](daraja-sandbox.md).

## Read-only check on 17 December 2026

The signed-in Daraja dashboard displayed the staging sandbox app and no apps in the Production Apps filter. That does not establish whether the organisation has an existing production app or registration. Daraja **Self Service → URL Management → View URLs** requires the organisation shortcode, the M-Pesa Business Admin or Manager username, and OTP. Existing production confirmation and validation URLs are unverified. Statement view and download permissions are also unverified. Safaricom's published Business Portal did not show a usable sign-in screen in the prior in-app check. The user will have access to the production account details at the office.

## Resume on another machine

1. Open the organisation's [Daraja portal](https://developer.safaricom.co.ke/). Have the authorised operator enter the organisation shortcode, Business Admin or Manager username, and OTP in **View URLs**. Verify the production app and C2B product scope, current confirmation and validation endpoints, whether validation is active, and the system currently consuming callbacks. Record full endpoints only in the organisation's restricted register, since paths may contain secrets. Keep GitHub to redacted findings.
2. Have an authorised Finance user open the organisation's statement view in the [M-Pesa Business Portal](https://org.ke.m-pesa.com/). Verify the correct shortcode and the ability to view and export a recent period. Record the verified permission and date range without committing statement data. [Safaricom Paybill statement guide](https://www.safaricom.co.ke/images/Downloads/M-PESA-C2B-and-Paybill-Portal-Guide.pdf)
3. Report findings and any integration dependency before requesting registration approval. Capture the provider-approved restore procedure and name the Paybill owner, reconciliation owner and cutover owner. Stop at the read-only checkpoint.

## Rollout after separate approval

Start with production receipt intake only. Use a dedicated production HTTPS endpoint, durable writes before acknowledgement, duplicate checks by transaction identity, and a conflict queue. Verify the provider-approved validation or fallback behaviour before registering. Check whether an existing callback consumer needs a preserved feed. Reconcile daily against the M-Pesa statement by transaction code, Paybill, amount, timestamp and account reference. An exact unit or lease reference may suggest the tenancy. Payer phone and name support Finance review. Linking verified evidence, independent payment confirmation and rent allocation remain separate steps.

If intake or reconciliation fails, pause evidence-to-payment actions, retain receipt and audit history, and use the statement for manual reconciliation. If restoration is needed, follow the approved Safaricom procedure and verify callback delivery to the restored endpoint before resuming. Reconcile the gap and seek Finance and cutover-owner approval before resumption. [Safaricom C2B documentation](https://developer.safaricom.co.ke/apis/CustomerToBusiness)
