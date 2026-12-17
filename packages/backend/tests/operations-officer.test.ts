import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { authorizationService } from '../src/security/authorization-service';
import { Permission, RoleName } from '../src/security/permissions';
import { userService } from '../src/modules/users/user-service';

it('drops stale system grants, preserves custom grants and fails closed for conflicting officer assignments', async () => {
  await authorizationService.seedRolesAndPermissions();
  const officer = await prisma.role.findUniqueOrThrow({ where: { name: RoleName.OPERATIONS_OFFICER } });
  const legacy = await prisma.role.findUniqueOrThrow({ where: { name: RoleName.AGENT } });
  const permission = await prisma.permission.findUniqueOrThrow({ where: { name: Permission.SYSTEM_ADMIN } });
  const suffix = randomUUID();
  const custom = await prisma.role.create({ data: { name: 'm009-test-' + suffix, isSystem: false } });
  await prisma.rolePermission.createMany({ data: [officer, legacy, custom].map((role) => ({ roleId: role.id, permissionId: permission.id })) });
  const user = await prisma.user.create({
    data: { email: suffix + '@example.test', supabaseId: suffix, status: 'ACTIVE', userRoles: { create: [{ roleId: legacy.id }, { roleId: officer.id }, { roleId: custom.id }] } },
  });
  const expected = {
    userId: user.id,
    roles: [RoleName.OPERATIONS_OFFICER],
    permissions: [
      Permission.RENT_FOLLOW_UP_OWN,
      Permission.OFFICER_PROPERTY_READ,
      Permission.OFFICER_APPROVAL_REQUEST,
      Permission.AUTH_LOGIN,
      Permission.AUTH_LOGOUT,
      Permission.AUTH_ME,
    ],
  };
  expect(await authorizationService.getUserPermissions(user.id)).toEqual(expected);
  expect(await prisma.$transaction((tx) => authorizationService.getUserPermissionsInTransaction(tx, user.id))).toEqual(expected);
  await expect(userService.createUser({ email: 'new-' + suffix + '@example.test', roles: [RoleName.ADMIN, RoleName.OPERATIONS_OFFICER] }, randomUUID(), user.id)).rejects.toThrow('must be assigned on its own');
  await authorizationService.seedRolesAndPermissions();
  await authorizationService.seedRolesAndPermissions();
  expect(await prisma.rolePermission.findMany({ where: { permissionId: permission.id, roleId: { in: [officer.id, legacy.id, custom.id] } }, select: { roleId: true } })).toEqual([{ roleId: custom.id }]);
  expect(await prisma.userRole.count({ where: { userId: user.id } })).toBe(3);
});
