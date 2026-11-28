import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { auditService } from '@modules/audit/audit.service';
import { authorizationService } from '@security/authorization-service';
import { UnauthorizedError, NotFoundError, ConflictError } from '@middleware/error-handler';
import { ActorType } from '@modules/audit/audit.types';
import type { AuditLogParams } from '@modules/audit/audit.types';

let supabaseClient: SupabaseClient | null = null;

function getSupabaseClient(): SupabaseClient {
  if (!supabaseClient) {
    const supabaseUrl = process.env['SUPABASE_URL'];
    const supabaseAnonKey = process.env['SUPABASE_ANON_KEY'];
    const supabaseServiceRoleKey = process.env['SUPABASE_SERVICE_ROLE_KEY'];

    if (!supabaseUrl || !supabaseAnonKey) {
      throw new Error('Supabase configuration missing');
    }

    supabaseClient = createClient(supabaseUrl, supabaseServiceRoleKey ?? supabaseAnonKey);
  }

  return supabaseClient;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface AuthenticatedUserData {
  user: {
    id: string;
    email: string;
    fullName: string | null;
    avatarUrl: string | null;
    phone: string | null;
    status: 'ACTIVE' | 'INACTIVE' | 'PENDING';
    roles: string[];
    permissions: string[];
    lastLoginAt: Date | null;
    createdAt: Date;
  };
  tokens: AuthTokens;
}

export class AuthService {
  constructor(private readonly client: PrismaClient) {}

  async login(email: string, password: string, requestId: string): Promise<AuthenticatedUserData> {
    const supabase = getSupabaseClient();

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error || !data.user || !data.session) {
      await auditService.log({
        requestId,
        actorType: ActorType.ANONYMOUS,
        action: 'LOGIN_FAILED',
        entity: 'User',
        entityId: email,
        metadata: { error: error?.message, email },
      });
      throw new UnauthorizedError('Invalid credentials');
    }

    const appUser = await this.client.user.findUnique({
      where: { supabaseId: data.user.id },
      include: {
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
    });

    if (!appUser) {
      await auditService.log({
        requestId,
        userId: data.user.id,
        actorType: ActorType.USER,
        action: 'LOGIN_FAILED',
        entity: 'User',
        entityId: data.user.id,
        metadata: { reason: 'No application profile found' },
      });
      throw new UnauthorizedError('User profile not found');
    }

    if (appUser.status !== 'ACTIVE') {
      await auditService.log({
        requestId,
        userId: appUser.id,
        actorType: ActorType.USER,
        action: 'LOGIN_FAILED',
        entity: 'User',
        entityId: appUser.id,
        metadata: { reason: 'Account inactive', status: appUser.status },
      });
      throw new UnauthorizedError('Account is not active');
    }

    const userPermissions = await authorizationService.getUserPermissions(appUser.id);

    await this.client.user.update({
      where: { id: appUser.id },
      data: { lastLoginAt: new Date() },
    });

    await auditService.log({
      requestId,
      userId: appUser.id,
      actorType: ActorType.USER,
      action: 'LOGIN',
      entity: 'User',
      entityId: appUser.id,
    });

    return {
      user: {
        id: appUser.id,
        email: appUser.email,
        fullName: appUser.fullName,
        avatarUrl: appUser.avatarUrl,
        phone: appUser.phone,
        status: appUser.status,
        roles: userPermissions.roles,
        permissions: userPermissions.permissions,
        lastLoginAt: appUser.lastLoginAt,
        createdAt: appUser.createdAt,
      },
      tokens: {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
      },
    };
  }

  async logout(requestId: string, userId?: string): Promise<void> {
    if (userId) {
      await auditService.log({
        requestId,
        userId,
        actorType: ActorType.USER,
        action: 'LOGOUT',
        entity: 'User',
        entityId: userId,
      });
    }
  }

  async getCurrentUser(userId: string): Promise<AuthenticatedUserData['user']> {
    const appUser = await this.client.user.findUnique({
      where: { id: userId },
      include: {
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
    });

    if (!appUser) {
      throw new NotFoundError('User', userId);
    }

    const userPermissions = await authorizationService.getUserPermissions(appUser.id);

    return {
      id: appUser.id,
      email: appUser.email,
      fullName: appUser.fullName,
      avatarUrl: appUser.avatarUrl,
      phone: appUser.phone,
      status: appUser.status,
      roles: userPermissions.roles,
      permissions: userPermissions.permissions,
      lastLoginAt: appUser.lastLoginAt,
      createdAt: appUser.createdAt,
    };
  }

  async requestPasswordRecovery(email: string, requestId: string): Promise<void> {
    const supabase = getSupabaseClient();

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${process.env['FRONTEND_URL'] ?? 'http://localhost:5173'}/auth/reset-password`,
    });

    if (error) {
      throw new Error(`Password recovery failed: ${error.message}`);
    }

    await auditService.log({
      requestId,
      actorType: ActorType.ANONYMOUS,
      action: 'PASSWORD_RECOVERY_REQUESTED',
      entity: 'User',
      entityId: email,
      metadata: { email },
    });
  }

  async createUserProfile(
    supabaseId: string,
    email: string,
    data: {
      fullName?: string;
      avatarUrl?: string;
      phone?: string;
    },
    requestId: string,
    actorId?: string
  ) {
    const existing = await this.client.user.findUnique({
      where: { supabaseId },
    });

    if (existing) {
      throw new ConflictError('User profile already exists for this Supabase ID');
    }

    const existingEmail = await this.client.user.findUnique({
      where: { email },
    });

    if (existingEmail) {
      throw new ConflictError('User with this email already exists');
    }

    return this.client.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          supabaseId,
          email,
          fullName: data.fullName ?? null,
          avatarUrl: data.avatarUrl ?? null,
          phone: data.phone ?? null,
          status: 'ACTIVE',
        },
      });

      const auditParams: AuditLogParams = {
        requestId,
        actorType: actorId ? ActorType.USER : ActorType.SYSTEM,
        action: 'USER_CREATED',
        entity: 'User',
        entityId: user.id,
        newValues: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          status: user.status,
        },
        metadata: { createdBy: actorId },
      };

      if (actorId) {
        auditParams.userId = actorId;
      }

      await auditService.logInTransaction(tx, auditParams);

      return user;
    });
  }

  async ensureSystemRolesAndPermissions(): Promise<void> {
    await authorizationService.seedRolesAndPermissions();
  }
}

export const authService = new AuthService(prisma);