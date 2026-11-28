# Milestone 001: Project Foundation

## Overview
Establish the complete technical foundation for the Property Insiders platform including monorepo structure, frontend and backend applications, database configuration, audit logging infrastructure, CI/CD pipeline, and deployment configuration.

## Scope

### In Scope
- pnpm workspace with frontend and backend packages
- TypeScript configuration (strict mode)
- ESLint + Prettier configuration
- Backend: Express app with bootstrap, server, middleware, routing
- Backend: Health endpoints (/health, /health/ready)
- Backend: Request ID middleware
- Backend: Structured logging (Pino) with redaction
- Backend: Centralized error handling
- Backend: Environment validation (Zod)
- Backend: OpenAPI/Swagger documentation (/api/docs, /api/openapi.json)
- Backend: Prisma + PostgreSQL configuration
- Backend: Audit model and transaction-compatible audit service
- Backend: Graceful shutdown
- Frontend: React + Vite + Tailwind CSS
- Frontend: Routing foundation (React Router)
- Frontend: Reusable UI component library
- Frontend: Feature-based module organization
- Frontend: API client foundation
- Frontend: Design tokens (provisional colors)
- Frontend: Loading/error/empty state conventions
- Tests: Startup, health, error handling, request ID, env validation, OpenAPI, DB readiness, audit persistence, audit rollback
- GitHub Actions CI pipeline
- Vercel deployment configuration
- Documentation (README, dev instructions, env reference, deployment)

### Out of Scope
- Property registration
- Landlord registration
- Tenant registration
- Lease management
- Rent collection
- Penalty calculations
- M-Pesa integration
- Maintenance workflows
- Vacation notices
- Brokerage listings
- Authentication/Authorization
- Administrative CRUD modules
- Microservices, Redis, message brokers

## Deliverables

### 1. Repository Structure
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
│   └── backend/
├── package.json
├── pnpm-workspace.yaml
├── .nvmrc
├── .npmrc
├── .gitignore
├── .eslintrc.cjs
├── .prettierrc
├── README.md
└── turbo.json
```

### 2. Backend Package (`packages/backend/`)
- `src/app.ts` - Express app bootstrap
- `src/server.ts` - Server bootstrap
- `src/config/env.ts` - Environment validation
- `src/middleware/` - Request ID, logger, error handler, not found
- `src/routes/` - Health, OpenAPI
- `src/modules/audit/` - Types, service, router
- `src/lib/prisma.ts` - Prisma client singleton
- `prisma/schema.prisma` - Audit model
- `tests/` - All backend tests
- `package.json`, `tsconfig.json`, `vercel.json`, `.env.example`

### 3. Frontend Package (`packages/frontend/`)
- `src/main.tsx` - Entry point
- `src/App.tsx` - Root component
- `src/routes/` - Router configuration
- `src/components/ui/` - Button, Input, Card, Badge, Alert, Spinner, Modal
- `src/features/` - Feature modules (health)
- `src/lib/api/` - API client
- `src/lib/design-tokens/` - Colors, spacing, typography
- `src/hooks/` - Custom hooks
- `tests/` - Frontend tests
- `index.html`, `package.json`, `tsconfig.json`, `vite.config.ts`, `tailwind.config.js`, `postcss.config.js`, `vercel.json`, `.env.example`

### 4. Configuration Files
- Root `package.json` with workspace scripts
- `pnpm-workspace.yaml`
- `.nvmrc` (Node 22)
- `.npmrc` (pnpm settings)
- `.gitignore`
- `.eslintrc.cjs` (shared config)
- `.prettierrc`
- `turbo.json` (optional, for Turborepo)

### 5. CI/CD
- `.github/workflows/ci.yml` - Main CI pipeline
- `.github/workflows/deploy-preview.yml` - Preview deployments
- `.github/workflows/deploy-production.yml` - Production deployments

### 6. Documentation
- `README.md` - Project overview, quick start
- `docs/development.md` - Local development instructions
- `docs/environment.md` - Environment variable reference
- `docs/database.md` - Database setup and migration instructions
- `docs/testing.md` - Testing instructions
- `docs/api-docs.md` - API documentation instructions
- `docs/deployment.md` - Deployment instructions
- `docs/milestones/001-acceptance-report.md` - Acceptance report

## Tasks

### Phase 1: Project Setup
- [ ] Create directory structure
- [ ] Create root package.json with workspace scripts
- [ ] Create pnpm-workspace.yaml
- [ ] Create .nvmrc, .npmrc, .gitignore
- [ ] Create shared ESLint and Prettier configs
- [ ] Initialize Git repository

### Phase 2: Backend Implementation
- [ ] Create backend package.json with dependencies
- [ ] Create backend tsconfig.json
- [ ] Create backend .env.example
- [ ] Create Prisma schema with audit model
- [ ] Implement config/env.ts with Zod validation
- [ ] Implement lib/prisma.ts singleton
- [ ] Implement middleware/request-id.ts
- [ ] Implement middleware/logger.ts (Pino)
- [ ] Implement middleware/error-handler.ts
- [ ] Implement middleware/not-found.ts
- [ ] Implement routes/health.ts
- [ ] Implement routes/openapi.ts (Swagger UI + JSON)
- [ ] Implement modules/audit/audit.types.ts
- [ ] Implement modules/audit/audit.service.ts
- [ ] Implement modules/audit/audit.router.ts
- [ ] Implement app.ts (Express bootstrap)
- [ ] Implement server.ts (Server bootstrap + graceful shutdown)
- [ ] Create vercel.json for backend
- [ ] Write backend tests

### Phase 3: Frontend Implementation
- [ ] Create frontend package.json with dependencies
- [ ] Create frontend tsconfig.json
- [ ] Create frontend .env.example
- [ ] Create vite.config.ts
- [ ] Create tailwind.config.js, postcss.config.js
- [ ] Create index.html
- [ ] Create src/main.tsx (entry point)
- [ ] Create src/App.tsx
- [ ] Create src/routes/router.tsx
- [ ] Create src/components/ui/ (Button, Input, Card, Badge, Alert, Spinner, Modal)
- [ ] Create src/features/health/ (components, api, types)
- [ ] Create src/lib/api/client.ts
- [ ] Create src/lib/design-tokens/ (colors, spacing, typography)
- [ ] Create src/hooks/ (useApi, useLoading, etc.)
- [ ] Create vercel.json for frontend
- [ ] Write frontend tests

### Phase 4: Testing & CI/CD
- [ ] Configure Vitest for both packages
- [ ] Write backend tests (startup, health, error, request-id, env, openapi, db, audit)
- [ ] Write frontend tests (components, api client, routing)
- [ ] Create GitHub Actions CI workflow
- [ ] Create GitHub Actions deploy workflows
- [ ] Run CI pipeline locally (act or push to trigger)

### Phase 5: Deployment & Documentation
- [ ] Configure Vercel projects (frontend + backend)
- [ ] Deploy preview and verify
- [ ] Write all documentation files
- [ ] Create acceptance report
- [ ] Final verification of all acceptance criteria

## Acceptance Criteria

### Technical Verification
- [ ] `pnpm install` completes successfully from clean checkout
- [ ] `pnpm --filter frontend build` completes successfully
- [ ] `pnpm --filter backend build` completes successfully
- [ ] `pnpm typecheck` passes (zero errors)
- [ ] `pnpm lint` passes (zero errors)
- [ ] `pnpm test` passes (all tests green)
- [ ] `pnpm db:generate` completes successfully
- [ ] `pnpm db:migrate` creates and applies migration
- [ ] Swagger UI accessible at `http://localhost:3001/api/docs`
- [ ] OpenAPI JSON accessible and valid at `http://localhost:3001/api/openapi.json`
- [ ] `GET /health` returns 200 with `{ status: 'ok' }`
- [ ] `GET /health/ready` returns 200 with DB check
- [ ] Audit persistence test passes
- [ ] Audit transaction rollback test passes
- [ ] GitHub Actions CI workflow passes
- [ ] Vercel preview deployment succeeds

### Documentation Verification
- [ ] README.md exists and is accurate
- [ ] Local development instructions work
- [ ] Environment variable reference complete
- [ ] Database setup instructions work
- [ ] Migration instructions work
- [ ] Testing instructions work
- [ ] API documentation instructions work
- [ ] Deployment instructions work
- [ ] Acceptance report completed

## Dependencies

### Backend Production Dependencies
- express: ^4.18.2
- @prisma/client: ^5.7.0
- zod: ^3.22.4
- pino: ^8.17.2
- pino-pretty: ^10.3.1
- cors: ^2.8.5
- helmet: ^7.1.0
- compression: ^1.7.4
- uuid: ^9.0.1
- swagger-ui-express: ^5.0.0
- yamljs: ^0.3.0
- @anatine/zod-openapi: ^2.0.0 (or similar for OpenAPI generation)

### Backend Development Dependencies
- typescript: ^5.3.3
- @types/node: ^20.10.6
- @types/express: ^4.17.21
- @types/cors: ^2.8.17
- @types/compression: ^1.7.5
- @types/uuid: ^9.0.7
- @types/swagger-ui-express: ^4.1.6
- @types/yamljs: ^0.2.31
- prisma: ^5.7.0
- vitest: ^1.1.0
- supertest: ^6.3.3
- @types/supertest: ^6.0.2
- tsx: ^4.7.0 (for running TypeScript directly)
- eslint: ^8.56.0
- @typescript-eslint/eslint-plugin: ^6.19.0
- @typescript-eslint/parser: ^6.19.0

### Frontend Production Dependencies
- react: ^18.2.0
- react-dom: ^18.2.0
- react-router-dom: ^6.21.1
- axios: ^1.6.3
- clsx: ^2.1.0
- tailwind-merge: ^2.2.0

### Frontend Development Dependencies
- typescript: ^5.3.3
- @types/react: ^18.2.48
- @types/react-dom: ^18.2.18
- vite: ^5.0.11
- @vitejs/plugin-react: ^4.2.1
- tailwindcss: ^3.4.1
- postcss: ^8.4.33
- autoprefixer: ^10.4.17
- vitest: ^1.1.0
- @testing-library/react: ^14.1.2
- @testing-library/jest-dom: ^6.2.0
- jsdom: ^23.2.0
- eslint: ^8.56.0
- @typescript-eslint/eslint-plugin: ^6.19.0
- @typescript-eslint/parser: ^6.19.0
- eslint-plugin-react-hooks: ^4.6.0
- eslint-plugin-react-refresh: ^0.4.5

## Timeline Estimate
- Phase 1: Project Setup - 1 day
- Phase 2: Backend Implementation - 3 days
- Phase 3: Frontend Implementation - 2 days
- Phase 4: Testing & CI/CD - 2 days
- Phase 5: Deployment & Documentation - 1 day
- **Total: ~9 days**

## Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Prisma/PostgreSQL connection issues in CI | Medium | High | Use testcontainers or separate test DB |
| Vercel serverless function limits | Medium | Medium | Keep functions small, optimize bundle |
| TypeScript strict mode errors | High | Low | Fix incrementally, use type assertions sparingly |
| OpenAPI generation complexity | Medium | Medium | Use established library, start simple |
| Audit transaction rollback testing | Medium | High | Use Prisma transaction API correctly |

## Success Metrics
- Zero critical bugs in foundation
- All CI checks pass on first merge
- Preview deployment accessible
- Documentation enables new developer onboarding in < 30 minutes
- Test coverage > 80% for foundation code

## Sign-Off
- [ ] Technical Lead approval
- [ ] Product Owner approval
- [ ] DevOps approval (CI/CD, deployment)
- [ ] QA approval (test strategy)