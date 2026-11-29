import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authController } from './auth-controller';

const router = Router();

router.post('/login', asyncHandler(authController.login.bind(authController)));
router.post('/logout', asyncHandler(authenticate), asyncHandler(authController.logout.bind(authController)));
router.get('/me', asyncHandler(authenticate), asyncHandler(authController.me.bind(authController)));
router.post('/password/recovery', asyncHandler(authController.passwordRecovery.bind(authController)));

export const authRouter = router;
