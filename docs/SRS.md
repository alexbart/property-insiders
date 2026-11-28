# Software Requirements Specification

## Project: Property Insiders Commercial Agency Ltd.

### 1. Introduction

#### 1.1 Purpose
This document specifies the software requirements for the Property Insiders platform, beginning with Milestone 001: Project Foundation.

#### 1.2 Scope
Milestone 001 establishes the technical foundation: monorepo structure, frontend and backend applications, database configuration, audit logging infrastructure, CI/CD pipeline, and deployment configuration.

#### 1.3 Definitions
- **API**: Application Programming Interface
- **BRD**: Business Requirements Document
- **CI**: Continuous Integration
- **CRUD**: Create, Read, Update, Delete
- **DB**: Database
- **JWT**: JSON Web Token
- **M-Pesa**: Mobile money service (Kenya)
- **OpenAPI**: API specification standard
- **SRS**: Software Requirements Specification
- **SSR**: Server-Side Rendering
- **UI**: User Interface

### 2. System Architecture

#### 2.1 High-Level Architecture
```
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│   Frontend      │────▶│   Backend       │────▶│   PostgreSQL    │
│   (React/Vite)  │     │   (Express)     │     │   (Prisma)      │
└─────────────────┘     └─────────────────┘     └─────────────────┘
                              │
                              ▼
                       ┌─────────────────┐
                       │   Audit Log     │
                       │   (Append-only) │
                       └─────────────────┘
```

#### 2.2 Technology Stack
| Layer | Technology | Version |
|-------|------------|---------|
| Runtime | Node.js | 22 LTS |
| Package Manager | pnpm | 9.x |
| Frontend Framework | React | 18.x |
| Build Tool | Vite | 5.x |
| Styling | Tailwind CSS | 3.x |
| Backend Framework | Express | 4.x |
| Database | PostgreSQL | 16.x |
| ORM | Prisma | 5.x |
| Validation | Zod | 3.x |
| Logging | Pino | 9.x |
| API Docs | Swagger/OpenAPI | 3.0 |
| Testing | Vitest + Supertest | 1.x + 6.x |
| Linting | ESLint | 8.x |
| Formatting | Prettier | 3.x |
| CI/CD | GitHub Actions | - |
| Deployment | Vercel | - |

### 3. Backend Requirements

#### 3.1 Application Bootstrap (`packages/backend/src/app.ts`)
- Create Express application instance
- Configure middleware stack (CORS, JSON parsing, request ID, logging)
- Register routes
- Centralized error handler
- 404 handler
- Export app for testing (no server listening)

#### 3.2 Server Bootstrap (`packages/backend/src/server.ts`)
- Import app from bootstrap
- Validate environment variables on startup
- Connect to database (Prisma)
- Start HTTP server
- Graceful shutdown (SIGTERM, SIGINT)
- Handle startup failures

#### 3.3 Middleware
##### 3.3.1 Request ID Middleware
- Generate UUID v4 for each request
- Attach to `request.id`
- Include in response headers (`X-Request-ID`)
- Include in all log entries

##### 3.3.2 Structured Logging (Pino)
- JSON output
- Log levels: trace, debug, info, warn, error, fatal
- Redact sensitive fields (passwords, tokens, secrets)
- Include request ID, timestamp, level, message
- Pretty print in development

##### 3.3.3 Error Handling
- Centralized error handler (last middleware)
- Distinguish operational vs programmer errors
- HTTP status codes: 400, 401, 403, 404, 409, 422, 500
- No stack traces in production
- Structured error response format

##### 3.3.4 Not Found Handler
- Catch unmatched routes
- Return 404 with consistent error format

#### 3.4 Environment Configuration (`packages/backend/src/config/env.ts`)
- Validate required environment variables at startup
- Use Zod schema for validation
- Fail fast with clear messages
- Export typed config object

Required variables:
- `NODE_ENV` (development|production|test)
- `PORT` (default: 3001)
- `DATABASE_URL` (PostgreSQL connection string)
- `LOG_LEVEL` (default: info)
- `CORS_ORIGIN` (frontend URL)

#### 3.5 Health Routes (`packages/backend/src/routes/health.ts`)
- `GET /health` - Liveness probe (returns 200 OK)
- `GET /health/ready` - Readiness probe (checks DB connectivity)
- Response format: `{ status: 'ok'|'degraded', checks: {...}, timestamp: ISO8601 }`

#### 3.6 OpenAPI/Swagger Documentation
- Generate OpenAPI 3.0 spec programmatically
- Serve Swagger UI at `/api/docs`
- Serve raw JSON at `/api/openapi.json`
- Document health endpoints and API conventions
- Include in CI validation

#### 3.7 Database Layer (`packages/backend/prisma/`)
- Prisma Client singleton
- Connection management
- Migration workflow (prisma migrate)
- Database readiness check for health endpoint

#### 3.8 Audit Module
##### 3.8.1 Prisma Schema (`audit` model)
```prisma
model AuditLog {
  id        String   @id @default(cuid())
  requestId String   @index
  userId    String?  @index
  actorType ActorType @default(SYSTEM)
  action    String
  entity    String
  entityId  String?  @index
  oldValues Json?
  newValues Json?
  metadata  Json?
  createdAt DateTime @default(now()) @index
}

enum ActorType {
  USER
  SYSTEM
  ANONYMOUS
}
```

##### 3.8.2 Audit Service (`packages/backend/src/modules/audit/audit.service.ts`)
- `log(params: AuditLogParams): Promise<AuditLog>`
- `logInTransaction(tx: PrismaTransactionClient, params: AuditLogParams): Promise<AuditLog>`
- Accepts: requestId, userId, actorType, action, entity, entityId, oldValues, newValues, metadata
- Redacts secrets in values
- Append-only (no update/delete methods exposed)

##### 3.8.3 Audit Types (`packages/backend/src/modules/audit/audit.types.ts`)
- TypeScript interfaces for audit parameters and records
- Zod schemas for validation

### 4. Frontend Requirements

#### 4.1 Application Structure (`packages/frontend/`)
- Vite + React + TypeScript
- Tailwind CSS for styling
- Feature-based module organization
- Path aliases (`@/`, `@/components`, `@/features`, `@/lib`, `@/hooks`)

#### 4.2 Entry Point (`src/main.tsx`)
- React 18 createRoot
- Router provider
- Global styles (Tailwind directives)
- Error boundary

#### 4.3 Routing (`src/routes/`)
- React Router v6
- Route configuration with lazy loading
- Layout routes
- 404 page

#### 4.4 UI Components (`src/components/ui/`)
- Reusable primitive components
- Button, Input, Card, Badge, Alert, Spinner, Modal
- Consistent design tokens
- TypeScript props with strict typing

#### 4.5 Feature Modules (`src/features/`)
- Feature-based organization
- Each feature: components, hooks, api, types
- Example: `health` feature for health check display

#### 4.6 API Client (`src/lib/api/`)
- Axios or fetch wrapper
- Base URL from environment
- Request/response interceptors
- Request ID propagation
- Error handling with typed responses
- Token management (future auth)

#### 4.7 Design Tokens (`src/lib/design-tokens/`)
- Colors (provisional red/blue placeholders)
- Spacing, typography, border radius
- Shadows, transitions
- Export as CSS variables and TypeScript objects

#### 4.8 State Conventions
- Loading states (skeleton, spinner)
- Error states (user-friendly messages)
- Empty states (illustrations + actions)
- Consistent patterns across features

#### 4.9 Branding
- Temporary placeholder logo
- Provisional colors: Red (#DC2626), Blue (#2563EB)
- Clear documentation that these are placeholders

### 5. Database Requirements

#### 5.1 Prisma Configuration
- `prisma/schema.prisma` with audit model
- Generator: prisma-client-js
- Provider: postgresql
- Database URL from environment

#### 5.2 Migration Workflow
- `pnpm db:migrate` - Create and apply migrations
- `pnpm db:migrate:deploy` - Apply in CI/production
- `pnpm db:generate` - Regenerate Prisma Client
- `pnpm db:studio` - Open Prisma Studio
- Migration files committed to repository

#### 5.3 Local Development
- Docker Compose for PostgreSQL (optional)
- `.env.example` with all required variables
- Clear setup instructions in README

### 6. Audit Logging Specification

#### 6.1 Audit Event Contract
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| id | string (cuid) | Yes | Unique identifier |
| requestId | string (uuid) | Yes | Correlates with HTTP request |
| userId | string? | No | Authenticated user ID |
| actorType | enum | Yes | USER, SYSTEM, ANONYMOUS |
| action | string | Yes | e.g., CREATE, UPDATE, DELETE, LOGIN |
| entity | string | Yes | e.g., Property, Lease, User |
| entityId | string? | No | Target entity ID |
| oldValues | JSON? | No | Previous state (redacted) |
| newValues | JSON? | No | New state (redacted) |
| metadata | JSON? | No | Additional context |
| createdAt | DateTime | Yes | Timestamp |

#### 6.2 Secret Redaction
Fields to redact (case-insensitive):
- password, secret, token, key, apiKey, accessToken, refreshToken
- creditCard, cvv, ssn, nationalId
- Any field containing "secret" or "password"

#### 6.3 Transaction Compatibility
- Audit records created within same transaction as business operation
- If business transaction rolls back, audit rolls back
- Service accepts Prisma transaction client

#### 6.4 Append-Only Guarantee
- No UPDATE/DELETE methods in audit service
- Database-level: no policies needed in MVP, enforced by service interface
- Future: Row-level security, immutable tables

### 7. API Conventions

#### 7.1 Response Format
```typescript
// Success
{ data: T, meta?: { requestId: string } }

// Error
{ error: { code: string, message: string, details?: any, requestId: string } }
```

#### 7.2 HTTP Status Codes
- 200: Success
- 201: Created
- 400: Bad Request (validation)
- 401: Unauthorized
- 403: Forbidden
- 404: Not Found
- 409: Conflict
- 422: Unprocessable Entity (semantic validation)
- 500: Internal Server Error

#### 7.3 Headers
- `X-Request-ID`: Request correlation ID
- `Content-Type: application/json`

### 8. Testing Requirements

#### 8.1 Backend Tests (`packages/backend/tests/`)
- Application startup test
- Health endpoint tests (liveness, readiness)
- Error handling tests
- Request ID middleware test
- Environment validation test
- OpenAPI document availability and validity
- Database readiness behavior
- Audit record persistence test
- Audit transaction rollback test

#### 8.2 Frontend Tests (`packages/frontend/tests/`)
- Component rendering tests
- API client tests
- Routing tests

#### 8.3 Test Configuration
- Vitest for unit/integration tests
- Supertest for HTTP testing
- Test database (separate from dev)
- No production credentials in tests

### 9. CI/CD Pipeline (GitHub Actions)

#### 9.1 Workflow: `ci.yml`
Triggers: push to main, pull requests
Jobs:
1. **install** - pnpm install --frozen-lockfile
2. **lint** - pnpm lint (frontend + backend)
3. **typecheck** - pnpm typecheck (frontend + backend)
4. **test** - pnpm test (frontend + backend)
5. **build** - pnpm build (frontend + backend)
6. **openapi-validate** - Validate OpenAPI spec

#### 9.2 Workflow: `deploy-preview.yml`
Triggers: pull requests
- Deploy to Vercel preview
- Comment PR with preview URL

#### 9.3 Workflow: `deploy-production.yml`
Triggers: push to main
- Deploy to Vercel production
- Require approval

### 10. Vercel Deployment Configuration

#### 10.1 Frontend (`vercel.json` in frontend)
- Build command: `pnpm build`
- Output directory: `dist`
- Framework: Vite
- SPA routing fallback

#### 10.2 Backend (`vercel.json` in backend)
- Build command: `pnpm build`
- Output directory: `dist`
- Serverless function configuration
- Max duration: 30s

#### 10.3 Environment Variables
- Separate preview/production environments
- No production secrets in preview
- Documented in `.env.example` and deployment docs

### 11. Project Structure

```
property-insiders/
├── docs/
│   ├── BRD.md
│   ├── SRS.md
│   ├── ADRs.md
│   └── milestones/
│       └── 001-project-foundation.md
├── packages/
│   ├── frontend/
│   │   ├── src/
│   │   │   ├── main.tsx
│   │   │   ├── App.tsx
│   │   │   ├── routes/
│   │   │   ├── components/
│   │   │   │   └── ui/
│   │   │   ├── features/
│   │   │   ├── lib/
│   │   │   │   ├── api/
│   │   │   │   └── design-tokens/
│   │   │   └── hooks/
│   │   ├── tests/
│   │   ├── index.html
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── vite.config.ts
│   │   ├── tailwind.config.js
│   │   ├── postcss.config.js
│   │   ├── vercel.json
│   │   └── .env.example
│   └── backend/
│       ├── src/
│       │   ├── app.ts
│       │   ├── server.ts
│       │   ├── config/
│       │   │   └── env.ts
│       │   ├── middleware/
│       │   │   ├── request-id.ts
│       │   │   ├── logger.ts
│       │   │   ├── error-handler.ts
│       │   │   └── not-found.ts
│       │   ├── routes/
│       │   │   ├── health.ts
│       │   │   └── openapi.ts
│       │   ├── modules/
│       │   │   └── audit/
│       │   │       ├── audit.types.ts
│       │   │       ├── audit.service.ts
│       │   │       └── audit.router.ts
│       │   └── lib/
│       │       └── prisma.ts
│       ├── prisma/
│       │   └── schema.prisma
│       ├── tests/
│       ├── package.json
│       ├── tsconfig.json
│       ├── vercel.json
│       └── .env.example
├── package.json (root)
├── pnpm-workspace.yaml
├── .nvmrc
├── .npmrc
├── .gitignore
├── .eslintrc.cjs
├── .prettierrc
├── README.md
└── turbo.json (optional)
```

### 12. Milestone 001 Acceptance Criteria

- [ ] Clean install: `pnpm install` succeeds
- [ ] Frontend build: `pnpm --filter frontend build` succeeds
- [ ] Backend build: `pnpm --filter backend build` succeeds
- [ ] TypeScript: `pnpm typecheck` passes (strict mode)
- [ ] Linting: `pnpm lint` passes
- [ ] Tests: `pnpm test` passes (all tests)
- [ ] Prisma: `pnpm db:generate` and migration workflow verified
- [ ] Swagger UI: Accessible at `/api/docs`
- [ ] OpenAPI JSON: Accessible and valid at `/api/openapi.json`
- [ ] Health endpoints: `/health` and `/health/ready` return 200
- [ ] Audit: Persistence and transaction rollback tested
- [ ] GitHub Actions: CI workflow passes
- [ ] Vercel: Preview deployment verified
- [ ] Documentation: All required docs complete