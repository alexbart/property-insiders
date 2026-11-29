import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizePermission } from '@middleware/authorize';
import { Permission } from '@security/permissions';
import { propertyController } from './property-controller';

const router = Router();

// Property routes
router.get('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.PROPERTY_LIST)), asyncHandler(propertyController.listProperties.bind(propertyController)));
router.post('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.PROPERTY_CREATE)), asyncHandler(propertyController.createProperty.bind(propertyController)));
router.get('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.PROPERTY_READ)), asyncHandler(propertyController.getProperty.bind(propertyController)));
router.patch('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.PROPERTY_UPDATE)), asyncHandler(propertyController.updateProperty.bind(propertyController)));
router.patch('/:id/status', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.PROPERTY_MANAGE)), asyncHandler(propertyController.updatePropertyStatus.bind(propertyController)));

// Ownership routes
router.get('/:id/owners', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.OWNERSHIP_LIST)), asyncHandler(propertyController.listOwnershipShares.bind(propertyController)));
router.post('/:id/owners', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.OWNERSHIP_CREATE)), asyncHandler(propertyController.addOwnershipShare.bind(propertyController)));
router.patch('/:id/owners/:ownershipId', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.OWNERSHIP_UPDATE)), asyncHandler(propertyController.updateOwnershipShare.bind(propertyController)));
router.patch('/:id/owners/:ownershipId/end', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.OWNERSHIP_DELETE)), asyncHandler(propertyController.endOwnershipShare.bind(propertyController)));

export const propertyRouter = router;
