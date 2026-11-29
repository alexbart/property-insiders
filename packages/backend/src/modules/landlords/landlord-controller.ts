import type { Request, Response } from 'express';
import { landlordService } from './landlord-service';
import type { LandlordListParams, PaginatedLandlords } from './landlord-service';
import type { CreateLandlordRequest, UpdateLandlordRequest, UpdateLandlordStatusRequest } from './landlord-schemas';

export class LandlordController {
  async listLandlords(req: Request, res: Response): Promise<void> {
    const page = parseInt(req.query['page'] as string) || 1;
    const limit = Math.min(parseInt(req.query['limit'] as string) || 20, 100);
    const search = req.query['search'] as string | undefined;
    const type = req.query['type'] as 'INDIVIDUAL' | 'CORPORATE' | undefined;
    const status = req.query['status'] as 'ACTIVE' | 'INACTIVE' | undefined;

    const params: LandlordListParams = { page, limit };
    if (search) params.search = search;
    if (type) params.type = type;
    if (status) params.status = status;

    const result: PaginatedLandlords = await landlordService.listLandlords(params);

    res.json(result);
  }

  async getLandlord(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Landlord ID is required' } });
      return;
    }

    const landlord = await landlordService.getLandlordById(id);

    res.json(landlord);
  }

  async createLandlord(req: Request, res: Response): Promise<void> {
    const body = req.body as CreateLandlordRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const landlord = await landlordService.createLandlord(body, requestId, actorId);

    res.status(201).json(landlord);
  }

  async updateLandlord(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Landlord ID is required' } });
      return;
    }

    const body = req.body as UpdateLandlordRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const landlord = await landlordService.updateLandlord(id, body, requestId, actorId);

    res.json(landlord);
  }

  async updateLandlordStatus(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Landlord ID is required' } });
      return;
    }

    const { status } = req.body as UpdateLandlordStatusRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const landlord = await landlordService.updateLandlordStatus(id, status, requestId, actorId);

    res.json(landlord);
  }
}

export const landlordController = new LandlordController();
