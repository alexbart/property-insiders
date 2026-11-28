const rawApiUrl = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

// Vercel service binding provides base URL without /api prefix
// Ensure API URL ends with /api for backend routes
const apiUrl = rawApiUrl.endsWith('/api') ? rawApiUrl : `${rawApiUrl.replace(/\/+$/, '')}/api`;

export const env = {
  VITE_API_URL: apiUrl,
  VITE_APP_NAME: import.meta.env.VITE_APP_NAME || 'Property Insiders',
  VITE_APP_VERSION: import.meta.env.VITE_APP_VERSION || '0.0.1',
} as const;

export type Env = typeof env;