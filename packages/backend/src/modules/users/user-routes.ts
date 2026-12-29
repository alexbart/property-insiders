import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizeAdmin, authorizePermission } from '@middleware/authorize';
import { Permission } from '@security/permissions';
import { userController } from './user-controller';

import { NotFoundError } from '@middleware/error-handler';
import { uatPasswordMode } from '@modules/auth/uat-password';
import { selfHosted } from '@modules/auth/self-hosted';
import { activateUatPassword } from './uat-password-activation';
import { changeHostedPassword } from './hosted-password';
import { linkHostedUatIdentity } from './hosted-uat-activation';

const router = Router();

router.post('/:id/uat-password', asyncHandler(async (_req, _res, next) => {
  if (!uatPasswordMode()) throw new NotFoundError('Route');
  next();
}), asyncHandler(authenticate), asyncHandler(authorizeAdmin()),
  asyncHandler(authorizePermission(Permission.USER_ACTIVATE)), asyncHandler(activateUatPassword));

router.post('/:id/password', asyncHandler(async (_req, _res, next) => {
  if (selfHosted() || uatPasswordMode()) throw new NotFoundError('Route');
  next();
}), asyncHandler(authenticate), asyncHandler(authorizeAdmin()),
  asyncHandler(authorizePermission(Permission.USER_UPDATE)), asyncHandler(changeHostedPassword));

router.post('/:id/hosted-uat-activation', asyncHandler(async (_req, _res, next) => {
  if (selfHosted()) throw new NotFoundError('Route');
  next();
}), asyncHandler(authenticate), asyncHandler(authorizeAdmin()),
  asyncHandler(authorizePermission(Permission.USER_ACTIVATE)), asyncHandler(linkHostedUatIdentity));

router.get('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_LIST)), asyncHandler(userController.listUsers.bind(userController)));
router.post('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_CREATE)), asyncHandler(userController.createUser.bind(userController)));
router.get('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_READ)), asyncHandler(userController.getUser.bind(userController)));
router.patch('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_UPDATE)), asyncHandler(userController.updateUser.bind(userController)));
router.patch('/:id/status', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_ACTIVATE, Permission.USER_DEACTIVATE)), asyncHandler(userController.updateUserStatus.bind(userController)));
router.put('/:id/roles', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_ASSIGN_ROLES, Permission.USER_REVOKE_ROLES)), asyncHandler(userController.assignRoles.bind(userController)));

export const userRouter = router;
