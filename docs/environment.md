# Environment Variables Reference

## Overview

This document describes all environment variables used in the Property Insiders platform, their purpose, default values, and required contexts.

## Variable Categories

- **Required**: Must be set for the application to start
- **Optional**: Has sensible defaults, can be overridden
- **Secret**: Contains sensitive data, never commit to version control
- **Shared**: Used by both frontend and backend

## Backend Variables (`packages/backend/.env`)

### Required Variables

| Variable | Description | Example | Secret |
|----------|-------------|---------|--------|
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://user:pass@host:5432/db` | Yes |
| `NODE_ENV` | Runtime environment | `development` \| `production` \| `test` | No |

### Optional Variables

| Variable | Description | Default | Example |
|----------|-------------|---------|---------|
| `PORT` | HTTP server port | `3001` | `3001` |
| `LOG_LEVEL` | Pino log level | `info` | `debug` \| `info` \| `warn` \| `error` |
| `CORS_ORIGIN` | Allowed CORS origin | `http://localhost:5173` | `https://app.example.com` |
| `API_PREFIX` | API route prefix | `/v1/api` | `/v1/api` |

### Validation Rules

All variables are validated at startup using Zod schemas in `src/config/env.ts`. Invalid configuration will cause the application to exit with a descriptive error message.

### Environment-Specific Values

#### Development (`.env`)

```env
NODE_ENV=development
PORT=3001
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/property_insiders?schema=public"
LOG_LEVEL=debug
CORS_ORIGIN=http://localhost:5173
API_PREFIX=/v1/api
```

#### Production (Vercel Environment Variables)

```env
NODE_ENV=production
PORT=3001
DATABASE_URL="postgresql://user:pass@host:5432/db?sslmode=require"
LOG_LEVEL=info
CORS_ORIGIN=https://propertyinsiders.com
API_PREFIX=/v1/api
```

#### Test (`.env.test`)

```env
NODE_ENV=test
PORT=3001
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/property_insiders_test?schema=public"
LOG_LEVEL=error
CORS_ORIGIN=http://localhost:5173
API_PREFIX=/v1/api
```

## Frontend Variables (`packages/frontend/.env`)

### Required Variables

| Variable | Description | Example |
|----------|-------------|---------|
| `VITE_API_URL` | Backend API base URL | `http://localhost:3001/v1/api` |

### Optional Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `VITE_APP_NAME` | Application display name | `Property Insiders` |
| `VITE_APP_VERSION` | Application version | `0.0.1` |

### Environment-Specific Values

#### Development (`.env`)

```env
VITE_API_URL=http://localhost:3001/v1/api
VITE_APP_NAME=Property Insiders
VITE_APP_VERSION=0.0.1
```

#### Production (Vercel Environment Variables)

```env
VITE_API_URL=https://api.propertyinsiders.com/v1/api
VITE_APP_NAME=Property Insiders
VITE_APP_VERSION=1.0.0
```

## Vercel Deployment Variables

### Frontend Project

Configure in Vercel Dashboard → Project Settings → Environment Variables:

| Variable | Preview | Production |
|----------|---------|------------|
| `VITE_API_URL` | `https://api-preview.propertyinsiders.com/v1/api` | `https://api.propertyinsiders.com/v1/api` |

### Backend Project

| Variable | Preview | Production |
|----------|---------|------------|
| `DATABASE_URL` | Preview DB connection string | Production DB connection string |
| `NODE_ENV` | `production` | `production` |
| `LOG_LEVEL` | `info` | `info` |
| `CORS_ORIGIN` | Preview frontend URL | `https://propertyinsiders.com` |
| `API_PREFIX` | `/v1/api` | `/v1/api` |

## Security Guidelines

### Never Commit Secrets

- `.env` files are in `.gitignore`
- Use `.env.example` for documentation
- Vercel environment variables for deployment

### Secret Rotation

- Rotate database passwords quarterly
- Use connection pooling (PgBouncer) in production
- Enable SSL for database connections (`sslmode=require`)

### CORS Configuration

- Development: `http://localhost:5173`
- Preview: Specific preview deployment URL
- Production: Exact production domain only

## Validation at Runtime

The backend validates all environment variables at startup in `src/config/env.ts`:

```typescript
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3001),
  DATABASE_URL: z.string().url().min(1),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  CORS_ORIGIN: z.string().url().default('http://localhost:5173'),
  API_PREFIX: z.string().default('/v1/api'),
});
```

If validation fails, the application logs the specific errors and exits with code 1.

## Accessing in Code

### Backend

```typescript
import { env } from '@/config/env';

// Type-safe access
const port = env.PORT;
const dbUrl = env.DATABASE_URL;
```

### Frontend

```typescript
import { env } from '@/lib/api/env';

// Type-safe access
const apiUrl = env.VITE_API_URL;
const appName = env.VITE_APP_NAME;
```

## Troubleshooting

### Common Issues

| Issue | Cause | Solution |
|-------|-------|----------|
| `DATABASE_URL` invalid | Wrong format | Use `postgresql://user:pass@host:port/db?schema=public` |
| CORS errors | Wrong origin | Match exact frontend URL including protocol |
| Port in use | Another process | Change `PORT` or kill existing process |
| Validation error | Missing required var | Check all required variables are set |

### Debugging

```bash
# Print validated config (backend)
cd packages/backend && node -e "require('./dist/config/env').getEnv()"
```


### Property photo storage

Set `CLOUDINARY_URL=cloudinary://<API_KEY>:<API_SECRET>@<CLOUD_NAME>` in the backend environment. Copy the connection string from the Cloudinary console or URL-encode any reserved characters in the key and secret. For local UAT, use the untracked backend `.env.uat.local` and restart the UAT backend. Use a dedicated Cloudinary product environment for test photos. Keep the key and secret out of Git, frontend configuration, and chat.

Administrators with property update access can upload JPEG, PNG, or WebP through Property Details. Each property accepts up to 20 photos, up to 3 MB each. Cloudinary stores them with authenticated delivery. The gallery retrieves images through the API after checking the viewer’s administrator role and property read permission.

### Production water meter controls

The live API uses `WATER_METER_ENABLED` for the register and `WATER_METER_REVIEW_ENABLED` for photographed reading submission, review and tariff previews. Set the corresponding frontend build flags `VITE_WATER_METER_ENABLED` and `VITE_WATER_METER_REVIEW_ENABLED`. Review requires the register flag. Flags default to off unless explicitly set to `true`. Set `VITE_HOSTED_UAT=false` on the live Vercel deployment. Keep the existing UAT flags and banner on the dedicated hosted UAT deployment.

Verify the schema and permissions before enabling the flags. To roll back the register, disable both server flags and rebuild the frontend with both public flags off. Disabling review while leaving the register enabled keeps history available and closes production reading intake. Utility estimates remain preview-only.
