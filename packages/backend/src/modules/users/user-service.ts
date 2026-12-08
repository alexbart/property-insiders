import type { PrismaClient, Prisma } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { auditService } from '@modules/audit/audit.service';
import { RoleName } from '@security/permissions';
import { NotFoundError, ConflictError, ForbiddenError } from '@middleware/error-handler';
import { ActorType } from '@modules/audit/audit.types';

export interface UserWithRoles {
  id: string;
  email: string;
  fullName: string | null;
  avatarUrl: string | null;
  phone: string | null;
  status: 'ACTIVE' | 'INACTIVE' | 'PENDING';
  roles: string[];
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserListParams {
  page: number;
  limit: number;
  search?: string;
  status?: 'ACTIVE' | 'INACTIVE' | 'PENDING';
  role?: string;
}

export interface PaginatedUsers {
  users: UserWithRoles[];
  total: number;
  page: number;
  limit: number;
}

export class UserService {
  constructor(private readonly client: PrismaClient) {}

  async listUsers(params: UserListParams): Promise<PaginatedUsers> {
    const { page = 1, limit = 20, search, status, role } = params;
    const skip = (page - 1) * limit;

    const where: Prisma.UserWhereInput = {};

    if (search) {
      where.OR = [
        { email: { contains: search, mode: 'insensitive' } },
        { fullName: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (status) {
      where.status = status;
    }

    if (role) {
      where.userRoles = {
        some: {
          role: {
            name: role,
          },
        },
      };
    }

    const [users, total] = await Promise.all([
      this.client.user.findMany({
        where,
        include: {
          userRoles: {
            include: {
              role: true,
            },
          },
        },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.client.user.count({ where }),
    ]);

    return {
      users: users.map((user) => ({
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        avatarUrl: user.avatarUrl,
        phone: user.phone,
        status: user.status,
        roles: user.userRoles.map((ur) => ur.role.name),
        lastLoginAt: user.lastLoginAt,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      })),
      total,
      page,
      limit,
    };
  }

  async getUserById(userId: string, client: Prisma.TransactionClient = this.client): Promise<UserWithRoles> {
    const user = await client.user.findUnique({
      where: { id: userId },
      include: {
        userRoles: {
          include: {
            role: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundError('User', userId);
    }

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      phone: user.phone,
      status: user.status,
      roles: user.userRoles.map((ur) => ur.role.name),
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  async createUser(
    data: { email: string; fullName?: string; phone?: string; roles?: string[] },
    requestId: string,
    actorId: string
  ): Promise<UserWithRoles> {
    const existing = await this.client.user.findUnique({
      where: { email: data.email },
    });

    if (existing) {
      throw new ConflictError('User with this email already exists');
    }

    if (data.roles && data.roles.length > 0) {
      if (data.roles.includes(RoleName.OPERATIONS_OFFICER) && data.roles.some((role) => role !== String(RoleName.OPERATIONS_OFFICER))) {
        throw new ForbiddenError('Operations Officer must be assigned on its own');
      }
      const invalidRoles = data.roles.filter((r) => !Object.values(RoleName).includes(r as RoleName));
      if (invalidRoles.length > 0) {
        throw new ConflictError(`Invalid roles: ${invalidRoles.join(', ')}`);
      }
    }

    return this.client.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          supabaseId: `pending-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
          email: data.email,
          fullName: data.fullName ?? null,
          phone: data.phone ?? null,
          status: 'PENDING',
        },
      });

      if (data.roles && data.roles.length > 0) {
        const roles = await tx.role.findMany({
          where: { name: { in: data.roles } },
        });

        for (const role of roles) {
          await tx.userRole.create({
            data: {
              userId: user.id,
              roleId: role.id,
              assignedBy: actorId,
            },
          });
        }
      }

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'USER_PROVISIONED',
        entity: 'User',
        entityId: user.id,
        newValues: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          status: user.status,
          roles: data.roles,
        },
        metadata: { createdBy: actorId },
      });

      return this.getUserById(user.id, tx);
    });
  }

  async updateUser(
    userId: string,
    data: { fullName?: string; phone?: string; avatarUrl?: string },
    requestId: string,
    actorId: string
  ): Promise<UserWithRoles> {
    const existing = await this.client.user.findUnique({
      where: { id: userId },
      include: { userRoles: { include: { role: true } } },
    });

    if (!existing) {
      throw new NotFoundError('User', userId);
    }

    const oldValues = {
      fullName: existing.fullName,
      phone: existing.phone,
      avatarUrl: existing.avatarUrl,
    };

    return this.client.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: userId },
        data: {
          fullName: data.fullName ?? existing.fullName,
          phone: data.phone ?? existing.phone,
          avatarUrl: data.avatarUrl ?? existing.avatarUrl,
        },
        include: {
          userRoles: {
            include: { role: true },
          },
        },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'USER_UPDATED',
        entity: 'User',
        entityId: userId,
        oldValues,
        newValues: {
          fullName: user.fullName,
          phone: user.phone,
          avatarUrl: user.avatarUrl,
        },
        metadata: { updatedBy: actorId },
      });

      return {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        avatarUrl: user.avatarUrl,
        phone: user.phone,
        status: user.status,
        roles: user.userRoles.map((ur) => ur.role.name),
        lastLoginAt: user.lastLoginAt,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      };
    });
  }

  async updateUserStatus(
    userId: string,
    status: 'ACTIVE' | 'INACTIVE' | 'PENDING',
    requestId: string,
    actorId: string
  ): Promise<UserWithRoles> {
    return this.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(900101)::text AS lock`;
      const existing = await tx.user.findUnique({
        where: { id: userId },
        include: { userRoles: { include: { role: true } } },
      });

      if (!existing) {
        throw new NotFoundError('User', userId);
      }

      if (status === 'INACTIVE') {
        const isLastAdmin = await this.isLastActiveAdmin(tx, userId);
        if (isLastAdmin) {
          throw new ForbiddenError('Cannot deactivate the last active administrator');
        }
      }

      const oldStatus = existing.status;

      const user = await tx.user.update({
        where: { id: userId },
        data: { status },
        include: {
          userRoles: {
            include: { role: true },
          },
        },
      });

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: status === 'ACTIVE' ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        entity: 'User',
        entityId: userId,
        oldValues: { status: oldStatus },
        newValues: { status },
        metadata: { updatedBy: actorId },
      });

      return {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        avatarUrl: user.avatarUrl,
        phone: user.phone,
        status: user.status,
        roles: user.userRoles.map((ur) => ur.role.name),
        lastLoginAt: user.lastLoginAt,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      };
    });
  }

  async assignRoles(
    userId: string,
    roles: string[],
    requestId: string,
    actorId: string
  ): Promise<UserWithRoles> {
    return this.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(900101)::text AS lock`;
      const existing = await tx.user.findUnique({
        where: { id: userId },
        include: { userRoles: { include: { role: true } } },
      });

      if (!existing) {
        throw new NotFoundError('User', userId);
      }

      if (roles.includes(RoleName.OPERATIONS_OFFICER) && roles.some((role) => role !== String(RoleName.OPERATIONS_OFFICER))) {
        throw new ForbiddenError('Operations Officer must be assigned on its own');
      }
      const invalidRoles = roles.filter((r) => !Object.values(RoleName).includes(r as RoleName));
      if (invalidRoles.length > 0) {
        throw new ConflictError(`Invalid roles: ${invalidRoles.join(', ')}`);
      }

      const currentRoles = existing.userRoles.map((ur) => ur.role.name);
      const rolesToAdd = roles.filter((r) => !currentRoles.includes(r));
      const rolesToRemove = currentRoles.filter((r) => !roles.includes(r));

      if (rolesToRemove.includes('ADMIN')) {
        const isLastAdmin = await this.isLastActiveAdmin(tx, userId);
        if (isLastAdmin) {
          throw new ForbiddenError('Cannot remove the last active administrator role');
        }
      }

      if (rolesToRemove.length > 0) {
        const rolesToRemoveRecords = await tx.role.findMany({
          where: { name: { in: rolesToRemove } },
        });

        for (const role of rolesToRemoveRecords) {
          await tx.userRole.delete({
            where: {
              userId_roleId: {
                userId,
                roleId: role.id,
              },
            },
          });
        }
      }

      if (rolesToAdd.length > 0) {
        const rolesToAddRecords = await tx.role.findMany({
          where: { name: { in: rolesToAdd } },
        });

        for (const role of rolesToAddRecords) {
          await tx.userRole.create({
            data: {
              userId,
              roleId: role.id,
              assignedBy: actorId,
            },
          });
        }
      }

      await auditService.logInTransaction(tx, {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'USER_ROLES_UPDATED',
        entity: 'User',
        entityId: userId,
        oldValues: { roles: currentRoles },
        newValues: { roles },
        metadata: { updatedBy: actorId, rolesAdded: rolesToAdd, rolesRemoved: rolesToRemove },
      });

      return this.getUserById(userId, tx);
    });
  }

  private async isLastActiveAdmin(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
    const adminRole = await tx.role.findUnique({
      where: { name: 'ADMIN' },
    });

    if (!adminRole) return false;

    const activeAdmins = await tx.user.count({
      where: {
        status: 'ACTIVE',
        userRoles: {
          some: {
            roleId: adminRole.id,
          },
          none: { role: { name: RoleName.OPERATIONS_OFFICER } },
        },
      },
    });

    const userIsAdmin = await tx.userRole.findFirst({
      where: {
        userId,
        roleId: adminRole.id,
      },
    });

    return activeAdmins <= 1 && !!userIsAdmin;
  }
}

export const userService = new UserService(prisma);