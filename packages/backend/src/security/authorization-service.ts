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
    const roles = getAllRoles();
    const permissions = getAllPermissions();
    await this.client.$transaction(async (tx) => {
      await tx.role.createMany({
        data: roles.map((name) => ({ name, description: `System role: ${name}`, isSystem: true })),
        skipDuplicates: true,
      });
      await tx.permission.createMany({
        data: permissions.map((name) => {
          const [resource = '', action = ''] = name.split(':');
          return { name, resource, action, description: `${action} access to ${resource}` };
        }),
        skipDuplicates: true,
      });
      const roleRows = await tx.role.findMany({ where: { name: { in: roles } }, select: { id: true, name: true } });
      const permissionRows = await tx.permission.findMany({ where: { name: { in: permissions } }, select: { id: true, name: true } });
      const permissionIds = new Map(permissionRows.map(({ name, id }) => [name, id]));
      await tx.rolePermission.createMany({
        data: roleRows.flatMap(({ id: roleId, name }) =>
          getPermissionsForRole(name as RoleName).map((permission) => {
            const permissionId = permissionIds.get(permission);
            if (!permissionId) throw new Error('System permission is missing after seeding');
            return { roleId, permissionId };
          }),
        ),
        skipDuplicates: true,
      });
    }, { timeout: 30_000 });
  }
}

export const authorizationService = new AuthorizationService(prisma);