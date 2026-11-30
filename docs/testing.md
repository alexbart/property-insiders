# Testing Guide

## Overview

Property Insiders uses a comprehensive testing strategy with Vitest for unit/integration tests and Supertest for API testing.

## Test Stack

| Tool | Purpose |
|------|---------|
| Vitest | Unit and integration tests |
| Supertest | HTTP API testing |
| Testing Library | React component testing |
| jsdom | DOM simulation for frontend tests |
| @vitest/coverage-v8 | Code coverage |

## Test Organization

```
packages/
├── backend/
│   └── tests/
│       └── backend.test.ts      # API integration tests
└── frontend/
    └── tests/
        ├── setup.ts             # Test setup
        └── frontend.test.tsx    # Component tests
```

## Running Tests

### All Tests

```bash
pnpm test
```

### Specific Package

```bash
# Backend only
pnpm --filter backend test

# Frontend only
pnpm --filter frontend test
```

### With Coverage

```bash
pnpm test:coverage
```

### Watch Mode

```bash
pnpm --filter backend test --watch
pnpm --filter frontend test --watch
```

### Specific Test File

```bash
pnpm --filter backend test tests/backend.test.ts
pnpm --filter frontend test tests/frontend.test.tsx
```

## Backend Testing

### Test Setup

Backend tests use the actual Express app (not a running server) via Supertest:

```typescript
import request from 'supertest';
import { createApp } from '../src/app';

const app = createApp();

// Test with request(app).get('/v1/api/health')
```

### Database Testing

Tests use the actual database. For CI, a test database is created:

```bash
# CI creates test database
createdb property_insiders_test
```

### Test Categories

#### 1. Application Startup

```typescript
it('should create app without errors', () => {
  expect(app).toBeDefined();
});
```

#### 2. Health Endpoints

```typescript
it('GET /v1/api/health should return 200', async () => {
  const response = await request(app)
    .get('/v1/api/health')
    .expect(200);
  
  expect(response.body.status).toBe('ok');
});
```

#### 3. Error Handling

```typescript
it('should return 404 for unknown routes', async () => {
  const response = await request(app)
    .get('/v1/api/unknown')
    .expect(404);
  
  expect(response.body.error.code).toBe('NOT_FOUND');
});
```

#### 4. Request ID Middleware

```typescript
it('should generate request ID', async () => {
  const response = await request(app)
    .get('/v1/api/health')
    .expect(200);
  
  expect(response.headers['x-request-id']).toMatch(uuidRegex);
});

it('should use provided request ID', async () => {
  const customId = '550e8400-e29b-41d4-a716-446655440000';
  const response = await request(app)
    .get('/v1/api/health')
    .set('X-Request-ID', customId)
    .expect(200);
  
  expect(response.headers['x-request-id']).toBe(customId);
});
```

#### 5. Environment Validation

```typescript
it('should have valid environment configuration', () => {
  expect(env.NODE_ENV).toBeDefined();
  expect(env.DATABASE_URL).toBeDefined();
});
```

#### 6. OpenAPI Documentation

```typescript
it('GET /v1/api/openapi.json should return valid spec', async () => {
  const response = await request(app)
    .get('/v1/api/openapi.json')
    .expect(200);
  
  expect(response.body.openapi).toBe('3.0.0');
});
```

#### 7. Database Readiness

```typescript
it('should connect to database', async () => {
  const connected = await checkDatabaseConnection();
  expect(connected).toBe(true);
});
```

#### 8. Audit Service

```typescript
it('should persist audit record', async () => {
  await auditService.log({
    requestId: testRequestId,
    userId: 'test-user',
    actorType: 'USER',
    action: 'CREATE',
    entity: 'TestEntity',
    entityId: 'entity-123',
    newValues: { name: 'Test' },
  });
  
  const records = await auditService.findByRequestId(testRequestId);
  expect(records.length).toBeGreaterThan(0);
});

it('should redact sensitive values', async () => {
  await auditService.log({
    requestId: testRequestId,
    newValues: { password: 'secret', email: 'test@test.com' },
  });
  
  const record = (await auditService.findByRequestId(testRequestId))[0];
  expect(record.newValues).toEqual({ password: '[REDACTED]', email: 'test@test.com' });
});

it('should rollback on transaction failure', async () => {
  try {
    await prisma.$transaction(async (tx) => {
      await auditService.logInTransaction(tx, { ... });
      throw new Error('Simulated failure');
    });
  } catch {}
  
  const records = await auditService.findByRequestId(testRequestId);
  expect(records.length).toBe(0);
});
```

## Frontend Testing

### Test Setup

Frontend tests use React Testing Library with jsdom:

```typescript
// tests/setup.ts
import '@testing-library/jest-dom';
```

### Component Testing

```typescript
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { HealthPage } from '@/features/health/HealthPage';

// Mock API
vi.mock('@/features/health/api', () => ({
  fetchHealth: () => mockFetchHealth(),
  fetchReadiness: () => mockFetchReadiness(),
}));

function renderWithRouter(ui: React.ReactElement) {
  return render(<BrowserRouter>{ui}</BrowserRouter>);
}

it('displays health data when loaded', async () => {
  mockFetchHealth.mockResolvedValue({ status: 'ok', timestamp: '...', uptime: 3600 });
  mockFetchReadiness.mockResolvedValue({ status: 'ok', checks: { database: { status: 'ok', latency: '5ms' }}});
  
  renderWithRouter(<HealthPage />);
  
  await waitFor(() => {
    expect(screen.getByText('System Health')).toBeInTheDocument();
  });
});
```

### UI Component Testing

```typescript
import { render, screen, fireEvent } from '@testing-library/react';
import { Button } from '@/components/ui/Button';

it('renders with default props', () => {
  render(<Button>Click me</Button>);
  expect(screen.getByRole('button', { name: 'Click me' })).toBeInTheDocument();
});

it('shows loading state', () => {
  render(<Button loading>Loading</Button>);
  expect(screen.getByRole('button')).toBeDisabled();
});

it('calls onClick handler', () => {
  const handleClick = vi.fn();
  render(<Button onClick={handleClick}>Click me</Button>);
  fireEvent.click(screen.getByRole('button'));
  expect(handleClick).toHaveBeenCalledTimes(1);
});
```

### Modal Testing

```typescript
import { Modal, ConfirmModal } from '@/components/ui/Modal';

it('renders when open', () => {
  render(
    <Modal isOpen={true} onClose={vi.fn()} title="Test">
      Content
    </Modal>
  );
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

it('calls onConfirm', () => {
  const onConfirm = vi.fn();
  render(
    <ConfirmModal
      isOpen={true}
      onClose={vi.fn()}
      onConfirm={onConfirm}
      title="Confirm"
      message="Sure?"
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(onConfirm).toHaveBeenCalledTimes(1);
});
```

## Test Configuration

### Backend (vitest.config.ts)

```typescript
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
    testTimeout: 10000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
});
```

### Frontend (vitest.config.ts)

```typescript
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.tsx'],
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
});
```

## CI Integration

### GitHub Actions

Tests run in CI with a real PostgreSQL database:

```yaml
- name: Start PostgreSQL
  uses: harmon758/postgresql-action@v1
  with:
    postgresql db: property_insiders
    postgresql user: postgres
    postgresql password: postgres

- name: Run database migrations
  run: pnpm db:migrate:deploy
  working-directory: ./packages/backend

- name: Run tests
  run: pnpm test
```

### Coverage Requirements

Target coverage thresholds:

| Metric | Target |
|--------|--------|
| Statements | 80% |
| Branches | 75% |
| Functions | 80% |
| Lines | 80% |

## Best Practices

### Test Naming

```typescript
// Good: Descriptive, behavior-focused
it('should return 404 when route not found')
it('should redact password in audit logs')
it('should rollback audit record on transaction failure')

// Avoid: Implementation-focused
it('calls auditService.log')
it('sets status code to 404')
```

### Test Isolation

- Each test should be independent
- Use `beforeEach`/`afterEach` for setup/teardown
- Don't rely on test execution order

### Mocking

- Mock external dependencies (APIs, databases)
- Don't mock internal modules unless necessary
- Use `vi.mock()` for module mocking

### Async Testing

```typescript
// Use waitFor for async assertions
await waitFor(() => {
  expect(screen.getByText('Loaded')).toBeInTheDocument();
});

// Or async/await with expect
await expect(asyncFn()).resolves.toEqual(expected);
```

## Debugging Tests

### Verbose Output

```bash
pnpm test -- --reporter=verbose
```

### Single Test

```bash
pnpm test -- -t "should return 404"
```

### Inspect Mode

```bash
node --inspect-brk ./node_modules/vitest/vitest.mjs run
```

## Test Data Management

### Factories (Future)

```typescript
// test/factories/user.factory.ts
export function createUser(overrides = {}) {
  return {
    id: 'user-123',
    email: 'test@example.com',
    name: 'Test User',
    ...overrides,
  };
}
```

### Cleanup

```typescript
afterAll(async () => {
  await disconnectPrisma();
});
```

## Troubleshooting

### Common Issues

| Issue | Solution |
|-------|----------|
| Tests timeout | Increase `testTimeout` in vitest.config.ts |
| Database connection fails | Check PostgreSQL is running in CI |
| Module not found | Check path aliases in vitest.config.ts |
| React act warnings | Use `waitFor` or `act()` for async updates |

### Performance

- Run tests in parallel (default in Vitest)
- Use `--pool=forks` for CPU-intensive tests
- Limit test file size for faster startup