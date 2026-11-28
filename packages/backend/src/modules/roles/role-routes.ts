import { Router } from 'express';
import { authenticate } from '@middleware/authenticate';
import { authorizePermission } from '@middleware/authorize';
import { Permission } from '@security/permissions';
import { roleController } from './role-controller';

const router = Router();

router.get('/', authenticate, authorizePermission(Permission.ROLE_LIST), roleController.listRoles.bind(roleController));
router.get('/:id', authenticate, authorizePermission(Permission.ROLE_READ), roleController.getRole.bind(roleController));
router.put('/:id/permissions', authenticate, authorizePermission(Permission.ROLE_ASSIGN_PERMISSIONS, Permission.ROLE_REVOKE_PERMISSIONS), roleController.assignPermissions.bind(roleController));

export const roleRouter = router;