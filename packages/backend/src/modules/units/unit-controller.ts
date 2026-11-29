import type { Request, Response } from 'express';
import { UnitTypeEnum, UnitStatusEnum } from './unit-schemas';
import { unitService } from './unit-service';
import type { UnitListParams, CreateUnitRequest, UpdateUnitRequest, UpdateUnitStatusRequest } from './unit-schemas';

export class UnitController {
  async listUnits(req: Request, res: Response): Promise<void> {
    const propertyId = req.params['propertyId'];

    if (!propertyId) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Property ID is required' } });
      return;
    }

    const page = parseInt(req.query['page'] as string) || 1;
    const limit = Math.min(parseInt(req.query['limit'] as string) || 20, 100);
    const search = req.query['search'] as string | undefined;
    const buildingId = req.query['buildingId'] as string | undefined;
    const unitType = req.query['unitType'] as string | undefined;
    const status = req.query['status'] as string | undefined;

    const params: UnitListParams = { page, limit };
    if (search) params.search = search;
    if (buildingId) params.buildingId = buildingId;
    if (unitType) params.unitType = UnitTypeEnum.parse(unitType);
    if (status) params.status = UnitStatusEnum.parse(status);

    const result = await unitService.listUnits(propertyId, params);

    res.json(result);
  }

  async listUnitsByBuilding(req: Request, res: Response): Promise<void> {
    const buildingId = req.params['buildingId'];

    if (!buildingId) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Building ID is required' } });
      return;
    }

    const page = parseInt(req.query['page'] as string) || 1;
    const limit = Math.min(parseInt(req.query['limit'] as string) || 20, 100);
    const search = req.query['search'] as string | undefined;
    const unitType = req.query['unitType'] as string | undefined;
    const status = req.query['status'] as string | undefined;

    const params: UnitListParams = { page, limit };
    if (search) params.search = search;
    if (unitType) params.unitType = UnitTypeEnum.parse(unitType);
    if (status) params.status = UnitStatusEnum.parse(status);

    const result = await unitService.listUnitsByBuilding(buildingId, params);

    res.json(result);
  }

  async getUnit(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Unit ID is required' } });
      return;
    }

    const unit = await unitService.getUnitById(id);

    res.json(unit);
  }

  async createUnit(req: Request, res: Response): Promise<void> {
    const propertyId = req.params['propertyId'];

    if (!propertyId) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Property ID is required' } });
      return;
    }

    const body = req.body as CreateUnitRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const unit = await unitService.createUnit(propertyId, body, requestId, actorId);

    res.status(201).json(unit);
  }

  async updateUnit(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Unit ID is required' } });
      return;
    }

    const body = req.body as UpdateUnitRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const unit = await unitService.updateUnit(id, body, requestId, actorId);

    res.json(unit);
  }

  async updateUnitStatus(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Unit ID is required' } });
      return;
    }

    const { status } = req.body as UpdateUnitStatusRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const unit = await unitService.updateUnitStatus(id, status, requestId, actorId);

    res.json(unit);
  }
}

export const unitController = new UnitController();
