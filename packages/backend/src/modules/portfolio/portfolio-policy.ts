import { ForbiddenError } from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { RoleName } from '@security/permissions';

export async function viewer(userId: string) {
  const { roles, permissions } =
    await authorizationService.getUserPermissions(userId);
  return {
    userId,
    permissions,
    role: roles.includes(RoleName.ADMIN)
      ? ('ADMIN' as const)
      : roles.includes(RoleName.PROPERTY_MANAGER)
        ? ('PROPERTY_MANAGER' as const)
        : roles.includes(RoleName.LANDLORD)
          ? ('LANDLORD' as const)
          : roles.includes(RoleName.TENANT)
            ? ('TENANT' as const)
            : ('OTHER' as const),
  };
}

export type Viewer = Awaited<ReturnType<typeof viewer>>;
export type PortfolioScope = { ownerUserId?: string };

export function reportScope(actor: Viewer, report: string): PortfolioScope {
  if (actor.role === 'ADMIN') return {};
  if (
    actor.role === 'LANDLORD' &&
    [
      'properties',
      'occupancy',
      'lease-expiries',
      'ownership-projections',
    ].includes(report)
  ) {
    return { ownerUserId: actor.userId };
  }
  throw new ForbiddenError(
    'This report is outside your authorised portfolio scope'
  );
}
