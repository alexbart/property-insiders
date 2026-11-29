import type { Request, Response } from 'express';
import { tenantService } from './tenant-service';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import {
  TenantListParamsSchema,
  CreateTenantRequestSchema,
  UpdateTenantRequestSchema,
  UpdateTenantStatusRequestSchema,
  CreateTenantDocumentRequestSchema,
  LinkAccountRequestSchema,
} from './tenant-schemas';

export class TenantController {
  async listTenants(req: Request, res: Response): Promise<void> {
    const result = await tenantService.listTenants(
      TenantListParamsSchema.parse(req.query)
    );

    res.json(result);
  }

  async getOwnProfile(req: Request, res: Response): Promise<void> {
    res.json(await tenantService.getOwnProfile(req.user!.id));
  }

  async listHistory(req: Request, res: Response): Promise<void> {
    res.json({ events: await tenantService.listHistory(req.params['id']!) });
  }

  async getTenant(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res
        .status(400)
        .json({
          error: { code: 'VALIDATION_ERROR', message: 'Tenant ID is required' },
        });
      return;
    }

    const tenant = await tenantService.getTenantById(id);
    if (tenant.identificationNumber) {
      await auditService.log({
        requestId: req.id,
        userId: req.user!.id,
        actorType: ActorType.USER,
        action: 'TENANT_IDENTIFICATION_VIEWED',
        entity: 'Tenant',
        entityId: id,
      });
    }

    res.json(tenant);
  }

  async createTenant(req: Request, res: Response): Promise<void> {
    const body = CreateTenantRequestSchema.parse(req.body);
    const requestId = req.id;
    const actorId = req.user!.id;

    const tenant = await tenantService.createTenant(body, requestId, actorId);

    res.status(201).json(tenant);
  }

  async updateTenant(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res
        .status(400)
        .json({
          error: { code: 'VALIDATION_ERROR', message: 'Tenant ID is required' },
        });
      return;
    }

    const body = UpdateTenantRequestSchema.parse(req.body);
    const requestId = req.id;
    const actorId = req.user!.id;

    const tenant = await tenantService.updateTenant(
      id,
      body,
      requestId,
      actorId
    );

    res.json(tenant);
  }

  async updateTenantStatus(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res
        .status(400)
        .json({
          error: { code: 'VALIDATION_ERROR', message: 'Tenant ID is required' },
        });
      return;
    }

    const { status } = UpdateTenantStatusRequestSchema.parse(req.body);
    const requestId = req.id;
    const actorId = req.user!.id;

    const tenant = await tenantService.updateTenantStatus(
      id,
      status,
      requestId,
      actorId
    );

    res.json(tenant);
  }

  async listTenantDocuments(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res
        .status(400)
        .json({
          error: { code: 'VALIDATION_ERROR', message: 'Tenant ID is required' },
        });
      return;
    }

    const { page, limit } = TenantListParamsSchema.parse(req.query);

    const result = await tenantService.listTenantDocuments(id, { page, limit });

    res.json(result);
  }

  async createTenantDocument(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res
        .status(400)
        .json({
          error: { code: 'VALIDATION_ERROR', message: 'Tenant ID is required' },
        });
      return;
    }

    const body = CreateTenantDocumentRequestSchema.parse(req.body);
    const requestId = req.id;
    const actorId = req.user!.id;

    const document = await tenantService.createTenantDocument(
      id,
      body,
      requestId,
      actorId
    );

    res.status(201).json(document);
  }

  async deleteTenantDocument(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];
    const documentId = req.params['documentId'];

    if (!id || !documentId) {
      res
        .status(400)
        .json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Tenant ID and Document ID are required',
          },
        });
      return;
    }

    const requestId = req.id;
    const actorId = req.user!.id;

    await tenantService.deleteTenantDocument(
      id,
      documentId,
      requestId,
      actorId
    );

    res.status(204).send();
  }

  async linkAccount(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res
        .status(400)
        .json({
          error: { code: 'VALIDATION_ERROR', message: 'Tenant ID is required' },
        });
      return;
    }

    const body = LinkAccountRequestSchema.parse(req.body);
    const requestId = req.id;
    const actorId = req.user!.id;

    const tenant = await tenantService.linkAccount(
      id,
      body,
      requestId,
      actorId
    );

    res.json(tenant);
  }

  async unlinkAccount(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res
        .status(400)
        .json({
          error: { code: 'VALIDATION_ERROR', message: 'Tenant ID is required' },
        });
      return;
    }

    const requestId = req.id;
    const actorId = req.user!.id;

    const tenant = await tenantService.unlinkAccount(id, requestId, actorId);

    res.json(tenant);
  }
}

export const tenantController = new TenantController();
