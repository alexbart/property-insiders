import { Router } from 'express';
import { authenticate } from '@middleware/authenticate';
import { authController } from './auth-controller';

const router = Router();

router.post('/login', authController.login.bind(authController));
router.post('/logout', authenticate, authController.logout.bind(authController));
router.get('/me', authenticate, authController.me.bind(authController));
router.post('/password/recovery', authController.passwordRecovery.bind(authController));

export const authRouter = router;