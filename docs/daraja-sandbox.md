# Daraja C2B on VPS staging

The Daraja sandbox inbox under **Finance → M-Pesa payments → Daraja sandbox** contains confirmation callbacks and supporting SMS evidence for test transactions. Administrators with payment read permission can review receipts. Attaching an SMS also requires payment capture permission. An exact Paybill account reference can suggest a lease for review. Sandbox evidence is stored separately from payments and rent allocations.

## Deploy and configure

1. Apply the Daraja evidence migration to the existing **VPS staging** database and generate Prisma Client before building the API.
2. Create a sandbox app with **Customer to Business (C2B)** access in the [Safaricom Daraja portal](https://developer.safaricom.co.ke/apis/CustomerToBusiness). Use the shortcode and simulator MSISDN assigned to that app.
3. Set these values in the staging backend environment. Keep the consumer credentials and callback token server-side.

   ```dotenv
   CORS_ORIGIN=https://staging.property-insiders.co.ke
   DARAJA_SANDBOX_ENABLED=true
   DARAJA_SANDBOX_SHORTCODE=
   DARAJA_SANDBOX_CALLBACK_TOKEN=
   DARAJA_SANDBOX_CONSUMER_KEY=
   DARAJA_SANDBOX_CONSUMER_SECRET=
   DARAJA_SANDBOX_TEST_MSISDN=
   ```

   Generate a callback token with `openssl rand -hex 32`. The sandbox routes are disabled on Vercel. A production-mode API process exposes them only with the staging CORS origin.

4. Preserve the existing staging Auth/build settings and add `VITE_DARAJA_SANDBOX_ENABLED=true` to the frontend build. Publish the frontend and restart the staging API.
5. Ensure Caddy and any upstream access logger omit or redact `/v1/api/webhooks/c2b/` URLs. The route path contains the callback token. The application returns generic callback errors and omits the URL and body from its callback logs. Rotate the token and re-register the callback URLs together if a token is disclosed.

## Verify the Property Insiders callback URLs

| Staging callback | HTTPS URL template |
| --- | --- |
| Validation | `https://staging.property-insiders.co.ke/v1/api/webhooks/c2b/<callback-token>/validation` |
| Confirmation | `https://staging.property-insiders.co.ke/v1/api/webhooks/c2b/<callback-token>/confirmation` |

From the backend directory on VPS staging, with the staging API's callback and database configuration loaded, run:

```bash
node scripts/daraja-sandbox-smoke.mjs --direct
```

Direct mode posts only to Property Insiders staging. It checks that validation rejects an unconfigured shortcode, accepts the configured sandbox shortcode, and creates no receipt. It sends two concurrent confirmations for the same synthetic KES 17.00 transaction and checks for one matching sandbox receipt and zero payment captures. `PROPERTY INSIDERS C2B STAGING VERIFIED` prints the synthetic transaction code so it can be located in the sandbox inbox. The synthetic receipt remains there with a `PI-C2B-SMOKE-` account reference. Direct mode requires the built backend and uses no Daraja credentials, URL registration, or simulator calls.

Keep the production shortcode `4077521` and its existing Nyota Rent registration out of this rehearsal. The smoke script rejects that shortcode in both modes.

## Verify a Safaricom delivery

From the deployed repository, using the staging service account and its Node installation, run:

```bash
pnpm --filter backend daraja:sandbox:smoke
```

The script checks the deployed validation URL, registers the C2B v2 test URLs, requests a sandbox Paybill payment of KES 17, and waits for the confirmation in the staging database. It uses an isolated account reference for the run and prints the receipt code when the callback is stored. Registration updates the sandbox app's current URLs. Use a dedicated sandbox shortcode for this verification.

In the sandbox inbox, open the printed transaction code. Check the amount and account reference. To exercise supporting evidence when the simulator supplies no SMS, use an explicitly synthetic message beginning with the printed transaction code, such as `<CODE> Confirmed. Ksh17.00 received in the Daraja sandbox.` The first KES amount in the text must match the callback. Reattaching the same message keeps one evidence entry. A conflicting callback keeps the first receipt and flags it for review.

The automated suite submits documented C2B callback payloads and checks durable acknowledgement, duplicate delivery, conflicting callbacks, access control, and SMS matching. **DARAJA SANDBOX CALLBACK RECEIVED** confirms a real simulator delivery to staging.

## Accepted VPS staging UAT

On 17 December 2026, Safaricom's C2B simulator for the personal sandbox app used shortcode `600987`. The staging Daraja sandbox inbox displayed **Callback received** with receipt `ULH030GVQW`, account reference `PIE5B1B3FE36412D89` and amount **KES 17.00**. The smoke check found exactly one matching sandbox receipt. The previous staging service settings were restored after the run.

Daraja returned HTTP 200 with registration success code `00000000`. The smoke script accepts this zero-padded success code as well as `0` and still rejects unsuccessful HTTP responses and missing or nonzero codes. No organisation app, live payments or release gates were changed.

## Sandbox receipt matching

The sandbox inbox uses the exact lease reference, unit reference, or property name followed by the numbered unit suffix. Case and whitespace are ignored. The suggestion must identify one activated lease covering the Nairobi transaction date. Phone and name are compared only against that tenant and are shown as match signals without exposing payer values in the inbox. Masked phone numbers are unavailable for comparison. Existing captures with the same M-Pesa code are flagged for review. Conflicting callbacks retain the first receipt and suppress lease suggestions. Captures, confirmation and allocations remain separate from this inbox.

The staged browser showed synthetic receipt `UAT170C46CFE7B` for KES 17.00, suggested lease `L170-C46CFE7B`, and both payer comparisons matched. The staging database held one receipt after two concurrent deliveries, and its payment count was unchanged. Four API tests passed on a separate disposable PostgreSQL database on the staging VPS.

## PR #170 staging UAT acceptance

On 17 December 2026, VPS staging was rebuilt from merge commit `29699d7655a986e3b968a1b76a846d73e61cda02` with the existing staging storefront styling. Readiness returned HTTP 200. The sandbox payer-matching migration was already applied.

Two identical synthetic callbacks using account reference `UAT-PR170 CBD C46CFE7B/1` produced exactly one sandbox receipt, `UAT1700ED3616F`, for **KES 17.00**. The staging inbox suggested lease `L170-C46CFE7B` and showed **Matches tenant** for both the payer phone and name. The inbox found no existing payment capture for the transaction code, and the staging payment count was unchanged.

The organisation's Daraja app, live payments and all release gates remained unchanged.

## Verified receipt capture rehearsal

After applying the receipt linkage migration, enable `DARAJA_SANDBOX_CAPTURE_ENABLED=true` only on the VPS rehearsal service. The feature also requires the sandbox flag and the exact staging origin, and is disabled on Vercel. Use tagged synthetic evidence and captures.

On a receipt, enter the sandbox statement reference and attest that the code, amount, timestamp, shortcode and account reference were verified. The app links an exact existing capture or creates a pending capture under the existing M-Pesa transaction lock. A unique eligible lease is carried forward as a suggestion. A mismatch or conflicting callback holds the case for review. Open the linked capture for independent confirmation. Both the capture author and evidence verifier are excluded from confirming the linked payment. An evidence conflict blocks pending confirmation, and confirmation creates no rent allocation.

## PR #172 staging UAT acceptance

VPS staging was rebuilt from merge commit `94a02d3d8ae917c368b85837fef6b02c462f1d9e` and readiness returned HTTP 200. The sandbox receipt linkage migration was already applied.

Synthetic receipt `UAT1700ED3616F` for **KES 17.00** was linked to payment `PAY-2026-000001` with statement evidence reference `SYNTHETIC-STAGING-PR172`. A post-deploy, read-only database check verified that the payment was **Confirmed** by an administrator other than both the capture author and the receipt verifier. Exactly one `PAYMENT_CONFIRMED` audit event matched that payment and confirmer. The payment had **zero rent allocations**.

The organisation's Daraja app, live payments and all release gates remained unchanged.

## PR #176 staging UAT acceptance

On 18 December 2026, VPS staging ran the API from [PR #176](https://github.com/alexbart/property-insiders/pull/176), merge commit `486f24e1cb7eb17c716a217165caf9cabcdbb610`. The staging frontend was republished with `VITE_DARAJA_SANDBOX_ENABLED=true`.

The direct HTTPS smoke test accepted validation for sandbox shortcode `600984` and rejected an unconfigured shortcode. Two identical synthetic confirmations produced one sandbox receipt and zero payment captures. The staging Daraja inbox showed **Callback received** for `UATB588B987D3DB20E2`, reference `PI-C2B-SMOKE-B588B987D3DB20E2`, amount **KES 17.00**, at **11:32 EAT**. It showed no matching lease and no existing payment capture.

## Production cutover status for Paybill 4077521

Production Daraja OAuth succeeded with HTTP 200. A read-only Daraja lookup showed `nyotarent.com` as the host for both production callback URLs. Nyota Rent remains live for Confirmation and Validation.

Property Insiders sent Safaricom API Support a planning inquiry and is awaiting a reply. It asked whether both URLs can switch together, whether payments and confirmation delivery continue during the change, whether external validation is enabled and how it behaves during an outage, and how quickly both existing URLs can be restored.

Keep the existing registration in place until Safaricom confirms the switch, payment continuity and rollback procedure. Before scheduling the cutover, verify the Property Insiders production receiver and agree on a low-volume window with Safaricom, Nyota Rent and finance. Reconcile the M-PESA statement against both systems around the switch by transaction code.
