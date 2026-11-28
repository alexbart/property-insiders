import { Router } from 'express';
import { authenticate } from '@middleware/authenticate';
import { authorizePermission } from '@middleware/authorize';
import { Permission } from '@security/permissions';
import { userController } from './user-controller';

const router = Router();

router.get('/', authenticate, authorizePermission(Permission.USER_LIST), userController.listUsers.bind(userController));
router.post('/', authenticate, authorizePermission(Permission.USER_CREATE), userController.createUser.bind(userController));
router.get('/:id', authenticate, authorizePermission(Permission.USER_READ), userController.getUser.bind(userController));
router.patch('/:id', authenticate, authorizePermission(Permission.USER_UPDATE), userController.updateUser.bind(userController));
router.patch('/:id/status', authenticate, authorizePermission(Permission.USER_ACTIVATE, Permission.USER_DEACTIVATE), userController.updateUserStatus.bind(userController));
router.put('/:id/roles', authenticate, authorizePermission(Permission.USER_ASSIGN_ROLES, Permission.USER_REVOKE_ROLES), userController.assignRoles.bind(userController));

export const userRouter = router;