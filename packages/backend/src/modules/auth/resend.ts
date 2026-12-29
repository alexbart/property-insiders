import { passwordEmail } from './password-email';
import { randomUUID } from 'node:crypto';
import { AppError } from '@middleware/error-handler';

export function passwordMailer() {
  const mode = process.env['PI_AUTH_DELIVERY'] ?? 'outbox';
  if (mode === 'outbox') return null;
  const key = process.env['RESEND_API_KEY']?.trim();
  if (mode !== 'resend' || !key?.startsWith('re_') || key.length <= 3) {
    throw new AppError('MAIL_CONFIG', 'Password delivery is unavailable', 503);
  }

  return async (email: string, purpose: 'activate' | 'reset', token: string, deliveryId: string = randomUUID()) => {
    const body = JSON.stringify({
      from: 'Property Insiders <noreply@mail.property-insiders.co.ke>',
      to: [email],
      ...passwordEmail(purpose, token),
    });
    const headers = {
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      'Idempotency-Key': deliveryId,
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(5000),
        });
        if (response.ok) {
          const result = await response.json() as { id?: unknown };
          if (typeof result.id === 'string' && result.id) return;
        } else if (response.status < 500 && response.status !== 429) break;
      } catch {
        // Retry transient failures without logging provider payloads or credentials.
      }
      if (!attempt) await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw new Error('Resend delivery failed');
  };
}
