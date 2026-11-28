import type { Request, Response } from 'express';
import { authService } from './auth-service';
import type { LoginRequest } from './auth-schemas';

export class AuthController {
  async login(req: Request, res: Response): Promise<void> {
    const { email, password } = req.body as LoginRequest;
    const requestId = req.id;

    const result = await authService.login(email, password, requestId);

    res.json(result);
  }

  async logout(req: Request, res: Response): Promise<void> {
    const requestId = req.id;
    const userId = req.user?.id;

    await authService.logout(requestId, userId);

    res.status(204).send();
  }

  async me(req: Request, res: Response): Promise<void> {
    const userId = req.user!.id;

    const user = await authService.getCurrentUser(userId);

    res.json(user);
  }

  async passwordRecovery(req: Request, res: Response): Promise<void> {
    const { email } = req.body as { email: string };
    const requestId = req.id;

    await authService.requestPasswordRecovery(email, requestId);

    res.json({ message: 'Password recovery email sent' });
  }
}

export const authController = new AuthController();