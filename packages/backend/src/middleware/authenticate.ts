import type { Request, Response, NextFunction } from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppError, UnauthorizedError } from './error-handler';
import { logger } from './logger';
import { prisma } from '@lib/prisma';

import { localUatUser, uatPasswordMode } from '../modules/auth/uat-password';
import { hasLocalCookie, localUser, selfHosted } from '../modules/auth/self-hosted';

/// <reference path="../types/express.d.ts" />

let supabaseClient: SupabaseClient | null = null;

function getSupabaseClient(): SupabaseClient {
  if (!supabaseClient) {
    const supabaseUrl = process.env['SUPABASE_URL'];
    const supabaseAnonKey = process.env['SUPABASE_ANON_KEY'];

    if (!supabaseUrl || !supabaseAnonKey) {
      throw new Error('Supabase configuration missing: SUPABASE_URL and SUPABASE_ANON_KEY are required');
    }

    supabaseClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  return supabaseClient;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  supabaseId: string;
}

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  let stage = 'authorization_header';
  try {
    if (selfHosted()) {
      stage = 'application_profile';
      req.user = await localUser(req);
      _res.set('Cache-Control', 'private, no-store');
      next();
      return;
    }
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing or invalid authorization header');
    }

    const token = authHeader.substring(7);

    if (uatPasswordMode()) {
      stage = 'application_profile';
      req.user = await localUatUser(req, token);
      next();
      return;
    }

    stage = 'supabase_configuration';
    const supabase = getSupabaseClient();
    stage = 'supabase_session';
    const { data: { user }, error } = await supabase.auth.getUser(token);

    if (error && (!error.status || error.status >= 500 || error.code === 'no_authorization' || error.code === 'invalid_api_key')) {
      throw new Error('Supabase rejected or could not process the session verification request');
    }
    if (error || !user) {
      throw new UnauthorizedError('Invalid or expired token');
    }

    stage = 'application_profile';
    const appUser = await prisma.user.findUnique({
      where: { supabaseId: user.id },
      select: { id: true, status: true },
    });
    if (!appUser || appUser.status !== 'ACTIVE') {
      throw new UnauthorizedError('Application account is unavailable');
    }

    req.user = {
      id: appUser.id,
      email: user.email ?? '',
      supabaseId: user.id,
    };

    next();
  } catch (err) {
    if (err instanceof AppError) throw err;
    logger.error({ requestId: req.id, stage }, 'Authentication dependency unavailable');
    const code = stage === 'application_profile' ? 'AUTH_PROFILE_UNAVAILABLE' :
      stage === 'supabase_configuration' ? 'AUTH_PROVIDER_MISCONFIGURED' : 'AUTH_PROVIDER_UNAVAILABLE';
    throw new AppError(code, 'Authentication is temporarily unavailable', 503);
  }
}

export function optionalAuthenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;

  if (!hasLocalCookie(req) && !authHeader?.startsWith('Bearer ')) {
    next();
    return;
  }

  authenticate(req, _res, next).catch(() => {
    next();
  });
}
