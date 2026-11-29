import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizePermission } from '@middleware/authorize';
import { Permission } from '@security/permissions';
import { roleController } from './role-controller';

const router = Router();

router.get('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.ROLE_LIST)), asyncHandler(roleController.listRoles.bind(roleController)));
router.get('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.ROLE_READ)), asyncHandler(roleController.getRole.bind(roleController)));
router.put('/:id/permissions', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.ROLE_ASSIGN_PERMISSIONS, Permission.ROLE_REVOKE_PERMISSIONS)), asyncHandler(roleController.assignPermissions.bind(roleController)));

export const roleRouter = router;
