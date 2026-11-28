import type { Request, Response, NextFunction } from 'express';
import { ForbiddenError } from './error-handler';
import { authorizationService } from '@security/authorization-service';
import type { Permission, RoleName } from '@security/permissions';

/// <reference path="../types/express.d.ts" />

export function authorizeRole(...allowedRoles: RoleName[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new ForbiddenError('Authentication required');
    }

    try {
      const hasRole = await authorizationService.hasAnyRole(req.user.id, allowedRoles);

      if (!hasRole) {
        throw new ForbiddenError(`Requires one of roles: ${allowedRoles.join(', ')}`);
      }

      next();
    } catch (err) {
      if (err instanceof ForbiddenError) {
        throw err;
      }
      throw new ForbiddenError('Authorization check failed');
    }
  };
}

export function authorizePermission(...requiredPermissions: Permission[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      throw new ForbiddenError('Authentication required');
    }

    try {
      for (const permission of requiredPermissions) {
        const hasPermission = await authorizationService.hasPermission(req.user.id, permission);

        if (!hasPermission) {
          throw new ForbiddenError(`Requires permission: ${permission}`);
        }
      }

      next();
    } catch (err) {
      if (err instanceof ForbiddenError) {
        throw err;
      }
      throw new ForbiddenError('Authorization check failed');
    }
  };
}

export function authorizeAdmin() {
  return authorizeRole('ADMIN' as RoleName);
}

export function authorizePropertyManagerOrAdmin() {
  return authorizeRole('ADMIN' as RoleName, 'PROPERTY_MANAGER' as RoleName);
}