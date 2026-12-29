const localHttps = import.meta.env.DEV && window.location.protocol === 'https:' &&
  ['localhost', '127.0.0.1'].includes(window.location.hostname);
const configuredApiUrl = localHttps ? window.location.origin : (import.meta.env.VITE_API_URL || '').trim();
const apiOrigin = (configuredApiUrl || (import.meta.env.DEV ? 'http://localhost:3001' : ''))
  .replace(/\/+$/, '')
  .replace(/\/(?:v1\/api|api(?:\/v1)?)$/, '');
const apiUrl = `${apiOrigin}/v1/api`;

export const env = {
  VITE_API_URL: apiUrl,
  VITE_APP_NAME: import.meta.env.VITE_APP_NAME || 'Property Insiders',
  VITE_APP_VERSION: import.meta.env.VITE_APP_VERSION || '0.0.1',
} as const;

export type Env = typeof env;