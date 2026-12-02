import { NotFoundError } from '@middleware/error-handler';
import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authController } from './auth-controller';

import { localUatLogin, revokeLocalUatToken, uatPasswordMode } from './uat-password';

const router = Router();

router.post('/login', asyncHandler(localUatLogin), asyncHandler(authController.login.bind(authController)));
router.post('/logout', asyncHandler(authenticate), asyncHandler(async (req, res) => {
  await revokeLocalUatToken(req);
  await authController.logout(req, res);
}));
router.get('/me', asyncHandler(authenticate), asyncHandler(authController.me.bind(authController)));
router.post('/password/recovery', asyncHandler(async (req, res) => {
  if (uatPasswordMode()) throw new NotFoundError('Password recovery');
  await authController.passwordRecovery(req, res);
}));

export const authRouter = router;
