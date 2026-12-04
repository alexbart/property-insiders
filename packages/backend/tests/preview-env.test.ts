import { afterEach, describe, expect, it, vi } from 'vitest';
import { getEnv, resetEnvCache } from '../src/config/env';

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe('Vercel preview configuration', () => {
  it('allows startup without a database and drops invalid cross-origin configuration', () => {
    vi.stubEnv('VERCEL', '1');
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('CORS_ORIGIN', 'invalid');
    resetEnvCache();

    expect(getEnv().DATABASE_URL).toBeUndefined();
    expect(getEnv().CORS_ORIGIN).toBeUndefined();
  });

  it('keeps a valid explicit preview origin', () => {
    vi.stubEnv('VERCEL', '1');
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('CORS_ORIGIN', 'https://preview.example.test');
    resetEnvCache();

    expect(getEnv().CORS_ORIGIN).toBe('https://preview.example.test');
  });

  it('keeps production validation for missing database and invalid origin', () => {
    vi.stubEnv('VERCEL', '1');
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('CORS_ORIGIN', 'invalid');
    resetEnvCache();

    expect(() => getEnv()).toThrow(/DATABASE_URL:[\s\S]*CORS_ORIGIN:/);
  });
});
