const PRODUCTION_PROJECT = 'zewpacxxgskuwcmrhmfh.supabase.co';

export function approvedUatAuthUrl(value: string | undefined): string {
  if (!value) throw new Error('Set UAT_SUPABASE_URL explicitly');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid UAT Auth URL');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const hosted = url.protocol === 'https:' && /^[a-z0-9]+\.supabase\.co$/.test(url.hostname)
    && url.hostname !== PRODUCTION_PROJECT && !url.port;
  if ((!hosted && !(local && ['http:', 'https:'].includes(url.protocol)))
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('UAT Auth must use a separate Supabase project or a loopback Auth instance');
  }
  return url.origin;
}