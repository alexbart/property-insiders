# API Documentation Guide

## Portfolio reporting

Under the configured API prefix, use `/dashboard/summary`, `/me/portfolio`,
`/me/tenancies`, and `/portfolio/{reportType}`. Report types are properties,
landlords, units, occupancy, vacancies, tenants, lease-expiries,
rental-projections, ownership-projections, and data-quality. Use
`/portfolio/options` for authorised filter options and
`/portfolio/exports/{reportType}` for CSV. Reports return the Nairobi business
date and pagination totals for the authorised, filtered dataset.

- **Operational units** exclude archived and inactive units. **Contractual
  occupancy** counts distinct operational units with an effective active lease,
  divided by operational units. A zero denominator returns null.
- **Physical occupancy** counts units marked occupied or pending vacation.
  Pending inspection means vacancy was confirmed. **Available** requires an
  available unit, active property and building (where applicable), and no
  effective lease. Reservations and unavailable operational units are separate.
- **Gross contractual rent** sums agreed monthly KES rent on current effective
  leases. Available-unit asking rent and future scheduled terms are separate.
  Scheduled terms sum the monthly figures of selected future contracts, not a
  single month of revenue. No projection represents revenue collected or money due.
- **Ownership projections** apply shares effective at the report timestamp to property contractual rent
  using PostgreSQL decimal arithmetic. Administrative reports show unallocated
  shares separately. Landlords see their own rows and the full rent of their
  authorised properties. Individual shares are rounded to the nearest cent.
- **Expiry** defaults to 30 days, supports 7, 60 and 90 days or custom dates,
  and excludes open-ended contracts. Dashboard buckets are 0–7, 8–30, 31–60
  and 61–90 inclusive days. Reports never advance the lease lifecycle.

Administrators have organisation-wide access. Landlords are restricted to
current ownership and tenants to their own linked tenancies. Property managers
have an unassigned dashboard because property assignments are not configured.
Tenant lease files and management contact details follow the existing portal
policy. Private file delivery and management contact configuration are unavailable.

Exports use the same filters and permissions, neutralise spreadsheet formulas,
and reject results above 5,000 rows. Exports and administrator data quality
reads are audited without row contents. Filter dropdowns return up to 100
authorised records per type. Reports run live database aggregation with
bounded pages. Text search scans the authorised report projection, so
large-portfolio performance should be evaluated against representative data.
No new tables, caches, indexes or migration are required.

## Lease and occupancy management

The lease API uses the configured API prefix (default `/api/v1`). Start in the
lease directory, save a draft, and invoke `POST /leases/{id}/activate` to
schedule or activate it. `GET /leases/availability` previews availability for a
unit and dates. Activation rechecks availability in its own transaction.

- Contractual dates use `YYYY-MM-DD` and Nairobi business dates. End dates are
  inclusive. A consecutive lease can start the following day. Open-ended
  periodic leases block later bookings until they have an actual end.
- Rent and deposit are independently agreed KES decimal strings. A zero deposit
  is valid and does not indicate payment. The due day is 1–31. The proposed
  short-month fallback is the last calendar day when rent generation is added.
- A draft does not reserve the unit. A future commitment reserves a vacant unit,
  while an effective lease occupies it. Expiry and termination move the unit to
  pending vacation. Confirm vacancy and inspection in order at
  `POST /units/{id}/lease-handover` with `vacated` and then `ready`.
- Renewal creates a successor draft and preserves the previous lease. A directly
  linked renewal can carry occupancy forward after contractual expiry. A
  terminated lease requires handover before another lease can activate.
- Administrators can manually run `POST /leases/process` to expire ended
  contracts and activate due leases that pass readiness checks. No scheduler is
  configured. Blocked rows remain scheduled and are reported to the caller.
- `GET /leases/legacy-occupied` reports occupied units without an active lease.
  The migration preserves their status and adds no synthetic lease history.
- Administrators manage leases. Tenant and landlord reads are scoped to their
  linked tenant record or current property ownership, respectively, and omit
  tenant contact details and internal terms. Staff property assignments are not
  configured, so property managers receive no general lease access.
- Document operations manage metadata for existing private files only. Upload,
  download and signed URLs require a configured private storage provider.
  Responses omit storage keys.

The additive lease migration requires PostgreSQL's `btree_gist` extension.
The GiST exclusion constraint protects inclusive committed date ranges even
when a write bypasses the API. The service also locks the unit row during
booking and checks physical readiness. See the Swagger reference for routes,
filters, schemas and permission requirements.

## Tenant management

The tenant API uses the configured API prefix. The application default is
`/api/v1`, and environments configured with `/api` use the same tenant routes.
See the OpenAPI reference for body fields, pagination, sorting, and error responses.

- Administrators can register, view, update, and archive tenant records.
- Registration never creates a portal account. An administrator can link an
  existing active account separately. A user can link to one tenant.
- A linked user can read their own limited profile at `GET /tenants/me`.
  Staff directory and document routes require an administrator. Landlords and
  property managers receive no tenant directory access without a defined scope.
- Identification details are excluded from the directory and portal responses.
  Identification numbers are compared within document type and issuing country.
  Administrators may search for an exact identification number without exposing it
  in the resulting directory records.
- Document operations register and remove metadata for existing private objects.
  Upload, download and signed links require a configured private storage provider.
  The API does not return raw storage keys.

## Overview

Property Insiders API documentation is built with OpenAPI 3.0 specification and served via Swagger UI. The documentation is generated from a YAML source file and kept in sync with the implementation.

## Accessing Documentation

### Development

- **Swagger UI**: http://localhost:3001/v1/api/docs
- **OpenAPI JSON**: http://localhost:3001/v1/api/openapi.json
- **OpenAPI YAML**: `packages/backend/openapi.yaml`

### Production

- **Swagger UI**: https://api.propertyinsiders.com/v1/api/docs
- **OpenAPI JSON**: https://api.propertyinsiders.com/v1/api/openapi.json

## OpenAPI Specification

### Source File

The canonical OpenAPI specification is maintained in `packages/backend/openapi.yaml`. This file is:

- Version controlled
- Human readable
- Used to generate both Swagger UI and JSON endpoint

### Structure

```yaml
openapi: 3.0.0
info:
  title: Property Insiders API
  version: 0.0.1
  description: API for Property Insiders Commercial Agency Ltd.
servers:
  - url: http://localhost:3001/v1/api
    description: Development server
tags:
  - name: Health
    description: Health check endpoints
paths:
  /health:
    get:
      tags: [Health]
      summary: Liveness probe
      responses:
        '200':
          description: Service is healthy
components:
  schemas:
    Error:
      type: object
      properties:
        error:
          type: object
          properties:
            code: { type: string }
            message: { type: string }
            requestId: { type: string, format: uuid }
```

## API Conventions

### Base URL

All API endpoints are prefixed with `/v1/api` (configurable via `API_PREFIX`):

```
http://localhost:3001/v1/api/health
```

### Response Format

#### Success Response

```json
{
  "data": {},
  "meta": {
    "requestId": "550e8400-e29b-41d4-a716-446655440000"
  }
}
```

#### Error Response

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": {},
    "requestId": "550e8400-e29b-41d4-a716-446655440000"
  }
}
```

### HTTP Status Codes

| Code | Description |
|------|-------------|
| 200 | Success |
| 201 | Created |
| 400 | Bad Request (validation) |
| 401 | Unauthorized |
| 403 | Forbidden |
| 404 | Not Found |
| 409 | Conflict |
| 422 | Unprocessable Entity |
| 500 | Internal Server Error |

### Headers

| Header | Description |
|--------|-------------|
| `X-Request-ID` | Request correlation ID (UUID v4) |
| `Content-Type` | `application/json` |

### Error Codes

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `VALIDATION_ERROR` | 400 | Request body/query validation failed |
| `UNAUTHORIZED` | 401 | Authentication required |
| `FORBIDDEN` | 403 | Insufficient permissions |
| `NOT_FOUND` | 404 | Resource not found |
| `CONFLICT` | 409 | Resource conflict |
| `INTERNAL_ERROR` | 500 | Unexpected server error |

## Current Endpoints

### Health Check

#### Liveness Probe

```
GET /v1/api/health
```

**Response (200):**
```json
{
  "status": "ok",
  "timestamp": "2026-01-15T10:30:00.000Z",
  "uptime": 3600
}
```

#### Readiness Probe

```
GET /v1/api/health/ready
```

**Response (200):**
```json
{
  "status": "ok",
  "checks": {
    "database": {
      "status": "ok",
      "latency": "5ms"
    }
  },
  "timestamp": "2026-01-15T10:30:00.000Z"
}
```

**Response (503):**
```json
{
  "status": "degraded",
  "checks": {
    "database": {
      "status": "down",
      "error": "Connection failed"
    }
  },
  "timestamp": "2026-01-15T10:30:00.000Z"
}
```

## Adding New Endpoints

### 1. Update OpenAPI Spec

Add the endpoint to `packages/backend/openapi.yaml`:

```yaml
paths:
  /properties:
    get:
      tags: [Properties]
      summary: List properties
      parameters:
        - $ref: '#/components/parameters/Page'
        - $ref: '#/components/parameters/Limit'
      responses:
        '200':
          description: List of properties
          content:
            application/json:
              schema:
                type: object
                properties:
                  data:
                    type: array
                    items:
                      $ref: '#/components/schemas/Property'
                  meta:
                    $ref: '#/components/schemas/PaginationMeta'
```

### 2. Add Components

```yaml
components:
  schemas:
    Property:
      type: object
      properties:
        id: { type: string }
        name: { type: string }
        address: { type: string }
        createdAt: { type: string, format: date-time }
    PaginationMeta:
      type: object
      properties:
        page: { type: integer }
        limit: { type: integer }
        total: { type: integer }
  parameters:
    Page:
      name: page
      in: query
      schema: { type: integer, default: 1 }
    Limit:
      name: limit
      in: query
      schema: { type: integer, default: 20 }
```

### 3. Implement Route

Create route handler in `packages/backend/src/routes/`:

```typescript
import { Router } from 'express';
import { z } from 'zod';

const router = Router();

const listSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
  }),
});

router.get('/properties', async (req, res, next) => {
  try {
    const { page, limit } = listSchema.parse(req);
    // Implementation
    res.json({ data: [], meta: { page, limit, total: 0 } });
  } catch (error) {
    next(error);
  }
});

export { router as propertiesRouter };
```

### 4. Register Route

In `packages/backend/src/app.ts`:

```typescript
import { propertiesRouter } from './routes/properties';

app.use(`${apiPrefix}/properties`, propertiesRouter);
```

### 5. Validate

Run the OpenAPI validation in CI:

```bash
npx @redocly/openapi-cli@latest lint openapi.yaml
```

## Client Generation

### TypeScript Client

Generate TypeScript types and client from OpenAPI spec:

```bash
# Install generator
pnpm add -D openapi-typescript

# Generate types
npx openapi-typescript packages/backend/openapi.yaml -o packages/frontend/src/lib/api/types.ts
```

### Or use Orval

```bash
pnpm add -D orval
npx orval --config orval.config.js
```

## Validation in CI

The CI pipeline validates the OpenAPI specification:

```yaml
- name: Validate OpenAPI spec
  run: |
    npx @redocly/openapi-cli@latest lint openapi.yaml
```

## Best Practices

### Documentation

- Keep spec in sync with implementation
- Document all parameters, responses, and error codes
- Use examples for complex objects
- Group endpoints with tags

### Versioning

- Use semantic versioning in `info.version`
- Maintain backward compatibility
- Deprecate endpoints with `deprecated: true`

### Security

Document authentication when implemented:

```yaml
components:
  securitySchemes:
    BearerAuth:
      type: http
      scheme: bearer
      bearerFormat: JWT
security:
  - BearerAuth: []
```

## Troubleshooting

### Spec Not Loading

1. Check YAML syntax: `npx yaml-lint openapi.yaml`
2. Verify file path in `openapi.ts`
3. Check server logs for errors

### Swagger UI Not Rendering

1. Check browser console for errors
2. Verify `/api/openapi.json` returns valid JSON
3. Check CORS headers

### Validation Errors

```bash
# Detailed validation
npx @redocly/openapi-cli@latest lint openapi.yaml --format=verbose
```

## Rental receivables subledger

### Arrears and outstanding balances

Use `/finance/arrears/summary`, `/finance/arrears`, and `/finance/arrears/groups?by=property|building|unit|tenant|lease` for administrator reports. The charge register and groups accept property, building, unit, tenant, lease, ageing and reference/name search filters. `/tenants/:id/financial-summary` (including `me`) and `/leases/:id/financial-summary/arrears` return resource-scoped balances for administrators and the linked tenant. Existing signed `overdueRent` and `rentOutstanding` fields keep their original semantics.

Each posted rent charge starts at original principal. Debits increase adjusted rent, credits decrease it, and allocations net of allocation reversals reduce the outstanding balance. Age the remaining valid positive principal by its original due date and the Nairobi reporting date. Due today is not overdue. Penalties are separate. The raw signed outstanding total equals valid outstanding plus excluded signed principal. Exclusion counts and amounts are returned alongside valid totals. Confirmed unallocated receipts are shown separately only in authorised unfiltered organisation reports.

`AS_KNOWN_AT_TIME` uses a recorded cutoff on the selected Nairobi reporting date and defaults to day-end for past dates and now for today. `RESTATED_AS_OF_RECORDED_THROUGH` uses an explicit recorded timestamp on or after the reporting date. Both modes require every event to pass both cutoffs. Future cutoffs are rejected. A restated view reflects the selected recorded cutoff.

Attribution uses the billed unit where available and flags legacy fallback to the lease unit and billed-unit mismatches. The unit's property and building assignments are current associations. Ownership entitlements remain outside this report. Organisation reconciliation lists signed debt exceptions, payment over-allocation and invalid allocation targets through `/finance/arrears/integrity`, with scoped debt exceptions available under filters.

`/finance/arrears/export` requires arrears export permission and accepts `kind=charges|groups|integrity`. Supply `by` for grouped exports and integrity permission for reconciliation. Exports use the same scope and cutoffs, formula-safe CSV, deterministic ordering, audit and a 5,000-row limit. Cutoffs and generation time are also returned in response headers.

### Manual rent allocation

Administrators with allocation read permission use GET `/finance/payments/:id/allocations` for paginated history and GET `/finance/payments/:id/allocations/eligible-charges` for the selected tenant's posted and outstanding rent charges. Candidates are ordered by due date and charge ID. First-page suggestions apply available funds in that order within the selected search results. Suggestions require explicit staff confirmation.

Submit the verified tenant ID and up to 25 unique rent-charge IDs with positive decimal KES amounts to POST `/finance/payments/:id/allocations/preview`. Then send the same ordered items, fingerprint, `confirmed: true` and an `Idempotency-Key` to POST `/finance/payments/:id/allocations`. The preview writes no financial state. The posting service locks the payment and charges, recalculates available and outstanding amounts, and atomically records the allocations, audits, and replay result. A stale or over-limit request returns 409. Reusing a key with identical instructions returns the original posting response even if balances change later.

Only active, confirmed funds are eligible. All targets must belong to the selected tenant, including across multiple leases. A receipt with live allocations to another tenant requires review. Payer details and capture hints are never treated as verification. Advances and excess funds remain unallocated. Posting uses the current Nairobi business date and UTC recorded time without changing confirmation timestamps or charge due dates. Rent detail includes up to 25 recent allocation references visible at the requested cutoffs, with no underlying payment details.

### Manual M-Pesa capture

The administrator-only capture register is under `/finance/payment-captures`. Use GET for status, view, date and pagination filters, and POST `/search` for searches that can contain a transaction code, payer name or account reference. The duplicate-check endpoint accepts a code in the JSON body and returns only whether it is reserved. These request bodies keep payment search terms out of URLs.

Create a pending capture with POST to the collection. Supply the code, exact decimal KES amount, original transaction timestamp with an offset, and an `Idempotency-Key`. Optional payer and account details can describe a third party. Suggested tenant and lease IDs are internal identification hints. If a lease is supplied its tenant must match the suggestion. Suggestions create no allocations and confer no tenant access. The `MPESA_PAYBILL_NUMBER` deployment setting can record one approved Paybill on new captures. Deduplication continues to use the single `DEFAULT` namespace.

A different administrator confirms through `/:id/confirm` with `verified: true` after checking the original provider evidence. Confirmation records the reviewer and Nairobi effective business date and recognises unallocated funds. The amount due on the lease changes only when funds are allocated. Rejection requires a structured reason. A pending or rejected capture can be replaced through `/:id/replace` with a new idempotency key and a correction reason. The replacement returns to review, and an incorrectly entered code remains quarantined. Confirmed reversals and refunds use a later approved workflow.

The queue displays masked codes and contact information. The administrator detail provides the original code, masked phone, and a restricted lifecycle audit view. The API accepts structured fields without raw SMS text. Required audit events commit with the payment state change. The existing recognised-payment API and historical cutoff semantics continue to apply.

### Monthly rent billing

`POST /finance/billing/preview` accepts a Nairobi billing month and optional property, building or lease selection. It returns the calculated billable dates, due day, proration and review reasons without writing financial records. To confirm, submit the same selection, fingerprint, `verifiedTerms: true` and an `Idempotency-Key` to `POST /finance/billing/generate` or `POST /leases/:id/rent-charges/generate`. A stale fingerprint returns 409. HTTP 202 means more items remain. Resend the same confirmation and key to continue, or use an authorised `POST /finance/billing/runs/:id/retry`. The GET run list, detail and items routes expose progress and posted charge references. The run ID is its stable reference.

Inclusive billable days use the intersection of the month and contractual dates. Activation proves the lease became eligible, and signed-date and matching commencement/move-in records provide the inputs for administrator verification. A KES 15,000.00 rent covering 15 of 30 days produces KES 7,500.00. One integer half-up division determines the final minor units. The normal due day clamps to month length, and if commencement follows that day the first due date defaults to commencement. Late posting preserves the contractual due date.

Historical recovery is disabled in manual and scheduled generation, including retries of old runs. A recovery reason or terms attestation cannot authorise a past month. Historical previews mark matching leases for review. Before opening a separate recovery path, approve who can request and approve a recovery, what contract evidence it must reference, and how the approval binds to the lease, month and exact proposed charge. Ambiguous commencement or rent requires review. Mid-lease rent amendments, rent-free periods and special first-month due dates require separate contractual treatment. Administrators should exclude those leases from ordinary generation. The scheduler scope must consist of verified standard agreements before scheduling is enabled.

Lease lifecycle changes and billing take the lease lock before the unit lock. Posting revalidates the calculation and checks all posted charges for the unit, including Slice 1 charges. A PostgreSQL exclusion constraint covers inclusive ranges for newly posted charges. Successor periods must be disjoint from existing charges for the unit. An early termination after billing leaves the original untouched and surfaces the overlap as a review reason.

Billing processes at most ten items per request, with one independent transaction per item. A generated item links to its immutable charge and calculation snapshot. Billing run totals sum linked posted charges. Skipped and unsuccessful rows contribute zero. Interrupted execution leaves pending items durable, and retries preserve successful postings.

Run items record a safe outcome code and the processing request UUID. `CONTRACT_TERMS_CHANGED`, `RENT_OVERLAP`, and `SCOPE_CHANGED` require a fresh preview or scope review. `DATABASE_CONCURRENCY`, `AUDIT_FAILED`, and `UNEXPECTED_POSTING_ERROR` may be retried within the existing attempt limit. The API exposes no database exception detail. A posting audit failure rolls back the charge before the failed item outcome is recorded.

Only explicitly authorised administrators can preview or generate billing, read run history, or retry a manual run. The scheduler endpoint `GET /internal/rent-billing/tick` accepts a backend-only `CRON_SECRET` and is disabled unless `RENT_BILLING_SCHEDULER_ENABLED=true`. Production posting requires an explicitly configured `RENT_BILLING_FIRST_MONTH` and `RENT_BILLING_PROPERTY_ID`. After operational approval and plan verification, configure a compatible Vercel Cron schedule against the backend endpoint. It starts only the current month on Nairobi day one and can continue an existing current-month run on later invocations. Scheduler postings use the dedicated `rent-billing` system identity and a SYSTEM audit record in the same transaction. No cron schedule or production settings are included in this slice.

Organisation-wide payment rows expose `originalAmount` and `netRecognisedAmount`. The original amount remains visible after reversal. The net amount reflects reversals included at the requested cutoffs, so a fully reversed payment shows `0.00`. The general `amount` field matches `netRecognisedAmount` for these rows. Scoped payment rows expose only amounts applied to the scoped leases. Ledger activity shows individual receipt and counter-entry amounts.

The authenticated read API exposes `GET /finance/summary`, `GET /finance/ledger`, `GET /finance/rent-charges`, `GET /finance/rent-charges/:id`, `GET /finance/payments`, `GET /finance/payments/:id`, and `GET /leases/:id/financial-summary` under the configured API prefix. The ledger is an activity feed. The rent register shows posted, adjusted, allocated and outstanding amounts. The payment register shows recognised receipts and their reversal status. Pending and rejected captures contribute zero and are absent from these reads. List endpoints accept `page`, `limit`, `search` (reference substring) and `kind`. Financial endpoints accept `businessDate` (an Africa/Nairobi calendar date) and `recordedThrough` (a UTC instant or offset timestamp). Both default to the current reporting point. Events must satisfy both cutoffs, with the confirmation instant governing payment recognition. Original transaction time is retained separately. Entries and corrections take effect on the business day they are posted.

Administrators with `finance:read` or `finance:summary_read` can read the corresponding organisation data. Tenants with those permissions can read obligations for leases tied to their tenant account and the net amounts applied to those obligations. Tenant reads suppress payer details, unidentified funds and organisation-level aggregates. Requests for another tenant’s records return 404. Property-manager assignments, finance-officer scope and historical landlord entitlement require approval before access is granted.

Amounts are two-decimal KES strings. Individual entries use positive PostgreSQL `BIGINT` minor units capped at 99,999,999,999,999, with a separate debit or credit direction for adjustments. PostgreSQL computes balances using exact numeric sums. Outstanding equals original obligations plus net adjustments minus net allocations. Unallocated funds equal net recognised receipts minus net allocations. Reversals contribute counter-entries at their own cutoffs. Negative calculated balances are reported as integrity findings.

The additive migration `20261130120000_add_financial_subledger` creates the following relationships and constraints:

| Model | Relationships and constraints |
| --- | --- |
| RentCharge | Required lease FK and posting actor. Internal posting serializes on the lease and checks for overlapping billed periods. |
| Payment | Optional external identity FK and unique predecessor FK. Confirmation and reversal states carry actor and timestamp evidence. A partial unique index permits one confirmed recognition per external identity. |
| PaymentAllocation | Required payment FK plus exactly one typed FK to RentCharge or PenaltyEntry. |
| PenaltyEntry | Required RentCharge FK and unique charge/accrual day. Carries principal and policy snapshot. The proposed 3% daily simple rate on unpaid rent after a 30-calendar-day grace period is reserved for a future policy and engine. |
| FinancialAdjustment | Exactly one typed obligation FK, signed by explicit direction, with actor and reason. |
| Reversal | Exactly one unique FK to Payment or PaymentAllocation, with correction reason. External reversal and refund require an evidence reference. |
| ExternalPaymentTransaction | Unique provider, namespace and normalized code. A quarantined code remains reserved. |
| FinancialReferenceSequence / FinancialCaptureKey | Unique prefix/year counters and unique actor-scoped capture keys with payload fingerprint and payment FK. |

Financial foreign keys restrict deletion. Database triggers preserve originals and correction history, constrain financial effective dates, and require a payment counter-entry for reversal. Posting uses one transaction for each change and its audit. Posting takes the external identity lock before the payment lock, then locks affected obligations in deterministic order. Allocations recheck both available payment funds and adjusted obligation balances under lock.

The approved M-Pesa namespace is currently `DEFAULT`. A retry with the same capture key and payload returns the original capture. A different payload with that key or a repeat of a reserved code is rejected. A pending or rejected capture can be superseded by a linked replacement. Correcting a confirmed amount counter-posts its payment and live allocations atomically, then recognises a linked, unallocated replacement against the same external identity. Correcting a wrong code quarantines the old identity and reserves the new one. An actual provider reversal or refund is recorded with supporting evidence. Internal corrections preserve the audit trail without implying that money was returned.

Slice 1 exposes read-only finance and an authorised lease summary. The migration creates empty ledger tables. Existing leases, rents and deposits provide no opening entries. Payment capture, scheduled rent generation, penalty accrual, approval workflows and landlord statements belong to later slices.

### Payment performance and current watchlist

The current watchlist groups rent arrears by tenant and is limited to arrears administrators. Tenant and lease payment-performance endpoints use the existing financial account scope. The history records the contractual due date, ledger settlement date, delays, and separate original transaction, confirmation and allocation evidence times. The ledger settlement date establishes the result under policy version ledger-settlement-3-of-6-v1. It does not independently verify when money was sent.

The rolling indicator counts a calendar month once when all applicable posted rent charges in the month are settled and at least one was settled late. It examines the preceding six completed calendar months. Unresolved months and months with no applicable rent do not count as settled or late. Adjustment and allocation reversal events stay visible through the two cutoffs.

Administrators with `finance:payment_performance_manage` can append a new threshold/window through `/finance/payment-performance/policies` and record a dispute or resolution through `/finance/payment-performance/reviews/:id`. The two reporting cutoffs select which version and review status applies. The default is three late-settled months over the last six completed months. An active dispute excludes the affected month from the settled and late counts. Private review notes remain in the administrator review history. These records and their audits change no financial amounts. Recording a review does not adjust the source charge or receipt.

Watchlist CSV uses `kind=watchlist` with the same historical, property and tenancy filters, plus `standing`, `repeated`, and `disputeStatus`. Property, building, unit, lease, search and ageing filters constrain the amounts and rows displayed. Settlement counts and dispute summaries use the complete authorised history within the selected tenant scope and reporting cutoffs. The dispute indicator is independent of current arrears standing. An account is under review when any charge has an active dispute, resolved when reviews exist and none is active, or has no recorded dispute. Tenant and lease performance reports expose the same summary and the latest applicable state for each charge.

### Penalty management

The administrator Penalty Management page and the versioned API expose the posted charge list, day preview, and assessment history under `/finance/penalties/charges`. The preview does not create financial records. Its fingerprint identifies the charge, policy, cutoff, calculated basis, cap, and eligibility. Posting revalidates these inputs under the ledger rent-charge lock, uses a required idempotency key, and appends the assessment and its audit in the same serializable transaction.

Policy `simple-daily-gross-cap-v1` evaluates completed Africa/Nairobi days beginning on the 31st day after contractual due date. A charge due 1 January first qualifies on 1 February. The daily amount is 3% of the qualifying unpaid rent principal, rounded half-up to the nearest KES minor unit. The cumulative cap equals the original posted rent charge. Penalty payments, waivers, and corrections do not restore headroom. The calculation does not compound or add an arbitrary maximum number of days. The engine skips settled principal, zero rounding and exhausted caps.

The daily basis includes rent adjustments and net rent allocations visible by both the business-date cutoff and the UTC equivalent of Nairobi day end. Linked pending or unallocated receipts, active disputes, nonactive leases and material post-cutoff rent-balance changes require review before further assessment. Receipt timestamps support review and do not retroactively allocate a payment. An unidentified receipt cannot be matched from payer details alone. Historical previews show the historical rent basis with current cap and review context. Posting only accepts the latest completed day, with the current posting date and the closed day recorded separately.

Posted obligations continue to be visible through the scoped financial ledger. Administration of a new rate, legal policy activation, automated assessment, and reversal or waiver workflows are outside the enabled workflow. A separate legal and operational activation decision is required for live posting and a future scheduler. That scheduler would need an approved portfolio and date, bounded batches, persisted progress, an explicit system identity and audited per-charge decisions. This slice has no scheduler endpoint or cron configuration.

`PENALTY_POSTING_ENABLED=true` permits manual posting only in local development or tests using a loopback database. Production and all Vercel environments reject posting even if that setting is present.

### Receipts and controlled corrections

Receipts use the organisation-wide Nairobi annual sequence `RCT-YYYY-NNNNNN`. Issuance requires a currently recognised payment, verified tenant attribution and an independent evidence reference. Unallocated payments qualify when attribution is verified. Conflicting live allocations and active linked disputes block issuance. The immutable snapshot preserves the legal issuer, payment and provider references, transaction and confirmation times, receipt issue time and administrator, verified attribution, and the allocation state at issuance. Downloads render that snapshot. A full payment reversal appends a void event in the same transaction. Reversing an allocation leaves the receipt valid. A recognised replacement can receive a new linked receipt after verified attribution. Cross-tenant replacement links are restricted to administrators.

- `GET /finance/receipts`, `GET /finance/receipts/:id` and `GET /finance/receipts/:id/pdf` require `finance:receipt_read` and tenant ownership for tenants. `POST /finance/receipts` requires `finance:receipt_issue`, administrator role and an idempotency key.
- `POST /finance/corrections/preview` returns the impact and fingerprint. `POST /finance/corrections` stores matching instructions under a maker-scoped idempotency key. `GET /finance/corrections` and `GET /finance/corrections/:id` require restricted administrator `finance:evidence_read`.
- `POST /finance/corrections/:id/decision` requires a verified review and the proposal fingerprint. Maker and checker must differ, and an original financial actor cannot approve a counter-entry to their own action. The decision, ledger execution, receipt void and audits commit together.
- Financial permissions are independent by action as `finance:reversal_propose` and `finance:reversal_approve`, `finance:correction_propose` and `finance:correction_approve`, and `finance:adjustment_propose` and `finance:adjustment_approve`. Managers and landlords have no initial access.

Full refunds and provider reversals record separate, unique completed M-Pesa evidence with matching full amount and timestamp. This workflow initiates no provider transfers and excludes partial refunds. Adjustment corrections use equal-and-opposite entries. Credits that would cause over-allocation are blocked. Penalty waivers preserve lifetime gross cap usage and the production posting gate. Receipt events are documentary and have no effect on ledger totals. Financial corrections use the current Nairobi date and UTC recorded time, preserving both historical report cutoffs.

#### Documented evidence requirements

Administrators use `POST /finance/evidence-reviews` with `finance:evidence_review` to record a manual documentary or provider portal review. Reviews are immutable and record identity, method, outcome, findings, reviewer and timestamp. `GET /finance/evidence-reviews` requires restricted administrator evidence-read permission. A document reference reused across unrelated payments requires a documented reason.

New receipt requests provide `evidenceReviewId` for the current verified attribution review on the exact payment and tenant. A competing verified, incomplete or disputed attribution must be resolved by a later documented review before issuance. Receipt evidence details remain restricted. Existing receipt snapshots and numbers are unchanged, and receipts without a structured link are labelled `LEGACY_MANUAL`.

Full refund and provider reversal instructions supply `external.evidenceReviewId` for an independently reviewed completed event matching the original payment, provider, event code, type, full amount and timestamp. The correction maker cannot record the supporting verification. Approval revalidates the review and still requires the existing independent checker. An incomplete, disputed or superseded provider review cannot support execution. Previously executed records without structured links are labelled legacy manual records. Evidence reviews document human verification and do not initiate transfers or change balances.

## Internal financial dashboards and property statements

- `GET /v1/api/finance/dashboard` reports the balance at `endDate`. Optional property, building, and unit filters narrow obligations before totals. Gross and net recognised receipts, payment reversals, and unallocated funds are available only at the organisation scope. The dashboard valid overdue metric uses the same charge-integrity classification as the arrears summary. Signed raw overdue and excluded rent amounts are reported separately.
- `GET /v1/api/finance/statements/properties` lists statement properties. `GET /v1/api/finance/reporting/options` supplies bounded filter choices.
- `GET /v1/api/finance/statements/properties/:id` returns statement metadata, totals and warnings. Append `/lines` for paginated movements or `/export` for the CSV. Set `startDate` and `endDate` as inclusive Nairobi business dates. Each line has a signed impact. Pagination does not change the totals.
- Dashboard, statement and export require the administrator role and the respective `finance:dashboard_read`, `finance:statement_read` and `finance:statement_export` permissions. Export also requires statement-read. Existing tenant self-service continues through its existing endpoints. Landlord and manager reports remain disabled. Ownership share changes confer no new access.

Closing balance equals opening balance plus posted charges plus signed debit and credit adjustments less net allocations. Allocation reversals reduce net allocations. Rent principal and penalties reconcile independently. Property attribution uses the billed unit or the lease-unit fallback. Current unit associations, mismatches and ambiguous attribution are flagged. Explicitly signed exceptions are included in raw balances. Warning categories can overlap.

As-known reports compare opening visibility at the end of the day before the period with closing visibility at the end of the final date, or the supplied matching-day timestamp. Prior-period movements newly visible at closing carry a late-recorded flag and a signed subtotal already included in movements. Restated reports use the same explicit recorded-through timestamp for opening and closing, reconstructing effective-date activity under that later cutoff. Amounts are KES decimal strings. The same scope and cutoff are used in the CSV and UI. Exports cap movement rows at 5,000, escape spreadsheet formulas in text, and require an audit record before download. Metadata, balances, warnings and movements all use the same 12 columns, with empty cells for fields that do not apply.

For a future disclosure review, candidate landlord fields are property reference and name, reporting period, billed rent, signed rent adjustments, applied rent, outstanding rent, overdue rent, approved penalty aggregates, and generation time. Future grants need explicit identity, property and tenancy periods, field permissions, export permissions, and revocation rules. Payer details, evidence, internal audit and correction notes, the watchlist, unrelated history, unallocated funds, and ownership-based distributions are outside the proposed allowlist.
## Administrator landlord financial grants (M005 Slice 1)

Under `/v1/api/admin/landlord-financial-grants`, all operations require an active administrator. The endpoints manage entitlements only. Landlord financial reporting endpoints are unavailable.

| Method and path suffix | Required permission |
| --- | --- |
| GET `/review?landlordId=&propertyId=` or GET the collection with those filters | `finance:landlord_grant_review` |
| POST the collection | `finance:landlord_grant_create` |
| POST the collection with export enabled | Create and `finance:landlord_grant_authorise_export` |
| POST the collection with `replacesId` | Create and `finance:landlord_grant_revoke`, plus export permission when applicable |
| POST `/:id/decisions` | `finance:landlord_grant_revoke` |
| GET `/:id/events` | `finance:landlord_grant_audit` |

Review returns the current verified account candidate, Nairobi ownership date, and an opaque episode key. Issuance requires the reviewed user ID and identity revision, the episode key, inclusive report dates, selected aggregate fields, dashboard and statement flags, an explicit export flag, a UTC or offset-aware expiry, an internal evidence reference, and an approval reason. The administrator must verify identity and authority before recording the evidence reference. No external identity verification is performed by the service.

Approval, suspension, revocation, and supersession append transactional audit events. Suspended grants can be revoked or replaced by a newly reviewed version. Ownership changes invalidate prior grants for that property, including changes later reversed. Account relinking invalidates grants even if the earlier account is linked again. A future entitlement check requires one complete active grant, a currently eligible ownership episode, matching account identity, and permitted dates, fields and action. An unexpired grant cannot extend ended ownership.

## Historical property attribution (M005 Slice 2)

Administrator reporting defaults to `CURRENT_ASSOCIATION`. For administrator dashboard, property statements, statement CSVs, and arrears reports, set `attributionMode=VERIFIED_HISTORICAL` to use historical property attribution. The statement response and CSV include one attribution cutoff equal to the closing recorded-through timestamp. The same mapping is applied to opening balances, movements and closing balances. Current-association mode continues to use present-day unit relationships.

New rent postings capture property, unit and optional building in the ledger transaction. A charge posted outside its first billed day, or a captured unit reassigned within that charge's billed period, requires review before verified reporting. Reviews identify evidence for the full billed period and can verify or dispute a mapping. The latest review visible at the attribution cutoff applies. The reviewer attests to the supporting evidence. The service does not independently authenticate documents.

`GET /v1/api/finance/attribution/exceptions` requires `finance:attribution_read` and shows unresolved signed rent and penalty balances. Those obligations remain in current-association administrator reconciliation and fall outside verified historical totals. The verified dashboard reports attributable obligation balances. Organisation-wide receipts and unallocated funds are available through the default dashboard.

`GET /v1/api/finance/attribution/charges/:id` shows current and captured mappings and review history. `POST /v1/api/finance/attribution/charges/:id/reviews` requires `finance:attribution_review`, full billed dates, a current prior-review pointer, evidence reference and reason. Issuing a review and writing its audit entry are atomic. No legacy mappings are inferred during migration.

All related movements inherit from their original rent obligation, including penalty movements and allocation reversals. A later allocation date does not establish historical property or ownership eligibility. Tenant views keep lease-based access. Landlord financial disclosure remains disabled.

## Scoped landlord financial activity (M005 Slice 3)

The server flag `LANDLORD_FINANCIAL_REPORTING_ENABLED` defaults to off. Leave it unset in production until separate activation approval. The portal navigation checks the authenticated server property selector and remains hidden when access is disabled. The landlord endpoints are `GET /v1/api/landlord/finance/properties` and `GET /v1/api/landlord/finance/properties/:id/{dashboard,statement,export}`. A report requires inclusive Nairobi dates, a comma-separated list of approved aggregate fields, and the applicable recorded-through cutoff. Exports require the same grant to include statement and export permissions.

Reports use entitled-period financial activity. Obligations must fit entirely within the selected window and the grant, and related movements are cut off within that window. The output excludes inherited balances, penalties, tenant and payer details, and payout figures. Unsupported attribution with no reliable historical scope conservatively blocks the report. A reliable posting snapshot or a billed unit whose recorded location history covers the full period can identify the possible property scope. Reassignment events and recorded review candidates extend that scope. A current unit association alone, gaps in tracking coverage, or an unresolved conflicting unit identity cannot rule out a property. This check limits the scope of an exception and does not approve it for disclosure. Any relevant unresolved charge blocks delivery. Current disputes apply even when an earlier statement cutoff is selected.

Administrator `finance:landlord_disclosure_approve` can inspect up to 100 blocking obligations with `GET /v1/api/admin/landlord-disclosure/properties/:id/exceptions` and controls two workflows:

- `POST /v1/api/admin/landlord-disclosure/identities/:landlordId` records an independently inspected identity or corporate-authority verification, bound to the linked application user, authentication identity and landlord identity revision. Staff must inspect authoritative identification, or the company registration and representative mandate, and store only the internal evidence reference here. A relink requires fresh verification.
- `POST /v1/api/admin/landlord-disclosure/attribution/:reviewId` records an independent approval of the latest verified historical mapping. The approver must differ from the original reviewer and document the evidence provenance and why the relationship is supported for the entire billed period. New disputes or superseding reviews invalidate that approval for delivery.

The response is buffered. A fresh final check pins the original grant and checks the database disclosure revision under a shared lock. The revision is bumped by relevant ownership, identity, grant, attribution and obligation mutations. A relevant or unclassified concurrent change can conservatively require a retry. A revocation committed before the final check blocks delivery. The audit must commit before JSON or CSV bytes are sent. The revision is global in this first release and may block a report during an unrelated concurrent change.

## Former-owner historical disclosures (M005 Slice 4)

The administrator case workflow is available under `/v1/api/admin/former-owner-disclosures`. A case binds an ended ownership episode, verified identity and recipient evidence references, purpose, property, period, fields, and a restated recorded-through cutoff. Staff independently check identity, historical ownership and corporate mandates against source records before entering references. Rejected or cancelled cases can be superseded by a new immutable version.

- `finance:former_owner_prepare` creates, prepares, or cancels a case.
- `finance:former_owner_approve` previews and approves or rejects the exact artifact. The preparer cannot approve their own case.
- `finance:former_owner_release` authorises release, downloads the approved staff copy, or records confirmed private delivery. These actions are hard-disabled in production. An isolated non-production release test requires `FORMER_OWNER_DISCLOSURE_RELEASE_ENABLED=true`.
- `finance:former_owner_inspect` reads case evidence and audit history and records legal holds and preservation exceptions.

CSV uses the shared ledger projection with verified historical attribution, property-level aggregates, one recorded-through attribution cutoff, and no inherited opening balance. Later reassignment evidence is excluded from the selected historical calculation. Current attribution safety is checked separately before approval and download and can veto delivery. The exact CSV is encrypted with AES-256-GCM using a separately configured 32-byte hexadecimal `FORMER_OWNER_DISCLOSURE_ENCRYPTION_KEY`. Its SHA-256 and current historical scope are rechecked while holding the disclosure revision and case locks. Staff downloads are private, require an audit write, and produce no public link. Release authorisation and delivery confirmation are idempotent, while each staff download is recorded separately.

The provisional retention version keeps delivered CSV copies for 90 days after confirmed delivery, drafts for 30 days after rejection, cancellation or expiry, evidence for two years after closure, and audit and artifact metadata for seven years after the last case event. Legal holds and longer preservation obligations take precedence. This slice records holds and exceptions. No deletion or purge is authorised under the provisional policy. It does not add a grant, a recipient download route, or ledger mutations.

### Former-owner recipient verification

Case recipient and evidence strings describe the requested recipient. They do not serve as identity proof. A second staff member with `finance:former_owner_verify_recipient` must independently inspect a secure identity record, and a corporate mandate where applicable. Store internal references to the approved evidence location. Keep identity documents in the protected evidence system. The verification records the stable person reference, case and recipient binding, historical landlord, relationship, evidence type, verifier, outcome, time and expiry. Expiry should be no later than the evidence or mandate expiry.

- `POST /v1/api/admin/former-owner-disclosures/:id/recipient-verifications` records a version. Supply the latest `priorId` or null for the initial record. A rejection or a new version invalidates any earlier approval. Use the current version's `/revoke` endpoint on withdrawal of authority, loss of identity assurance, or correction of evidence.
- The approver must be separate from both the preparer and the recipient verifier, and must preview the exact CSV and current verified record. An approve decision supplies that `verificationId`. A rejected decision can be recorded without verified identity.
- Release authorisation and every staff download require the same approval-bound `verificationId`, approved recipient ID and artifact SHA. Revocation or replacement committed before the final case lock check blocks output. If the approved recipient or authority changes, cancel an unreleased case and submit a new independently approved version. Any earlier release remains auditable.
- Confirmed delivery records separate `deliveryEvidence` for an actual handoff and requires a matching audited artifact access. Identity verification and staff access alone do not establish receipt. Existing cases and approvals receive no verification backfill.

### Former-owner artifact key operations

Store the 32-byte AES key in the deployment secret manager and an independently controlled recovery escrow. Restrict access to designated custodians. Exclude key values from logs, tickets, exports and repository history. Keep backup contents and key escrow under separate access controls. Record custodians and access changes in the operational audit trail.

Before activation, validate a restore in an isolated environment with production release disabled. Restore the database and recover the corresponding escrowed key through the approved custodians. Decrypt a sample, verify its stored SHA-256 against the original case and approval, and confirm audit access and release denial. Record the drill outcome without saving plaintext artifacts or key material to the drill log.

This implementation uses one configured key and immutable encrypted artifacts. Replacing the key in place while retained artifacts still depend on it would make them unreadable. Rotation requires a separately reviewed key-versioning or re-encryption migration, a restore test with old and new keys, and continued escrow of keys required by retained artifacts or backups. Key loss blocks artifact access. Do not bypass the hash, encryption or independent review controls.

## Maintenance requests (M007 Slice 1)

Tenant routes use `/v1/api/tenant/maintenance`. An active account with the TENANT role and `maintenance:own` can list eligible tenancies, submit requests, view their own history, and cancel requests in SUBMITTED or UNDER_REVIEW while the original tenancy remains eligible. The server verifies the lease, recorded move-in, occupied unit, and Nairobi business date. The original tenancy and property attribution stay fixed. Former tenants can read requests submitted under their still-valid account binding. Unlinking or changing the authenticated identity invalidates that historical access, including after reattachment.

Administrator routes use `/v1/api/admin/maintenance`. ADMIN and `maintenance:read` are required for the queue, detail, and history. ADMIN and `maintenance:triage` are required for review, classification, approval, rejection, and marking a request ready for a future work order. Rejection requires an explicitly tenant-facing `tenantMessage`. An optional administrator `reason` stays private at every transition. Tenant cancellation still requires a `reason`, which is recorded as a tenant-visible message. Existing reasons have unknown visibility and remain available only to administrators. Tenant history exposes status events and tenant messages. Administrator history also includes staff reasons, actor IDs, and request correlation IDs.

Submission requires an `Idempotency-Key` header. A matching retry returns the existing request. Changing the payload with the same key returns 409. Mutation requests require `expectedRevision`, and stale or invalid transitions return 409. Out-of-scope objects use the same 404 as missing objects. Request lists and timelines use bounded pagination. See the Maintenance operations in OpenAPI for the complete contract.

Attachments, scoped manager assignments, and work-order execution are deferred. Maintenance actions do not post financial entries.

## Work orders and operational assignments (M007 Slice 2)

Administrators approve verified property assignments at `/v1/api/admin/property-management-assignments`. Approval requires a protected evidence reference, exact property, matching staff role, action capabilities, and a half-open validity interval. Replacement links the older assignment and revokes it in the same transaction. Revocation preserves prior assignment and work history. No roles receive automatic assignments.

`/v1/api/operations/work-orders` serves authorisation-scoped list, detail, assignee and history views. Administrator conversion requires a ready maintenance request, its current revision, and an approved operational brief. Identical conversion retries return the same order. Original tenant descriptions, identity, contact details and maintenance reasons are excluded from work-order responses. The detail response provides currently available actions. Managers require an active assignment and action capability for the property. Caretakers can only see and execute orders assigned to them. Managers granted verification can inspect operational completion evidence. Administrators see the full operational audit history.

Actions require the expected work-order revision. Ordinary ASSIGN is limited to OPEN and SCHEDULED orders. During IN_PROGRESS, an administrator or assigned manager with ASSIGN authority must use HANDOFF with a different eligible worker and a reason. Handoff clears the previous schedule and resets the order to OPEN, requiring scheduling and a new start before completion submission. The prior execution and handoff remain in the append-only history. An independent administrator or authorised manager verifies submitted completion or returns it for rework. Cancellation and completion are terminal. Reassigning a scheduled order clears its booking and returns it to OPEN if the old schedule has passed or falls outside the replacement assignment. The earlier schedule remains in history. Schedules accept offset-qualified timestamps and the UI displays Nairobi time. Estimates accept exact integer KES minor units as strings and remain operational data. Work orders do not post charges, obligations, invoices, payments, adjustments, or payouts.

## Vendors and contractors (M007 Slice 3)

The administrator registry is under `/v1/api/admin/vendors`. Registration is pending until an administrator verifies the identity and explicitly activates it. Profile review requires fresh verification. Property approvals bind one verification version, property and maintenance category to a half-open interval. Registry history contains protected evidence references and reviewer attribution. Supersession and revocation retain the earlier approval and its history.

Work-order vendor operations use `/v1/api/operations/work-orders/{orderId}/vendor-engagements`. Managers require separate VENDOR_READ or VENDOR_MANAGE capabilities on the exact property assignment. A caretaker sees only coordination details on their assigned orders. No existing property assignment receives vendor capabilities automatically.

Mutation locks are acquired in account and role, work order, staff assignment in stable ID order, vendor, and property approval order. Registry operations take the vendor before the approval and acquire no work-order lock. Dispatch verifies the vendor and approval, the full access window, the booking, and the internal worker. Suspension or revocation flags affected engagements. For dispatched work, staff must confirm real-world containment and record an interruption before selecting a replacement.

Vendor observations leave work-order completion under internal staff control. Completing or cancelling a work order returns 409 while an engagement is PLANNED, DISPATCHED, or OUTCOME_RECORDED. Staff must cancel an undispatched plan, close the recorded outcome, or interrupt dispatched work and record the containment decision. Work-order closure and vendor mutations serialize on the same work-order row. Closing a work order never changes engagement state. Operational contact details are for service coordination. The module creates no banking records, invoices, payables, or ledger entries.

## Property inspections (M007 Slice 4)

Administrators publish immutable checklist versions through `/v1/api/admin/inspection-templates`. A scheduled inspection pins its version and original property, building and unit attribution. The server checks the target at scheduling and start. The inspector assignment must cover the schedule. Scoped staff use `/v1/api/operations/inspections` to schedule, execute, review and refer findings as permitted by their exact property assignment. Existing assignments receive no inspection capabilities automatically.

Submitting an inspection requires all required checklist items. Rework retains prior findings. Review requires a second authorised staff member. Finalised and cancelled inspections are terminal. Booking and finding updates require the expected revision. Protected evidence references are available only in authorised administrator findings history. File uploads and downloads are deferred.

A manually approved finalised defect has at most one maintenance referral. The referral uses the exact latest finding revision and a separate approved summary. Identical retries return the existing request. A changed payload returns 409. Inspection-origin requests start at SUBMITTED and carry staff attribution and an immutable source link. Tenant routes continue to select only TENANT requests bound to the authenticated tenant. Property- and building-level referrals can be triaged. Work-order conversion still requires a unit and returns 409 for a unitless referral.

Finalising an inspection leaves lease, unit availability, work-order, vendor and financial state untouched. No evidence or ledger posting is created automatically.

## Operational dashboard (M007 Slice 5)

`GET /v1/api/operations/dashboard` returns available panels with three preview rows per queue. `GET /v1/api/operations/dashboard/queues/{metric}` returns the requested queue with up to 100 rows and a stable cursor based on the visible row's sort timestamp and ID. Both accept an optional property filter. A cursor must match the selected queue, filters and authorised scope. If the anchor has left the live queue, reload the first page.

| Queue | Counting rule |
| --- | --- |
| Maintenance triage | One request in SUBMITTED or UNDER_REVIEW. The first row gives the oldest creation time. |
| Ready without order | One READY_FOR_WORK_ORDER request with no linked order, including unitless referrals. |
| Ready to convert | The ready-without-order subset with a unit. |
| Unitless referrals | One INSPECTION-origin maintenance request without a unit, regardless of triage status. This queue overlaps ready-without-order. |
| Workload | One nonterminal work order, grouped by current status. |
| Work overdue | One SCHEDULED or IN_PROGRESS work order whose booking end is strictly before asOf. |
| Completion review | One COMPLETION_SUBMITTED order. Age starts at its latest submission event. |
| Reassignment | One nonterminal order without a valid current execution assignment. Check scope, role, capabilities, window, user status and identity revision. |
| Vendor open and vendor review | One PLANNED, DISPATCHED or OUTCOME_RECORDED engagement. Review flags inactive vendors, revoked or expired approvals, and version mismatches. |
| Vendor overdue | One DISPATCHED engagement whose end is strictly before asOf. |
| Work-order closure blockers | One work order with an open engagement within an administrator or manager vendor-read scope. |
| Inspection upcoming and overdue | Upcoming counts SCHEDULED inspections starting at or after asOf. Overdue counts SCHEDULED or IN_PROGRESS inspections ending strictly before asOf. |
| Inspection review | One SUBMITTED inspection. Age starts at its latest submission event. |
| Unreferred defects | One latest DEFECT finding per item in a FINALISED inspection without a referral. |

Dashboard entry requires `operations:dashboard`. The API applies each domain's read permission and current property assignments before counting or paginating. Maintenance is administrator-only. Managers need vendor and inspection read capabilities for those panels. Caretaker totals represent only their currently assigned work and inspections, and coordination on their assigned work. The projections contain operational IDs, statuses and timestamps. Detail links go through existing independently authorised endpoints.

Each response uses one REPEATABLE READ data transaction and one server-generated asOf for deadlines. Count, status totals and page rows use the same eligible relation. Separate overview and queue calls, including subsequent pages, can reflect different snapshots. Deadline equality is still on time. Review ages have no SLA classification.

Before release, a second READ COMMITTED transaction locks the current user and role membership and holds relevant permission and assignment rows against revocation. Assignment locks are acquired in deterministic order and use the existing revocation protocol. The current principal, role permissions, identity revisions, capability sets, intervals and revocation state must match the authority used during generation. A changed or expired authority discards the complete buffered response. This check establishes authority through the end of the authorization transaction. Later revocation is enforced on subsequent requests. Dashboard responses are private and use no-store.

### PostgreSQL query-plan evidence

Captured EXPLAIN ANALYZE with buffers on all 16 property-filtered overview queries on isolated PostgreSQL with synthetic populated data. The source tables contained 83 maintenance requests, 52 work orders, 13 vendor engagements, 4 inspections, and 4 finding revisions. Individual query execution times ranged from 0.322 to 2.077 ms. PostgreSQL used existing maintenance, user, role, and vendor indexes where selected, with sequential scans on the smaller relations. This fixture does not establish production latency. The implementation keeps counts in PostgreSQL, returns bounded pages, and adds no indexes or migration.

## Administrator-managed landlord sign-in

Create or invite the landlord in Supabase Auth and confirm their email. On the landlord detail page, enter the Auth user UUID to activate the application profile. The API requires a confirmed identity matching the landlord email and refuses to take over an existing application account. Configure the server-only Supabase service-role key for identity verification.

Revoke sign-in when access ends. This blocks authentication to the application and invalidates existing landlord financial grants while preserving the landlord and account history. Supabase credentials and sessions remain managed separately by the administrator. Before restoring access, verify the returning landlord and review and revoke old sessions through the identity provider where applicable. Restore sign-in through the landlord detail page after those checks. Financial grants stay invalidated, and financial feature flags retain their existing settings.
