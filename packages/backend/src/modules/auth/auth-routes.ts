import { NotFoundError } from '@middleware/error-handler';
import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authController } from './auth-controller';

import { localUatLogin, revokeLocalUatToken, uatPasswordMode } from './uat-password';
import { localLogin, localLogout, selfHosted } from './self-hosted';
import { completePassword, requestPassword } from './local-password';

const router = Router();

// A local frontend must never forward passwords to a hosted provider.
router.use(asyncHandler(async (req, _res, next) => {
  if (req.get('X-PI-Auth') === 'local' && !selfHosted()) throw new NotFoundError('Local authentication');
  next();
}));

router.post('/login', asyncHandler(async (req, res, next) => {
  if (selfHosted()) return localLogin(req, res);
  next();
}), asyncHandler(localUatLogin), asyncHandler(authController.login.bind(authController)));
router.post('/logout', asyncHandler(authenticate), asyncHandler(async (req, res) => {
  if (selfHosted()) return localLogout(req, res);
  await revokeLocalUatToken(req);
  await authController.logout(req, res);
}));
router.get('/me', asyncHandler(authenticate), asyncHandler(authController.me.bind(authController)));
router.post('/password/recovery', asyncHandler(async (req, res) => {
  if (selfHosted()) return requestPassword(req, res, 'reset');
  if (uatPasswordMode()) throw new NotFoundError('Password recovery');
  await authController.passwordRecovery(req, res);
}));
router.post('/password/activation', asyncHandler((req, res) => requestPassword(req, res, 'activate')));
router.post('/password/activation/confirm', asyncHandler((req, res) => completePassword(req, res, 'activate')));
router.post('/password/recovery/confirm', asyncHandler((req, res) => completePassword(req, res, 'reset')));

export const authRouter = router;
