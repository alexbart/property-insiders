import type { PrismaClient } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { getPermissionsForRole, getAllRoles, getAllPermissions } from './permissions';
import type { Permission, RoleName } from './permissions';

type PrismaTransactionClient = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>;

export interface UserPermissions {
  userId: string;
  roles: RoleName[];
  permissions: Permission[];
}

export class AuthorizationService {
  constructor(private readonly client: PrismaClient) {}

  async getUserPermissions(userId: string): Promise<UserPermissions> {
    const userRoles = await this.client.userRole.findMany({
      where: { userId },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: { permission: true },
            },
          },
        },
      },
    });

    const roles = userRoles.map((ur) => ur.role.name as RoleName);
    const permissions = new Set<Permission>();

    for (const userRole of userRoles) {
      const rolePermissions = getPermissionsForRole(userRole.role.name as RoleName);
      for (const perm of rolePermissions) {
        permissions.add(perm);
      }

      for (const rp of userRole.role.rolePermissions) {
        permissions.add(rp.permission.name as Permission);
      }
    }

    return {
      userId,
      roles,
      permissions: Array.from(permissions),
    };
  }

  async getUserPermissionsInTransaction(
    tx: PrismaTransactionClient,
    userId: string
  ): Promise<UserPermissions> {
    const userRoles = await tx.userRole.findMany({
      where: { userId },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: { permission: true },
            },
          },
        },
      },
    });

    const roles = userRoles.map((ur) => ur.role.name as RoleName);
    const permissions = new Set<Permission>();

    for (const userRole of userRoles) {
      const rolePermissions = getPermissionsForRole(userRole.role.name as RoleName);
      for (const perm of rolePermissions) {
        permissions.add(perm);
      }

      for (const rp of userRole.role.rolePermissions) {
        permissions.add(rp.permission.name as Permission);
      }
    }

    return {
      userId,
      roles,
      permissions: Array.from(permissions),
    };
  }

  async hasPermission(userId: string, permission: Permission): Promise<boolean> {
    const userPerms = await this.getUserPermissions(userId);
    return userPerms.permissions.includes(permission);
  }

  async hasRole(userId: string, roleName: RoleName): Promise<boolean> {
    const userPerms = await this.getUserPermissions(userId);
    return userPerms.roles.includes(roleName);
  }

  async hasAnyRole(userId: string, roleNames: RoleName[]): Promise<boolean> {
    const userPerms = await this.getUserPermissions(userId);
    return roleNames.some((role) => userPerms.roles.includes(role));
  }

  async seedRolesAndPermissions(): Promise<void> {
    for (const roleName of getAllRoles()) {
      const existingRole = await this.client.role.findUnique({
        where: { name: roleName },
      });

      if (!existingRole) {
        await this.client.role.create({
          data: {
            name: roleName,
            description: `System role: ${roleName}`,
            isSystem: true,
          },
        });
      }
    }

    for (const permission of getAllPermissions()) {
      const existingPermission = await this.client.permission.findUnique({
        where: { name: permission },
      });

      if (!existingPermission) {
        const [resource, action] = permission.split(':');
        await this.client.permission.create({
          data: {
            name: permission,
            description: `${action} access to ${resource}`,
            resource: resource ?? '',
            action: action ?? '',
          },
        });
      }
    }

    for (const roleName of getAllRoles()) {
      const role = await this.client.role.findUnique({
        where: { name: roleName },
        include: { rolePermissions: true },
      });

      if (!role) continue;

      const permissions = getPermissionsForRole(roleName);
      for (const permission of permissions) {
        const perm = await this.client.permission.findUnique({
          where: { name: permission },
        });

        if (!perm) continue;

        const existing = await this.client.rolePermission.findUnique({
          where: {
            roleId_permissionId: {
              roleId: role.id,
              permissionId: perm.id,
            },
          },
        });

        if (!existing) {
          await this.client.rolePermission.create({
            data: {
              roleId: role.id,
              permissionId: perm.id,
            },
          });
        }
      }
    }
  }
}

export const authorizationService = new AuthorizationService(prisma);