# Database Setup and Migration Guide

## Overview

Property Insiders uses PostgreSQL 16 with Prisma ORM for database management. This guide covers local development, migration workflow, and production deployment.

## Prerequisites

- PostgreSQL 16+
- Node.js 22 LTS
- pnpm 9+

## Local Development Setup

### Option 1: Native PostgreSQL Installation

#### macOS (Homebrew)

```bash
brew install postgresql@16
brew services start postgresql@16
createdb property_insiders
```

#### Linux (Ubuntu/Debian)

```bash
sudo apt update
sudo apt install postgresql-16 postgresql-client-16
sudo systemctl start postgresql
sudo -u postgres createdb property_insiders
sudo -u postgres psql -c "CREATE USER postgres WITH PASSWORD 'postgres'; ALTER USER postgres WITH SUPERUSER;"
```

#### Windows

Download from [postgresql.org](https://www.postgresql.org/download/windows/) and follow installer.

### Option 2: Docker (Recommended for Consistency)

```bash
# Start database
docker run -d \
  --name property-insiders-db \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=property_insiders \
  -p 5432:5432 \
  -v property-insiders-db-data:/var/lib/postgresql/data \
  postgres:16

# Stop database
docker stop property-insiders-db

# Remove database (⚠️ destroys data)
docker rm -v property-insiders-db
```

### Option 3: Docker Compose

Create `docker-compose.yml` in project root:

```yaml
version: '3.8'

services:
  db:
    image: postgres:16
    container_name: property-insiders-db
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: property_insiders
    ports:
      - "5432:5432"
    volumes:
      - postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 5s
      timeout: 5s
      retries: 5

volumes:
  postgres_data:
```

Start with: `docker-compose up -d`

## Database Configuration

### Connection String Format

```
postgresql://[user[:password]@][netloc][:port][/dbname][?param1=value1&...]
```

### Local Development

```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/property_insiders?schema=public"
```

### Production (with SSL)

```env
DATABASE_URL="postgresql://user:pass@host:5432/db?sslmode=require&schema=public"
```

### Connection Parameters

| Parameter | Description | Recommended |
|-----------|-------------|-------------|
| `sslmode` | SSL mode | `require` (prod), `disable` (dev) |
| `schema` | Default schema | `public` |
| `connection_limit` | Pool size | `10` (serverless) |
| `pool_timeout` | Pool wait timeout | `20` seconds |

## Prisma Commands

### Generate Prisma Client

```bash
pnpm db:generate
# Or directly
cd packages/backend && pnpm prisma generate
```

### Create Migration

```bash
pnpm db:migrate
# Or with name
cd packages/backend && pnpm prisma migrate dev --name add_user_table
```

### Apply Migrations (Production)

```bash
pnpm db:migrate:deploy
```

### Push Schema (Development Only)

```bash
pnpm db:push
```

### Open Prisma Studio

```bash
pnpm db:studio
```

### Reset Database

```bash
# ⚠️ Destroys all data
pnpm db:migrate reset
```

## Migration Workflow

### Development Workflow

1. Modify `prisma/schema.prisma`
2. Run `pnpm db:migrate` (creates migration + applies)
3. Commit migration files to repository
4. Team members pull and run `pnpm db:migrate:deploy`

### Example: Adding a New Model

1. Edit `packages/backend/prisma/schema.prisma`:

```prisma
model User {
  id        String   @id @default(cuid())
  email     String   @unique
  name      String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}
```

2. Create migration:

```bash
pnpm db:migrate
# Enter migration name: "add_user_model"
```

3. Generated migration in `prisma/migrations/`:

```
prisma/migrations/
└── 20260115103000_add_user_model/
    └── migration.sql
```

4. Commit:

```bash
git add prisma/migrations/
git commit -m "feat: add user model"
```

### Production Deployment

```bash
# On deployment server / CI
pnpm db:migrate:deploy
```

This applies all pending migrations without creating new ones.

## Schema Design Guidelines

### Naming Conventions

| Element | Convention | Example |
|---------|------------|---------|
| Models | PascalCase, singular | `User`, `Property` |
| Fields | camelCase | `firstName`, `createdAt` |
| Relations | camelCase, descriptive | `property`, `landlord` |
| Enums | PascalCase, singular | `ActorType`, `PropertyType` |
| Indexes | `@@index([field1, field2])` | - |

### Required Fields

Every model should include:

```prisma
model Example {
  id        String   @id @default(cuid())
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  // ... other fields
}
```

### Soft Deletes (Future)

```prisma
model Example {
  // ...
  deletedAt DateTime?
  @@index([deletedAt])
}
```

### Audit Trail

All data modifications should create audit records via the AuditService.

## Database Seeding (Future)

```bash
# Create seed file
touch packages/backend/prisma/seed.ts

# Run seed
pnpm prisma db seed
```

## Backup and Restore

### Backup

```bash
# Full backup
pg_dump -h localhost -U postgres property_insiders > backup.sql

# Compressed
pg_dump -h localhost -U postgres property_insiders | gzip > backup.sql.gz
```

### Restore

```bash
# From SQL
psql -h localhost -U postgres property_insiders < backup.sql

# From compressed
gunzip -c backup.sql.gz | psql -h localhost -U postgres property_insiders
```

## Performance Optimization

### Indexes

Add indexes for frequently queried fields:

```prisma
model Property {
  // ...
  @@index([landlordId])
  @@index([status, createdAt])
}
```

### Connection Pooling

For serverless (Vercel), use external pooler:

```env
DATABASE_URL="postgresql://user:pass@pooler.host:5432/db?pgbouncer=true&connection_limit=1"
```

### Query Optimization

- Use `select` to fetch only needed fields
- Use `include` for relations judiciously
- Avoid N+1 queries with proper includes

## Troubleshooting

### Common Errors

| Error | Cause | Solution |
|-------|-------|----------|
| `P1001` | Can't reach database | Check host, port, firewall |
| `P1003` | Database doesn't exist | Create database |
| `P2002` | Unique constraint violation | Handle duplicate data |
| `P2003` | Foreign key violation | Check related records exist |
| `P2025` | Record not found | Handle missing records |

### Migration Issues

```bash
# Mark migration as applied (if manually applied)
pnpm prisma migrate resolve --applied "migration_name"

# Baseline existing database
pnpm prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > baseline.sql
```

### Connection Issues

```bash
# Test connection
psql "postgresql://postgres:postgres@localhost:5432/property_insiders"

# Check PostgreSQL logs
tail -f /usr/local/var/log/postgresql@16.log  # macOS
sudo tail -f /var/log/postgresql/postgresql-16-main.log  # Linux
```

## Monitoring

### Health Checks

The `/health/ready` endpoint verifies database connectivity:

```bash
curl http://localhost:3001/api/health/ready
```

### Metrics to Monitor

- Connection count
- Query latency
- Cache hit ratio
- Disk usage
- Replication lag (if applicable)

## Security

### Access Control

- Use dedicated database users per environment
- Grant minimal required permissions
- Enable row-level security for multi-tenancy (future)

### Encryption

- TLS for connections (`sslmode=require`)
- Encrypt backups at rest
- Use secrets manager for credentials

### Auditing

All data changes are logged via the AuditService. See [SRS](SRS.md#6-audit-logging-specification).