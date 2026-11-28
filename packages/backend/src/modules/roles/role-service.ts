import type { PrismaClient } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { auditService } from '@modules/audit/audit.service';
import { getAllRoles, getAllPermissions, getPermissionsForRole } from '@security/permissions';
import type { Permission } from '@security/permissions';
import { NotFoundError, ConflictError } from '@middleware/error-handler';
import { ActorType } from '@modules/audit/audit.types';
import type { AuditLogParams } from '@modules/audit/audit.types';

export interface RoleWithPermissions {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
  createdAt: Date;
  updatedAt: Date;
}

export class RoleService {
  constructor(private readonly client: PrismaClient) {}

  async listRoles(): Promise<RoleWithPermissions[]> {
    const roles = await this.client.role.findMany({
      include: {
        rolePermissions: {
          include: { permission: true },
        },
      },
      orderBy: { name: 'asc' },
    });

    return roles.map((role) => ({
      id: role.id,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      permissions: role.rolePermissions.map((rp) => rp.permission.name),
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
    }));
  }

  async getRoleById(roleId: string): Promise<RoleWithPermissions> {
    const role = await this.client.role.findUnique({
      where: { id: roleId },
      include: {
        rolePermissions: {
          include: { permission: true },
        },
      },
    });

    if (!role) {
      throw new NotFoundError('Role', roleId);
    }

    return {
      id: role.id,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      permissions: role.rolePermissions.map((rp) => rp.permission.name),
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
    };
  }

  async assignPermissions(
    roleId: string,
    permissions: string[],
    requestId: string,
    actorId: string
  ): Promise<RoleWithPermissions> {
    const role = await this.client.role.findUnique({
      where: { id: roleId },
      include: {
        rolePermissions: {
          include: { permission: true },
        },
      },
    });

    if (!role) {
      throw new NotFoundError('Role', roleId);
    }

    if (role.isSystem) {
      throw new ConflictError('Cannot modify permissions of system roles');
    }

    const allPermissions = getAllPermissions() as string[];
    const invalidPermissions = permissions.filter((p) => !allPermissions.includes(p)) as Permission[];
    if (invalidPermissions.length > 0) {
      throw new ConflictError(`Invalid permissions: ${invalidPermissions.join(', ')}`);
    }

    const currentPermissions = role.rolePermissions.map((rp) => rp.permission.name);
    const permissionsToAdd = permissions.filter((p) => !currentPermissions.includes(p));
    const permissionsToRemove = currentPermissions.filter((p) => !permissions.includes(p));

    return this.client.$transaction(async (tx) => {
      if (permissionsToRemove.length > 0) {
        const permsToRemove = await tx.permission.findMany({
          where: { name: { in: permissionsToRemove } },
        });

        for (const perm of permsToRemove) {
          await tx.rolePermission.delete({
            where: {
              roleId_permissionId: {
                roleId,
                permissionId: perm.id,
              },
            },
          });
        }
      }

      if (permissionsToAdd.length > 0) {
        const permsToAdd = await tx.permission.findMany({
          where: { name: { in: permissionsToAdd } },
        });

        for (const perm of permsToAdd) {
          await tx.rolePermission.create({
            data: {
              roleId,
              permissionId: perm.id,
            },
          });
        }
      }

      const auditParams: AuditLogParams = {
        requestId,
        userId: actorId,
        actorType: ActorType.USER,
        action: 'ROLE_PERMISSIONS_UPDATED',
        entity: 'Role',
        entityId: roleId,
        oldValues: { permissions: currentPermissions },
        newValues: { permissions },
        metadata: { updatedBy: actorId, permissionsAdded: permissionsToAdd, permissionsRemoved: permissionsToRemove },
      };

      await auditService.logInTransaction(tx, auditParams);

      return this.getRoleById(roleId);
    });
  }

  async ensureSystemRolesAndPermissions(): Promise<void> {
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

export const roleService = new RoleService(prisma);