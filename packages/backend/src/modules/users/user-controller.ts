import type { Request, Response } from 'express';
import { userService } from './user-service';
import type { UserListParams } from './user-service';
import type { CreateUserRequest, UpdateUserRequest, UpdateUserStatusRequest, AssignRolesRequest } from './user-schemas';

export class UserController {
  async listUsers(req: Request, res: Response): Promise<void> {
    const page = parseInt(req.query['page'] as string) || 1;
    const limit = Math.min(parseInt(req.query['limit'] as string) || 20, 100);
    const search = req.query['search'] as string | undefined;
    const status = req.query['status'] as 'ACTIVE' | 'INACTIVE' | 'PENDING' | undefined;
    const role = req.query['role'] as string | undefined;

    const params: UserListParams = { page, limit };
    if (search) params.search = search;
    if (status) params.status = status;
    if (role) params.role = role;

    const result = await userService.listUsers(params);

    res.json(result);
  }

  async getUser(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'User ID is required' } });
      return;
    }

    const user = await userService.getUserById(id);

    res.json(user);
  }

  async createUser(req: Request, res: Response): Promise<void> {
    const { email, fullName, phone, roles } = req.body as CreateUserRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const createData: { email: string; fullName?: string; phone?: string; roles?: string[] } = { email };
    if (fullName !== undefined) createData.fullName = fullName;
    if (phone !== undefined) createData.phone = phone;
    if (roles !== undefined) createData.roles = roles;

    const user = await userService.createUser(createData, requestId, actorId);

    res.status(201).json(user);
  }

  async updateUser(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'User ID is required' } });
      return;
    }

    const { fullName, phone, avatarUrl } = req.body as UpdateUserRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const updateData: { fullName?: string; phone?: string; avatarUrl?: string } = {};
    if (fullName !== undefined) updateData.fullName = fullName;
    if (phone !== undefined) updateData.phone = phone;
    if (avatarUrl !== undefined) updateData.avatarUrl = avatarUrl;

    const user = await userService.updateUser(id, updateData, requestId, actorId);

    res.json(user);
  }

  async updateUserStatus(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'User ID is required' } });
      return;
    }

    const { status } = req.body as UpdateUserStatusRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const user = await userService.updateUserStatus(id, status, requestId, actorId);

    res.json(user);
  }

  async assignRoles(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'User ID is required' } });
      return;
    }

    const { roles } = req.body as AssignRolesRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const user = await userService.assignRoles(id, roles, requestId, actorId);

    res.json(user);
  }
}

export const userController = new UserController();