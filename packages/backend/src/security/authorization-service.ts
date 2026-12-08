import type { PrismaClient } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { getPermissionsForRole, getAllRoles, getAllPermissions, isSystemRole } from './permissions';
import { RoleName } from './permissions';
import type { Permission } from './permissions';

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

    return this.effectivePermissions(userId, userRoles);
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

    return this.effectivePermissions(userId, userRoles);
  }

  private effectivePermissions(
    userId: string,
    assignments: Array<{ role: { name: string; isSystem: boolean; rolePermissions: Array<{ permission: { name: string } }> } }>,
  ): UserPermissions {
    const names = assignments.map(({ role }) => role.name as RoleName);
    // Fail closed even for manually inserted conflicting assignments.
    if (names.includes(RoleName.OPERATIONS_OFFICER)) {
      return { userId, roles: [RoleName.OPERATIONS_OFFICER], permissions: getPermissionsForRole(RoleName.OPERATIONS_OFFICER) };
    }

    const permissions = new Set<Permission>();
    for (const { role } of assignments) {
      if (role.isSystem && isSystemRole(role.name)) {
        for (const permission of getPermissionsForRole(role.name as RoleName)) permissions.add(permission);
      } else {
        for (const { permission } of role.rolePermissions) permissions.add(permission.name as Permission);
      }
    }
    return { userId, roles: names.filter((name) => name !== RoleName.ADMIN || assignments.some(({ role }) => role.name === name && role.isSystem)), permissions: [...permissions] };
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
      const roleRows = await tx.role.findMany({ where: { name: { in: roles }, isSystem: true }, select: { id: true, name: true } });
      const permissionRows = await tx.permission.findMany({ where: { name: { in: permissions } }, select: { id: true, name: true } });
      const permissionIds = new Map(permissionRows.map(({ name, id }) => [name, id]));
      for (const role of roleRows) {
        const allowed = getPermissionsForRole(role.name as RoleName).map((name) => permissionIds.get(name)!);
        await tx.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: { notIn: allowed } } });
      }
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