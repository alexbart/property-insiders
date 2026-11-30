# Property Insiders

Commercial property management platform for Property Insiders Commercial Agency Ltd.

## Overview

Property Insiders is a modern property management platform built with a focus on type safety, developer experience, and operational excellence. This repository contains the complete monorepo structure with frontend and backend applications.

## Technology Stack

- **Runtime**: Node.js 22 LTS
- **Package Manager**: pnpm 9 (workspaces)
- **Frontend**: React 18, Vite 5, TypeScript, Tailwind CSS
- **Backend**: Express 4, TypeScript, Prisma ORM
- **Database**: PostgreSQL 16
- **Validation**: Zod
- **Logging**: Pino
- **API Documentation**: OpenAPI 3.0 / Swagger UI
- **Testing**: Vitest, Supertest, Testing Library
- **CI/CD**: GitHub Actions
- **Deployment**: Vercel

## Project Structure

```
property-insiders/
├── docs/                    # Documentation
│   ├── BRD.md              # Business Requirements Document
│   ├── SRS.md              # Software Requirements Specification
│   ├── ADRs.md             # Architecture Decision Records
│   └── milestones/         # Milestone specifications
├── packages/
│   ├── frontend/           # React frontend application
│   └── backend/            # Express backend API
├── .github/workflows/      # GitHub Actions CI/CD
├── package.json            # Root workspace configuration
├── pnpm-workspace.yaml     # pnpm workspace definition
├── tsconfig.base.json      # Shared TypeScript config
├── .eslintrc.cjs           # Shared ESLint config
├── .prettierrc             # Shared Prettier config
└── README.md               # This file
```

## Quick Start

### Prerequisites

- Node.js 22 LTS (use `nvm use` or `.nvmrc`)
- pnpm 9 (`corepack enable pnpm`)
- PostgreSQL 16 (local or Docker)

### Installation

```bash
# Clone the repository
git clone <repository-url>
cd property-insiders

# Install dependencies
pnpm install

# Set up environment variables
cp packages/backend/.env.example packages/backend/.env
cp packages/frontend/.env.example packages/frontend/.env

# Generate Prisma Client
pnpm db:generate

# Run database migrations
pnpm db:migrate

# Start development servers
pnpm dev
```

### Development URLs

- Frontend: http://localhost:5173
- Backend API: http://localhost:3001/v1/api
- Health Check: http://localhost:3001/v1/api/health
- API Docs: http://localhost:3001/v1/api/docs
- OpenAPI JSON: http://localhost:3001/v1/api/openapi.json

## Available Scripts

| Command | Description |
|---------|-------------|
| `pnpm dev` | Start both frontend and backend dev servers |
| `pnpm build` | Build both packages for production |
| `pnpm typecheck` | Run TypeScript type checking |
| `pnpm lint` | Run ESLint on both packages |
| `pnpm test` | Run all tests |
| `pnpm test:coverage` | Run tests with coverage |
| `pnpm db:generate` | Generate Prisma Client |
| `pnpm db:migrate` | Create and apply migrations (dev) |
| `pnpm db:migrate:deploy` | Apply migrations (production) |
| `pnpm db:studio` | Open Prisma Studio |
| `pnpm format` | Format code with Prettier |
| `pnpm format:check` | Check code formatting |

## Documentation

- [Development Guide](docs/development.md)
- [Environment Variables](docs/environment.md)
- [Database Setup](docs/database.md)
- [Testing Guide](docs/testing.md)
- [API Documentation](docs/api-docs.md)
- [Deployment Guide](docs/deployment.md)

## Milestone 001: Project Foundation

This milestone establishes the complete technical foundation:

- ✅ Monorepo with pnpm workspaces
- ✅ TypeScript strict mode configuration
- ✅ ESLint + Prettier shared configuration
- ✅ Backend: Express app with middleware, routing, error handling
- ✅ Backend: Health endpoints (/health, /health/ready)
- ✅ Backend: Request ID correlation
- ✅ Backend: Structured logging (Pino) with secret redaction
- ✅ Backend: Environment validation (Zod)
- ✅ Backend: OpenAPI/Swagger documentation
- ✅ Backend: Prisma + PostgreSQL configuration
- ✅ Backend: Audit logging infrastructure (append-only, transactional)
- ✅ Frontend: React + Vite + Tailwind CSS
- ✅ Frontend: Routing, UI component library, design tokens
- ✅ Frontend: API client, loading/error states
- ✅ Comprehensive test suite
- ✅ GitHub Actions CI pipeline
- ✅ Vercel deployment configuration
- ✅ Complete documentation

## Contributing

1. Create a feature branch from `main`
2. Make your changes with conventional commits
3. Run `pnpm typecheck`, `pnpm lint`, and `pnpm test`
4. Submit a pull request

## License

Proprietary - Property Insiders Commercial Agency Ltd.