# Local Development Guide

## Prerequisites

### Required Software

| Tool | Version | Installation |
|------|---------|--------------|
| Node.js | 22 LTS | [nvm](https://github.com/nvm-sh/nvm) recommended |
| pnpm | 9.x | `corepack enable pnpm` |
| PostgreSQL | 16.x | [PostgreSQL](https://www.postgresql.org/download/) or Docker |
| Git | Latest | [Git](https://git-scm.com/) |

### Verify Installation

```bash
node --version    # Should be v22.x.x
pnpm --version    # Should be 9.x.x
psql --version    # Should be 16.x
```

## Initial Setup

### 1. Clone Repository

```bash
git clone <repository-url>
cd property-insiders
```

### 2. Install Dependencies

```bash
pnpm install
```

### 3. Environment Configuration

#### Backend

```bash
cp packages/backend/.env.example packages/backend/.env
```

Edit `packages/backend/.env`:

```env
NODE_ENV=development
PORT=3001
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/property_insiders?schema=public"
LOG_LEVEL=debug
CORS_ORIGIN=http://localhost:5173
API_PREFIX=/v1/api
```

#### Frontend

```bash
cp packages/frontend/.env.example packages/frontend/.env
```

Edit `packages/frontend/.env`:

```env
VITE_API_URL=http://localhost:3001/v1/api
VITE_APP_NAME=Property Insiders
VITE_APP_VERSION=0.0.1
```

### 4. Database Setup

#### Option A: Local PostgreSQL

```bash
# Create database
createdb property_insiders

# Or with psql
psql -c "CREATE DATABASE property_insiders;"
```

#### Option B: Docker

```bash
docker run -d \
  --name property-insiders-db \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=property_insiders \
  -p 5432:5432 \
  postgres:16
```

### 5. Initialize Database

```bash
# Generate Prisma Client
pnpm db:generate

# Run migrations
pnpm db:migrate
```

### 6. Start Development Servers

```bash
# Terminal 1: Backend
pnpm --filter backend dev

# Terminal 2: Frontend
pnpm --filter frontend dev

# Or both together
pnpm dev
```

## Development Workflow

### Code Quality

```bash
# Type checking
pnpm typecheck

# Linting
pnpm lint

# Auto-fix linting issues
pnpm lint --fix

# Format code
pnpm format

# Check formatting
pnpm format:check
```

### Database Operations

```bash
# Create new migration
pnpm db:migrate

# Apply pending migrations
pnpm db:migrate:deploy

# Push schema changes (development only)
pnpm db:push

# Open Prisma Studio
pnpm db:studio

# Reset database (⚠️ destroys data)
pnpm db:migrate reset
```

### Testing

```bash
# Run all tests
pnpm test

# Run with coverage
pnpm test:coverage

# Run backend tests only
pnpm --filter backend test

# Run frontend tests only
pnpm --filter frontend test

# Watch mode
pnpm --filter backend test --watch
pnpm --filter frontend test --watch
```

### Git Workflow

```bash
# Create feature branch
git checkout -b feature/your-feature-name

# Make changes with conventional commits
git add .
git commit -m "feat: add new feature"

# Push and create PR
git push origin feature/your-feature-name
```

## Project Structure Details

### Backend (`packages/backend/`)

```
src/
├── app.ts              # Express app factory
├── server.ts           # Server entry point
├── config/
│   └── env.ts          # Environment validation
├── middleware/
│   ├── request-id.ts   # Request correlation
│   ├── logger.ts       # Pino logger
│   ├── error-handler.ts # Centralized errors
│   └── not-found.ts    # 404 handler
├── routes/
│   ├── health.ts       # Health endpoints
│   └── openapi.ts      # Swagger/OpenAPI
├── modules/
│   └── audit/          # Audit logging
│       ├── audit.types.ts
│       ├── audit.service.ts
│       └── audit.router.ts
├── lib/
│   └── prisma.ts       # Prisma client singleton
prisma/
└── schema.prisma       # Database schema
tests/
└── backend.test.ts     # Integration tests
```

### Frontend (`packages/frontend/`)

```
src/
├── main.tsx            # Entry point
├── App.tsx             # Root component
├── routes/
│   └── router.tsx      # Route configuration
├── components/
│   └── ui/             # Reusable UI primitives
├── features/
│   └── health/         # Health feature module
├── lib/
│   ├── api/            # API client
│   └── design-tokens/  # Design system
├── hooks/              # Custom React hooks
styles/
└── index.css           # Global styles (Tailwind)
tests/
└── frontend.test.tsx   # Component tests
public/
└── favicon.svg         # App icon
```

## Debugging

### Backend Logs

Logs are output in JSON format (pretty-printed in development):

```bash
# Follow logs
pnpm --filter backend dev 2>&1 | pino-pretty
```

### Frontend Debugging

- React DevTools browser extension
- Vite HMR in browser console
- Network tab for API calls

### Database Debugging

```bash
# Prisma Studio (visual database browser)
pnpm db:studio

# Direct SQL access
psql postgresql://postgres:postgres@localhost:5432/property_insiders
```

## Common Issues

### Port Already in Use

```bash
# Find process on port 3001
lsof -i :3001
# Kill process
kill -9 <PID>
```

### Database Connection Failed

1. Verify PostgreSQL is running
2. Check `DATABASE_URL` in `.env`
3. Ensure database exists
4. Check firewall/network settings

### Prisma Client Out of Sync

```bash
pnpm db:generate
pnpm db:migrate
```

### Module Resolution Errors

```bash
# Clear caches
pnpm store prune
rm -rf node_modules
pnpm install
```

## VS Code Configuration

### Recommended Extensions

- ESLint
- Prettier
- TypeScript Vue Plugin (Volar)
- Prisma
- Tailwind CSS IntelliSense
- GitHub Actions

### Settings (`.vscode/settings.json`)

```json
{
  "editor.formatOnSave": true,
  "editor.codeActionsOnSave": {
    "source.fixAll.eslint": "explicit"
  },
  "typescript.tsdk": "node_modules/typescript/lib",
  "eslint.validate": ["typescript", "typescriptreact"]
}
```

## Useful Commands Reference

```bash
# Full clean rebuild
pnpm clean && pnpm install && pnpm build

# Check for outdated dependencies
pnpm outdated

# Update dependencies
pnpm update

# Audit dependencies
pnpm audit

# Run specific test file
pnpm --filter backend test tests/backend.test.ts

# Generate API client from OpenAPI (future)
# pnpm generate:api
```
### Sign in with local PostgreSQL or Supabase PostgreSQL

Both environments can use the same Supabase Auth project. Each application database holds its own
profiles and roles. In the backend `.env`, set `DATABASE_URL` to the database you want to view and
set `SUPABASE_URL` and `SUPABASE_ANON_KEY` to the Auth project URL and publishable key. In the
frontend `.env`, use the same project URL and publishable key as `VITE_SUPABASE_URL` and
`VITE_SUPABASE_ANON_KEY`. Keep database credentials and Supabase secret keys server-side.

1. For a new hosted Supabase database, keep the public schema unavailable to browser roles before
   migrating. For tables created by the Supabase `postgres` role, run this in the project's SQL editor
   and verify that newly created application tables are accessible only through the backend:

   ```sql
   ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
     REVOKE ALL ON TABLES FROM anon, authenticated;
   ```

   Review actual grants separately on an existing deployment. Use a direct connection or a
   session-mode pooler for migrations.

2. Apply committed migrations to the selected database using
   `pnpm --filter @property-insiders/backend db:migrate:deploy`.
3. Provision the existing, confirmed Auth account using its UUID and email:

   ```powershell
   pnpm --filter @property-insiders/backend auth:provision <auth-user-uuid> admin@example.com ADMIN
   ```

   The command verifies the identity before assigning the role. With local PostgreSQL, give the
   command a genuine server-side `SUPABASE_SERVICE_ROLE_KEY` or a separate
   `SUPABASE_AUTH_DATABASE_URL` for verified lookup in the same hosted Auth project. The runtime
   login only needs the publishable key.
4. Run `pnpm dev` and sign in at `http://localhost:5173/login`. The API uses
   `http://localhost:3001/v1/api`. The legacy `/api` routes remain available for existing clients.
   Restart the backend after changing the database target.
