import { describe, it, expect, vi, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { env, resetEnvCache } from '../src/config/env';

let app: ReturnType<typeof createApp>;

beforeAll(() => {
  resetEnvCache();
  app = createApp();
});

describe('Application Startup', () => {
  it('should create app without errors', () => {
    expect(app).toBeDefined();
    expect(typeof app.listen).toBe('function');
  });
});

describe('Health Endpoints', () => {
  it('GET /api/health should return 200 with status ok', async () => {
    const response = await request(app)
      .get('/api/health')
      .expect(200);

    expect(response.body).toMatchObject({
      status: 'ok',
    });
    expect(response.body.timestamp).toBeDefined();
    expect(response.body.uptime).toBeGreaterThanOrEqual(0);
  });

  it('GET /api/health/ready should return 200 when database is connected', async () => {
    const response = await request(app)
      .get('/api/health/ready')
      .expect(200);

    expect(response.body).toMatchObject({
      status: 'ok',
      checks: {
        database: {
          status: 'ok',
        },
      },
    });
  });
});

describe('Error Handling', () => {
  it('should return 404 for unknown routes', async () => {
    const response = await request(app)
      .get('/api/unknown-route')
      .expect(404);

    expect(response.body).toMatchObject({
      error: {
        code: 'NOT_FOUND',
        requestId: expect.any(String),
      },
    });
  });

  it('should return 400 for invalid JSON', async () => {
    const response = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('invalid json')
      .expect(400);

    expect(response.body.error.code).toBeDefined();
  });
});

describe('Request ID Middleware', () => {
  it('should generate request ID if not provided', async () => {
    const response = await request(app)
      .get('/api/health')
      .expect(200);

    expect(response.headers['x-request-id']).toBeDefined();
    expect(response.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
  });

  it('should use provided request ID', async () => {
    const customId = '550e8400-e29b-41d4-a716-446655440000';
    const response = await request(app)
      .get('/api/health')
      .set('X-Request-ID', customId)
      .expect(200);

    expect(response.headers['x-request-id']).toBe(customId);
  });
});

describe('Environment Validation', () => {
  it('should have valid environment configuration', () => {
    expect(env.NODE_ENV).toBeDefined();
    expect(env.PORT).toBeGreaterThan(0);
    expect(env.DATABASE_URL).toBeDefined();
    expect(env.LOG_LEVEL).toBeDefined();
    expect(env.CORS_ORIGIN).toBeDefined();
    expect(env.API_PREFIX).toBeDefined();
  });
});

describe('OpenAPI Documentation', () => {
  it('GET /api/openapi.json should return valid OpenAPI spec', async () => {
    const response = await request(app)
      .get('/api/openapi.json')
      .expect(200);

    expect(response.body.openapi).toBe('3.0.0');
    expect(response.body.info.title).toBe('Property Insiders API');
    expect(response.body.paths).toBeDefined();
  });

  it('documents all seven read-only financial endpoints and resolves their schema references', async () => {
    const { body: spec } = await request(app).get('/api/openapi.json').expect(200);
    const paths = [
      '/finance/summary', '/finance/ledger', '/finance/rent-charges', '/finance/rent-charges/{id}',
      '/finance/payments', '/finance/payments/{id}', '/leases/{id}/financial-summary',
    ];
    const operations = paths.map((path) => {
      const methods = spec.paths[path];
      expect(Object.keys(methods)).toEqual(['get']);
      expect(methods.get.security).toEqual([{ bearerAuth: [] }]);
      const schema = methods.get.responses['200'].content['application/json'].schema;
      expect(spec.components.schemas[schema.$ref.split('/').at(-1)]).toBeDefined();
      for (const parameter of methods.get.parameters) expect(parameter.schema.type).toBeDefined();
      return methods.get.operationId;
    });
    expect(new Set(operations).size).toBe(paths.length);
    for (const ref of JSON.stringify(spec.components.schemas.FinancialEntry).matchAll(/#\/components\/schemas\/(\w+)/g)) {
      expect(spec.components.schemas[ref[1]!]).toBeDefined();
    }
  });

  it('GET /api/docs should serve Swagger UI', async () => {
    const response = await request(app)
      .get('/api/docs')
      .redirects(1)
      .expect(200);

    expect(response.text).toContain('swagger-ui');
  });
});

describe('Audit Service Types', () => {
  it('should have correct audit types', async () => {
    const { ActorType, AuditLogParamsSchema } = await import('../src/modules/audit/audit.types');

    expect(ActorType.USER).toBe('USER');
    expect(ActorType.SYSTEM).toBe('SYSTEM');
    expect(ActorType.ANONYMOUS).toBe('ANONYMOUS');

    // Test schema validation
    const validParams = {
      requestId: '550e8400-e29b-41d4-a716-446655440000',
      userId: 'user-123',
      actorType: 'USER',
      action: 'CREATE',
      entity: 'TestEntity',
      entityId: 'entity-123',
    };

    const result = AuditLogParamsSchema.safeParse(validParams);
    expect(result.success).toBe(true);
  });

  it('should redact sensitive values in createAuditParams', async () => {
    const { createAuditParams } = await import('../src/modules/audit/audit.types');

    const params = {
      requestId: '550e8400-e29b-41d4-a716-446655440000',
      userId: 'user-123',
      actorType: 'USER' as const,
      action: 'UPDATE',
      entity: 'User',
      entityId: 'user-123',
      oldValues: { password: 'secret123', email: 'old@test.com' },
      newValues: { password: 'newsecret', email: 'new@test.com', apiKey: 'key-123' },
    };

    const sanitized = createAuditParams(params);

    expect(sanitized.oldValues).toEqual({ password: '[REDACTED]', email: 'old@test.com' });
    expect(sanitized.newValues).toEqual({ password: '[REDACTED]', email: 'new@test.com', apiKey: '[REDACTED]' });
  });
});
