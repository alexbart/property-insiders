# Architecture Decision Records

## Project: Property Insiders Commercial Agency Ltd.

### ADR-001: Monorepo with pnpm Workspaces

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need to manage frontend and backend in a single repository with shared tooling and configuration.

#### Decision
Use pnpm workspaces with two packages: `frontend` and `backend`.

#### Consequences
- Shared dependencies hoisted to root
- Independent build/test/lint per package
- Atomic commits across frontend/backend
- Simplified CI/CD

---

### ADR-002: Node.js 22 LTS

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need a stable, long-term supported runtime.

#### Decision
Use Node.js 22 LTS (codename "Jod").

#### Consequences
- Native fetch support
- Improved performance
- Extended support until 2027
- `.nvmrc` pins version for developers

---

### ADR-003: TypeScript Strict Mode

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Type safety is critical for maintainability.

#### Decision
Enable `strict: true` in all tsconfig.json files. Avoid `any` unless justified with comment.

#### Consequences
- Catch errors at compile time
- Better IDE support
- Explicit typing required
- May require more upfront typing effort

---

### ADR-004: Express for Backend API

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need a mature, flexible HTTP framework for REST API.

#### Decision
Use Express 4.x with TypeScript.

#### Consequences
- Large ecosystem
- Middleware-based architecture
- Manual route registration (no magic)
- Separate app bootstrap from server listening for testability

---

### ADR-005: React + Vite for Frontend

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need a modern, fast frontend build tool and framework.

#### Decision
React 18 with Vite 5, TypeScript, and Tailwind CSS.

#### Consequences
- Fast HMR
- Optimized production builds
- Component-based architecture
- Tailwind for utility-first styling

---

### ADR-006: PostgreSQL with Prisma ORM

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need a robust relational database with type-safe ORM.

#### Decision
PostgreSQL 16 with Prisma 5.

#### Consequences
- Type-safe database access
- Migration-based schema evolution
- Prisma Client generated from schema
- Connection pooling via Prisma
- No raw SQL in application code (except migrations)

---

### ADR-007: Zod for Runtime Validation

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need runtime validation matching TypeScript types.

#### Decision
Use Zod for all external input validation (env, request bodies, query params).

#### Consequences
- Single source of truth for types and validation
- Parse + validate in one step
- Infer TypeScript types from schemas
- Used for env config, API inputs, audit params

---

### ADR-008: Pino for Structured Logging

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need fast, structured JSON logging with redaction.

#### Decision
Use Pino 9 with pretty-print in development.

#### Consequences
- High performance (low overhead)
- JSON output for log aggregation
- Built-in redaction support
- Child loggers for context
- Compatible with serverless environments

---

### ADR-009: Audit Logging from Day One

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Regulatory and operational requirement for immutable audit trail.

#### Decision
Implement audit logging infrastructure in Milestone 001, before any business entities.

#### Consequences
- Audit model in initial Prisma schema
- Audit service with transaction support
- Append-only by service design
- Secret redaction built-in
- No user-facing CRUD for audit records

---

### ADR-010: OpenAPI/Swagger from Day One

**Date**: 2026-11-28
**Status**: Accepted

#### Context
API documentation must be accurate and versioned with code.

#### Decision
Generate OpenAPI 3.0 spec programmatically, serve Swagger UI and raw JSON.

#### Consequences
- Documentation stays in sync with implementation
- CI validation of spec
- Client generation possible
- Available at `/api/docs` and `/api/openapi.json`

---

### ADR-011: Vercel Deployment (Serverless)

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need scalable, zero-config deployment with preview environments.

#### Decision
Deploy both frontend and backend to Vercel.

#### Consequences
- Serverless functions (no persistent server)
- No local file storage
- No in-memory sessions
- Automatic preview deployments for PRs
- Separate preview/production env vars
- Edge network distribution

---

### ADR-012: GitHub Actions for CI/CD

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need automated testing, linting, building, and deployment.

#### Decision
GitHub Actions workflows for CI and deployment.

#### Consequences
- Integrated with GitHub
- Matrix builds possible
- Reusable workflows
- Free for public repositories
- Vercel integration via GitHub Actions

---

### ADR-013: Vitest + Supertest for Testing

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need fast, modern testing framework compatible with Vite/TypeScript.

#### Decision
Vitest for unit/integration tests, Supertest for HTTP testing.

#### Consequences
- Same config as Vite
- Fast test execution
- TypeScript native
- Jest-compatible API
- Supertest works with Express app instance (no server needed)

---

### ADR-014: ESLint + Prettier

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need consistent code style and error prevention.

#### Decision
ESLint for linting, Prettier for formatting. Shared config at root.

#### Consequences
- Catch bugs early
- Consistent formatting
- Auto-fix on save
- CI enforcement

---

### ADR-015: Feature-Based Frontend Organization

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need scalable frontend architecture.

#### Decision
Organize by feature (`src/features/<feature>/`) with shared UI primitives (`src/components/ui/`).

#### Consequences
- Colocation of related code
- Clear boundaries
- Easy to find feature code
- Shared components reusable

---

### ADR-016: Centralized Error Handling

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need consistent error responses and logging.

#### Decision
Single error-handling middleware, custom error classes, structured error responses.

#### Consequences
- Consistent error format
- Proper HTTP status codes
- No stack traces in production
- Operational vs programmer error distinction

---

### ADR-017: Request ID Correlation

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Need to trace requests across logs and services.

#### Decision
Generate UUID v4 per request, propagate via header and logs.

#### Consequences
- End-to-end traceability
- Debugging correlation
- Included in audit records
- Client can provide for debugging

---

### ADR-018: Environment Validation at Startup

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Fail fast on misconfiguration.

#### Decision
Validate all required env vars at startup using Zod schema.

#### Consequences
- Clear error messages
- No runtime surprises
- Typed config object
- Fails before server listens

---

### ADR-019: Graceful Shutdown

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Handle SIGTERM/SIGINT properly in containerized environments.

#### Decision
Implement graceful shutdown: stop accepting connections, finish requests, close DB.

#### Consequences
- Zero-downtime deployments
- No truncated requests
- Proper resource cleanup
- Works with Vercel serverless (adapted)

---

### ADR-020: No Business Entities in Milestone 001

**Date**: 2026-11-28
**Status**: Accepted

#### Context
Focus on foundation before domain logic.

#### Decision
Only audit model in initial Prisma schema. Business entities in later milestones.

#### Consequences
- Clean foundation
- Audit ready for first business entity
- No premature schema design
- Migration history starts clean