import type { Request, Response } from 'express';
import { buildingService } from './building-service';
import type { BuildingListParams, CreateBuildingRequest, UpdateBuildingRequest, UpdateBuildingStatusRequest } from './building-schemas';

export class BuildingController {
  async listBuildings(req: Request, res: Response): Promise<void> {
    const propertyId = req.params['propertyId'];

    if (!propertyId) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Property ID is required' } });
      return;
    }

    const page = parseInt(req.query['page'] as string) || 1;
    const limit = Math.min(parseInt(req.query['limit'] as string) || 20, 100);
    const search = req.query['search'] as string | undefined;
    const status = req.query['status'] as 'ACTIVE' | 'INACTIVE' | 'UNDER_MAINTENANCE' | 'ARCHIVED' | undefined;

    const params: BuildingListParams = { page, limit };
    if (search) params.search = search;
    if (status) params.status = status;

    const result = await buildingService.listBuildings(propertyId, params);

    res.json(result);
  }

  async getBuilding(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Building ID is required' } });
      return;
    }

    const building = await buildingService.getBuildingById(id);

    res.json(building);
  }

  async createBuilding(req: Request, res: Response): Promise<void> {
    const propertyId = req.params['propertyId'];

    if (!propertyId) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Property ID is required' } });
      return;
    }

    const body = req.body as CreateBuildingRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const building = await buildingService.createBuilding(propertyId, body, requestId, actorId);

    res.status(201).json(building);
  }

  async updateBuilding(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Building ID is required' } });
      return;
    }

    const body = req.body as UpdateBuildingRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const building = await buildingService.updateBuilding(id, body, requestId, actorId);

    res.json(building);
  }

  async updateBuildingStatus(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Building ID is required' } });
      return;
    }

    const { status } = req.body as UpdateBuildingStatusRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const building = await buildingService.updateBuildingStatus(id, status, requestId, actorId);

    res.json(building);
  }
}

export const buildingController = new BuildingController();
