import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizePermission } from '@middleware/authorize';
import { Permission } from '@security/permissions';
import { userController } from './user-controller';

const router = Router();

router.get('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_LIST)), asyncHandler(userController.listUsers.bind(userController)));
router.post('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_CREATE)), asyncHandler(userController.createUser.bind(userController)));
router.get('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_READ)), asyncHandler(userController.getUser.bind(userController)));
router.patch('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_UPDATE)), asyncHandler(userController.updateUser.bind(userController)));
router.patch('/:id/status', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_ACTIVATE, Permission.USER_DEACTIVATE)), asyncHandler(userController.updateUserStatus.bind(userController)));
router.put('/:id/roles', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.USER_ASSIGN_ROLES, Permission.USER_REVOKE_ROLES)), asyncHandler(userController.assignRoles.bind(userController)));

export const userRouter = router;
