import type { Request, Response } from 'express';
import { propertyService } from './property-service';
import { viewer } from '../portfolio/portfolio-policy';
import type { PropertyListParams, CreatePropertyRequest, UpdatePropertyRequest, UpdatePropertyStatusRequest, CreateOwnershipShareRequest, UpdateOwnershipShareRequest, EndOwnershipShareRequest, OwnershipShareListParams } from './property-schemas';

export class PropertyController {
  async listProperties(req: Request, res: Response): Promise<void> {
    const page = parseInt(req.query['page'] as string) || 1;
    const limit = Math.min(parseInt(req.query['limit'] as string) || 20, 100);
    const search = req.query['search'] as string | undefined;
    const classification = req.query['classification'] as 'RESIDENTIAL' | 'COMMERCIAL' | 'MIXED_USE' | 'LAND' | 'INDUSTRIAL' | undefined;
    const type = req.query['type'] as 'APARTMENT' | 'HOUSE' | 'VILLA' | 'TOWNHOUSE' | 'CONDOMINIUM' | 'OFFICE' | 'RETAIL' | 'WAREHOUSE' | 'LAND_PARCEL' | 'OTHER' | undefined;
    const status = req.query['status'] as 'ACTIVE' | 'INACTIVE' | 'UNDER_MAINTENANCE' | 'PENDING_VERIFICATION' | 'ARCHIVED' | undefined;
    const county = req.query['county'] as string | undefined;
    const subCounty = req.query['subCounty'] as string | undefined;
    const city = req.query['city'] as string | undefined;

    const params: PropertyListParams = { page, limit };
    if (search) params.search = search;
    if (classification) params.classification = classification;
    if (type) params.type = type;
    if (status) params.status = status;
    if (county) params.county = county;
    if (subCounty) params.subCounty = subCounty;
    if (city) params.city = city;

    const result = await propertyService.listProperties(params);

    res.json(result);
  }

  async getProperty(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Property ID is required' } });
      return;
    }

    const actor = await viewer(req.user!.id);
    const scope = actor.role === 'LANDLORD' ? { ownerUserId: actor.userId } : {};
    const property = await propertyService.getPropertyById(id, scope);

    res.json(property);
  }

  async createProperty(req: Request, res: Response): Promise<void> {
    const body = req.body as CreatePropertyRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const property = await propertyService.createProperty(body, requestId, actorId);

    res.status(201).json(property);
  }

  async updateProperty(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Property ID is required' } });
      return;
    }

    const body = req.body as UpdatePropertyRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const property = await propertyService.updateProperty(id, body, requestId, actorId);

    res.json(property);
  }

  async updatePropertyStatus(req: Request, res: Response): Promise<void> {
    const id = req.params['id'];

    if (!id) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Property ID is required' } });
      return;
    }

    const { status } = req.body as UpdatePropertyStatusRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const property = await propertyService.updatePropertyStatus(id, status, requestId, actorId);

    res.json(property);
  }

  async listOwnershipShares(req: Request, res: Response): Promise<void> {
    const propertyId = req.params['id'];

    if (!propertyId) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Property ID is required' } });
      return;
    }

    const page = parseInt(req.query['page'] as string) || 1;
    const limit = Math.min(parseInt(req.query['limit'] as string) || 20, 100);
    const landlordId = req.query['landlordId'] as string | undefined;
    const activeOnly = req.query['activeOnly'] === 'true';

    const params: OwnershipShareListParams = { page, limit, activeOnly };
    if (landlordId) params.landlordId = landlordId;

    const result = await propertyService.listOwnershipShares(propertyId, params);

    res.json(result);
  }

  async addOwnershipShare(req: Request, res: Response): Promise<void> {
    const propertyId = req.params['id'];

    if (!propertyId) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Property ID is required' } });
      return;
    }

    const body = req.body as CreateOwnershipShareRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const share = await propertyService.addOwnershipShare(propertyId, body, requestId, actorId);

    res.status(201).json(share);
  }

  async updateOwnershipShare(req: Request, res: Response): Promise<void> {
    const ownershipId = req.params['ownershipId'];

    if (!ownershipId) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Ownership share ID is required' } });
      return;
    }

    const body = req.body as UpdateOwnershipShareRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const share = await propertyService.updateOwnershipShare(ownershipId, body, requestId, actorId);

    res.json(share);
  }

  async endOwnershipShare(req: Request, res: Response): Promise<void> {
    const ownershipId = req.params['ownershipId'];

    if (!ownershipId) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Ownership share ID is required' } });
      return;
    }

    const body = req.body as EndOwnershipShareRequest;
    const requestId = req.id;
    const actorId = req.user!.id;

    const share = await propertyService.endOwnershipShare(ownershipId, body, requestId, actorId);

    res.json(share);
  }
}

export const propertyController = new PropertyController();
