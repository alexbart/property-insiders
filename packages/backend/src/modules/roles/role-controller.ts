import type { Request, Response } from 'express';
import { roleService } from './role-service';
import type { AssignPermissionsRequest } from './role-schemas';

export class RoleController {
  async listRoles(_req: Request, res: Response): Promise<void> {
    const roles = await roleService.listRoles();

    res.json({ roles });
  }

  async getRole(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Role ID is required' } });
      return;
    }

    const role = await roleService.getRoleById(id);

    res.json(role);
  }

  async assignPermissions(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Role ID is required' } });
      return;
    }

    const { permissions } = req.body as AssignPermissionsRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const role = await roleService.assignPermissions(id, permissions, requestId, actorId);

    res.json(role);
  }
}

export const roleController = new RoleController();