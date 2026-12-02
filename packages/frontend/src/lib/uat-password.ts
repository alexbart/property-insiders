type LocalSession = { token: string; origin: string };

const setting = import.meta.env['VITE_UAT_PASSWORD_AUTH'] === 'true';
export const uatPasswordEnabled = import.meta.env.DEV && setting;
let session: LocalSession | null = null;

export function localUatOrigin(baseUrl: string | undefined): string {
  const url = new URL(baseUrl ?? '');
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || url.username || url.password) throw new Error('Local UAT sign-in requires a loopback API URL');
  return url.origin;
}

export function setLocalUatToken(token: string, origin: string): void {
  session = { token, origin };
}

export function getLocalUatToken(origin: string): string | null {
  return session?.origin === origin ? session.token : null;
}

export function clearLocalUatToken(): void {
  session = null;
}