# Deployment Guide

## Overview

Property Insiders is deployed to Vercel with separate frontend and backend projects. This guide covers configuration, deployment process, and environment management.

## Architecture

```
┌─────────────────┐     ┌─────────────────┐
│   Vercel        │     │   Vercel        │
│   Frontend      │────▶│   Backend       │
│   (Static +     │     │   (Serverless   │
│   Edge Functions)     │   Functions)    │
└─────────────────┘     └─────────────────┘
                              │
                              ▼
                       ┌─────────────────┐
                       │   PostgreSQL    │
                       │   (Managed)     │
                       └─────────────────┘
```

## Prerequisites

- Vercel account
- GitHub repository connected to Vercel
- PostgreSQL database (Neon, Supabase, Railway, or self-hosted)
- Domain name (optional)

## Vercel Project Setup

### 1. Create Frontend Project

1. Go to Vercel Dashboard → Add New → Project
2. Import GitHub repository
3. Configure:
   - **Framework Preset**: Vite
   - **Root Directory**: `packages/frontend`
   - **Build Command**: `pnpm build`
   - **Output Directory**: `dist`
   - **Install Command**: `pnpm install`

4. Environment Variables:
   ```
   VITE_API_URL=https://api.yourdomain.com/v1/api
   ```

### 2. Create Backend Project

1. Go to Vercel Dashboard → Add New → Project
2. Import same GitHub repository
3. Configure:
   - **Framework Preset**: Other
   - **Root Directory**: `packages/backend`
   - **Build Command**: `pnpm build`
   - **Output Directory**: `dist`
   - **Install Command**: `pnpm install`

4. Environment Variables:
   ```
   NODE_ENV=production
   DATABASE_URL=postgresql://user:pass@host:5432/db?sslmode=require
   LOG_LEVEL=info
   CORS_ORIGIN=https://yourdomain.com
   API_PREFIX=/v1/api
   ```

### 3. Configure vercel.json

#### Frontend (`packages/frontend/vercel.json`)

```json
{
  "buildCommand": "pnpm build",
  "outputDirectory": "dist",
  "devCommand": "pnpm dev",
  "installCommand": "pnpm install",
  "framework": "vite",
  "rewrites": [
    {
      "source": "/(.*)",
      "destination": "/index.html"
    }
  ]
}
```

#### Backend (`packages/backend/vercel.json`)

```json
{
  "buildCommand": "pnpm build",
  "outputDirectory": "dist",
  "devCommand": "pnpm dev",
  "installCommand": "pnpm install",
  "framework": null,
  "functions": {
    "src/server.ts": {
      "maxDuration": 30
    }
  },
  "rewrites": [
    {
      "source": "/(.*)",
      "destination": "/src/server.ts"
    }
  ]
}
```

## Environment Management

### Variable Types

| Type | Scope | Example |
|------|-------|---------|
| **System** | Vercel managed | `VERCEL_URL`, `VERCEL_ENV` |
| **Project** | Project settings | `DATABASE_URL`, `NODE_ENV` |
| **Preview** | Preview deployments | Auto-generated URLs |
| **Production** | Production only | Production database URL |

### Environment Configuration

#### Preview Deployments

Automatically created for each pull request:

- Unique URL: `https://property-insiders-git-branch-username.vercel.app`
- Uses Preview environment variables
- Database: Preview database (separate from production)

#### Production Deployment

Triggered on merge to `main`:

- Custom domain: `https://propertyinsiders.com`
- Uses Production environment variables
- Database: Production database

### Required Variables by Environment

| Variable | Preview | Production |
|----------|---------|------------|
| `DATABASE_URL` | Preview DB | Production DB |
| `NODE_ENV` | `production` | `production` |
| `LOG_LEVEL` | `info` | `info` |
| `CORS_ORIGIN` | Preview frontend URL | `https://propertyinsiders.com` |
| `VITE_API_URL` | Preview backend URL | `https://api.propertyinsiders.com/v1/api` |

## Database Setup for Vercel

### Managed PostgreSQL Providers

#### Neon (Recommended)

1. Create account at [neon.tech](https://neon.tech)
2. Create project: `property-insiders`
3. Create branches: `main` (production), `preview` (preview)
4. Get connection strings for each branch
5. Add to Vercel environment variables

#### Supabase

1. Create project at [supabase.com](https://supabase.com)
2. Use connection pooler (PgBouncer) for serverless
3. Connection string format:
   ```
   postgresql://postgres:password@db.xxx.supabase.co:6543/postgres?pgbouncer=true
   ```

#### Railway

1. Create PostgreSQL service
2. Get connection string
3. Add to Vercel

### Connection Pooling

For serverless functions, use external connection pooler:

```env
DATABASE_URL="postgresql://user:pass@pooler.neon.tech:5432/db?sslmode=require&connection_limit=1"
```

Or use Prisma Data Proxy (if available):

```env
DATABASE_URL="prisma://proxy-url?api_key=xxx"
```

## Deployment Process

### Automatic Deployment (GitHub Actions)

#### Preview Deployment

Triggered on pull requests:

```yaml
# .github/workflows/deploy-preview.yml
on:
  pull_request:
    types: [opened, synchronize, reopened]

jobs:
  deploy-preview:
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v3
      - uses: actions/setup-node@v4
      - run: pnpm install --frozen-lockfile
      - run: pnpm build
      - uses: amondnet/vercel-action@v25
        with:
          vercel-token: ${{ secrets.VERCEL_TOKEN }}
          vercel-args: '--prod=false'
```

#### Production Deployment

Triggered on push to main:

```yaml
# .github/workflows/deploy-production.yml
on:
  push:
    branches: [main]

jobs:
  deploy-production:
    environment: production
    steps:
      - uses: actions/checkout@v4
      - run: pnpm install --frozen-lockfile
      - run: pnpm lint && pnpm typecheck && pnpm test
      - run: pnpm build
      - uses: amondnet/vercel-action@v25
        with:
          vercel-args: '--prod=true'
```

### Manual Deployment

```bash
# Install Vercel CLI
pnpm add -g vercel@latest

# Login
vercel login

# Deploy preview
vercel --cwd packages/frontend
vercel --cwd packages/backend

# Deploy production
vercel --prod --cwd packages/frontend
vercel --prod --cwd packages/backend
```

## Domain Configuration

### Custom Domain

1. Go to Vercel Project Settings → Domains
2. Add domain: `propertyinsiders.com`
3. Configure DNS:
   - **A Record**: `@` → `76.76.21.21` (Vercel IP)
   - **CNAME**: `www` → `cname.vercel-dns.com`
   - **CNAME**: `api` → `cname.vercel-dns.com` (for backend)

### SSL/TLS

- Automatic via Vercel
- HTTPS enforced
- HSTS enabled

## Serverless Considerations

### Function Limitations

| Limit | Value |
|-------|-------|
| Max Duration | 30 seconds (Pro: 60s) |
| Memory | 1024 MB (Pro: 3008 MB) |
| Payload Size | 4.5 MB |
| Concurrent Executions | 1000 (varies by plan) |

### Optimizations

1. **Keep functions small**: Minimize dependencies
2. **Connection pooling**: Use PgBouncer/Prisma Data Proxy
3. **Cold starts**: Minimize initialization code
4. **Caching**: Use Vercel Edge Cache for static assets

### Adaptations for Serverless

#### Graceful Shutdown

In `server.ts`, the shutdown handler adapts for serverless:

```typescript
// Vercel handles SIGTERM automatically
// Just ensure database connections close
export default app; // Export for Vercel
```

#### Database Connections

```typescript
// Use connection pooling
// Prisma handles this with ?connection_limit=1
```

## Monitoring and Observability

### Vercel Analytics

- Enable in Project Settings → Analytics
- Tracks page views, performance, errors

### Logs

```bash
# View logs
vercel logs --cwd packages/backend

# Follow logs
vercel logs --follow --cwd packages/backend
```

### Health Checks

Monitor these endpoints:

- Frontend: `https://propertyinsiders.com/health` (static)
- Backend: `https://api.propertyinsiders.com/v1/api/health`
- Readiness: `https://api.propertyinsiders.com/v1/api/health/ready`

## Rollback Procedure

### Vercel Dashboard

1. Go to Deployments
2. Find previous successful deployment
3. Click "..." → "Promote to Production"

### CLI

```bash
# List deployments
vercel list --cwd packages/backend

# Rollback
vercel rollback [deployment-url] --cwd packages/backend
```

## Troubleshooting

### Common Issues

| Issue | Cause | Solution |
|-------|-------|----------|
| Build fails | Dependencies | Check `pnpm install` works locally |
| Function timeout | Long DB queries | Optimize queries, increase timeout |
| CORS errors | Wrong origin | Match exact frontend URL |
| DB connection fails | SSL/pooling | Use `sslmode=require`, connection pooler |
| Env vars not loaded | Wrong scope | Check Preview vs Production variables |

### Debugging

```bash
# Local build test
cd packages/backend && pnpm build

# Check build output
ls -la packages/backend/dist

# Test serverless function locally
cd packages/backend && npx vercel dev
```

### Logs Analysis

```bash
# Filter errors
vercel logs --cwd packages/backend | grep ERROR

# Time range
vercel logs --since=1h --cwd packages/backend
```

## Security Checklist

- [ ] Environment variables set in Vercel (not in code)
- [ ] Production database uses SSL
- [ ] CORS restricted to exact domains
- [ ] No secrets in build output
- [ ] HTTPS enforced
- [ ] Security headers via Helmet
- [ ] Rate limiting (future)

## Performance Optimization

### Frontend

- Enable Vercel Edge Network
- Configure caching headers
- Use image optimization
- Enable compression

### Backend

- Minimize cold start time
- Use connection pooling
- Implement response caching (future)
- Optimize database queries

## Cost Management

### Vercel Pricing

- Hobby: Free (personal projects)
- Pro: $20/month (team, more resources)
- Enterprise: Custom

### Database Pricing

- Neon: Free tier, then usage-based
- Supabase: Free tier, then $25/month
- Railway: Usage-based

## Checklist for Production Deployment

- [ ] All CI checks pass
- [ ] Environment variables configured
- [ ] Database migrated
- [ ] Custom domains configured
- [ ] SSL certificates active
- [ ] Health checks passing
- [ ] Monitoring alerts configured
- [ ] Rollback tested
- [ ] Performance tested
- [ ] Security review complete