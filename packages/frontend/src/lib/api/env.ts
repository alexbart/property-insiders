export const env = {
  VITE_API_URL: import.meta.env.VITE_API_URL || 'http://localhost:3001/api',
  VITE_APP_NAME: import.meta.env.VITE_APP_NAME || 'Property Insiders',
  VITE_APP_VERSION: import.meta.env.VITE_APP_VERSION || '0.0.1',
} as const;

export type Env = typeof env;