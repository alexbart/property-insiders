import { z } from 'zod';

const originSchema = z.string().url();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3001),
  DATABASE_URL: z.string().url().min(1),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  CORS_ORIGIN: originSchema.default('http://localhost:5173'),
  API_PREFIX: z.string().default('/v1/api'),
});

// Preview deployments can serve database-independent routes without a database.
const previewEnvSchema = envSchema.extend({
  DATABASE_URL: envSchema.shape.DATABASE_URL.optional(),
  CORS_ORIGIN: originSchema.optional(),
});

type Env = z.infer<typeof previewEnvSchema>;

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv) {
    return cachedEnv;
  }

  const isPreview = process.env['VERCEL'] === '1' && process.env['VERCEL_ENV'] === 'preview';
  // Same-origin preview requests need no CORS header. Only grant cross-origin
  // access when the configured preview origin is valid.
  const result = isPreview
    ? previewEnvSchema.safeParse({
        ...process.env,
        CORS_ORIGIN: originSchema.safeParse(process.env['CORS_ORIGIN']).data,
        DATABASE_URL: process.env['DATABASE_URL'] || undefined,
      })
    : envSchema.safeParse(process.env);

  if (!result.success) {
    const errors = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('\n');
    throw new Error(`Environment validation failed:\n${errors}`);
  }

  cachedEnv = result.data;
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}

export const env = getEnv();